// The gateway: the team server over HTTPS for the Macs paired with it, ported from Serra's (src/gateway/server.ts)
// without its profiles, moves and updates.
//
//   GET  /.well-known/skiller   who this is: { skiller, id, team, protocol, minProtocol }. No secrets, no auth.
//   POST /pair                  { code, device } → a device token, once, for the code `skiller server pair` showed
//   POST /rpc                   { method, args } → { ok, value } or { ok: false, error }: one team-api.ts method
//   GET  /events                the event log as server-sent events; `Last-Event-ID` resumes after a reconnect
//
// Every request but the first carries `x-skiller-protocol`; one outside what this server speaks gets 426 with which
// side to update. Everything but the first two needs `Authorization: Bearer <device token>`, checked against
// devices.json on every call (a revoke takes effect on the next one; an open stream rechecks every few seconds), and
// the device's member must still be on the team. The token is never in a URL or a log. TLS only, with the server's
// own certificate, on loopback and Tailscale only.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:https';
import { isRecord, isString } from '../lib/guards.ts';
import type { Member } from '../engine/model.ts';
import { Forbidden } from './access.ts';
import type { EventLog, TeamEvent } from './events.ts';
import { mayListenOn } from './listen.ts';
import { MIN_PROTOCOL, PROTOCOL_HEADER, protocolMismatch, TEAM_PROTOCOL, type ServerHello } from './protocol.ts';
import { addDevice, deviceForToken, gatewayCert, useCode, type ServerIdentity } from './state.ts';
import { Stale, type TeamApi } from './team-api.ts';

const MAX_BODY = 8 * 1024 * 1024;
const MAX_CONNECTIONS = 64;

export type GatewayOptions = {
  home: string;
  identity: ServerIdentity;
  api: TeamApi;
  events: EventLog;
  /** Loopback and Tailscale addresses only (`listenAddresses`). */
  addresses: readonly string[];
  port: number;
  log?: (line: string) => void;
  heartbeatMs?: number;
  /** Tests: what this server speaks, to prove the mismatch message. */
  protocol?: { current: number; min: number };
};

export type Gateway = { port: number; addresses: readonly string[]; fingerprint: string; closeStreams(deviceId: string): void; close(): Promise<void> };

class HttpError extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) { super(String(body.error)); this.status = status; this.body = body; }
}

const send = (response: ServerResponse, status: number, body: unknown): void => {
  const text = JSON.stringify(body);
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text) });
  response.end(text);
};

const readBody = (request: IncomingMessage, max = MAX_BODY): Promise<unknown> => new Promise((done, fail) => {
  const chunks: Buffer[] = [];
  let size = 0;
  request.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > max) { request.removeAllListeners('data'); request.pause(); fail(new HttpError(413, { error: 'Too large.' })); return; }
    chunks.push(chunk);
  });
  request.on('end', () => {
    try { done(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { fail(new HttpError(400, { error: 'Not JSON.' })); }
  });
  request.on('error', fail);
});

const bearer = (request: IncomingMessage): string | undefined => {
  const header = request.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
};

export async function startGateway(o: GatewayOptions): Promise<Gateway> {
  const { home, identity, api, events, log = () => {}, heartbeatMs = 5000 } = o;
  const protocol = o.protocol ?? { current: TEAM_PROTOCOL, min: MIN_PROTOCOL };
  for (const address of o.addresses) if (!mayListenOn(address)) throw new Error(`The gateway listens only on 127.0.0.1 and Tailscale addresses, not ${address}.`);
  if (o.addresses.length === 0) throw new Error('The gateway needs an address to listen on.');
  const { cert, key, fingerprint } = gatewayCert(home, identity.team);
  const streams = new Set<{ device: string; end(): void }>();

  /** The protocol the Mac speaks must be one this server serves; otherwise 426, naming which side to update. */
  const checkProtocol = (request: IncomingMessage): void => {
    const header = request.headers[PROTOCOL_HEADER];
    const client = typeof header === 'string' && /^\d{1,4}$/.test(header) ? Number(header) : 0;
    const problem = protocolMismatch(identity.team, client, protocol.current, protocol.min);
    if (problem) throw new HttpError(426, { error: problem, protocol: protocol.current, minProtocol: protocol.min });
  };

  /** The member behind the request's device token. A revoked device, or a member who left, is not paired. */
  const authenticate = (request: IncomingMessage): { member: Member; device: string } => {
    const device = deviceForToken(home, bearer(request));
    const member = device ? api.member(device.member) : null;
    if (!device || !member) throw new HttpError(401, { error: 'Not paired.' });
    return { member, device: device.id };
  };

  const stream = (request: IncomingMessage, response: ServerResponse, device: string): void => {
    const header = request.headers['last-event-id'];
    const after = typeof header === 'string' && /^\d{1,15}$/.test(header) ? Number(header) : null;
    response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' });
    // A stream ended by a revoke may still be subscribed when that revoke's own event goes out: never write after end.
    const write = (event: TeamEvent): void => { if (!response.writableEnded) response.write(`id: ${event.seq}\ndata: ${JSON.stringify({ kind: event.kind, id: event.id })}\n\n`); };
    if (after === null) response.write(`id: ${events.last()}\nevent: hello\ndata: {}\n\n`);
    else {
      const missed = events.since(after);
      if (missed === null) response.write(`id: ${events.last()}\nevent: reset\ndata: {}\n\n`);
      else for (const event of missed) write(event);
    }
    const unsubscribe = events.subscribe(write);
    const entry = { device, end: () => { stop(); response.end(); } };
    streams.add(entry);
    const heartbeat = setInterval(() => {
      const still = deviceForToken(home, bearer(request));
      if (!still || !api.member(still.member)) { entry.end(); return; }
      response.write(': ping\n\n');
    }, heartbeatMs);
    function stop(): void { clearInterval(heartbeat); unsubscribe(); streams.delete(entry); }
    response.on('close', stop);
    request.on('close', stop);
  };

  const route = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const path = new URL(request.url ?? '/', 'https://gateway').pathname;
    const method = request.method ?? 'GET';
    if (method === 'GET' && path === '/.well-known/skiller') {
      send(response, 200, { skiller: true, id: identity.id, team: identity.team, protocol: protocol.current, minProtocol: protocol.min } satisfies ServerHello);
      return;
    }
    checkProtocol(request);
    if (method === 'POST' && path === '/pair') {
      const body = await readBody(request, 4096);
      if (!isRecord(body) || !isString(body.code)) throw new HttpError(400, { error: 'A code is needed.' });
      const device = isString(body.device) ? body.device : '';
      const check = useCode(home, body.code, device);
      if (!check.ok) {
        log(`pairing refused (${check.reason})`);
        if (check.reason === 'wrong') throw new HttpError(401, { error: 'wrong', triesLeft: check.triesLeft });
        throw new HttpError(410, { error: check.reason });
      }
      const member = api.member(check.member);
      if (!member) throw new HttpError(410, { error: 'expired' });
      const added = addDevice(home, member.id, device);
      log(`paired ${added.device.name} (${added.device.id}) for ${member.name}`);
      send(response, 200, { token: added.token, device: added.device, member: { id: member.id, name: member.name, role: member.role }, server: { id: identity.id, team: identity.team, protocol: protocol.current } });
      return;
    }
    const { member, device } = authenticate(request);
    if (method === 'POST' && path === '/rpc') {
      const body = await readBody(request);
      if (!isRecord(body) || !isString(body.method) || !isRecord(body.args)) throw new HttpError(400, { error: 'A call needs method and args.' });
      const fn = Object.hasOwn(api.methods, body.method) ? api.methods[body.method] : undefined;
      if (!fn) throw new HttpError(404, { error: `No team method ${body.method}.` });
      try {
        send(response, 200, { ok: true, value: (await fn(member, body.args)) ?? null });
      } catch (error) {
        if (error instanceof Forbidden) throw new HttpError(403, { error: error.message });
        if (error instanceof Stale) throw new HttpError(409, { error: error.message, stale: { from: error.from, to: error.to } });
        send(response, 200, { ok: false, error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }
    if (method === 'GET' && path === '/events') { stream(request, response, device); return; }
    throw new HttpError(404, { error: 'Not found.' });
  };

  const handler = (request: IncomingMessage, response: ServerResponse): void => {
    route(request, response).catch((error: unknown) => {
      if (response.headersSent) { response.end(); return; }
      if (error instanceof HttpError) {
        if (error.status === 413) response.setHeader('connection', 'close');
        send(response, error.status, error.body);
        return;
      }
      log(`error: ${error instanceof Error ? error.message : String(error)}`);
      send(response, 500, { error: 'The server failed.' });
    });
  };

  const servers: Server[] = [];
  let port = o.port;
  try {
    for (const address of o.addresses) {
      const server = createServer({ cert, key, minVersion: 'TLSv1.2' }, handler);
      server.headersTimeout = 15_000;
      server.maxConnections = MAX_CONNECTIONS;
      server.requestTimeout = 120_000;
      await new Promise<void>((done, fail) => {
        server.once('error', fail);
        server.listen(port, address, () => { server.off('error', fail); done(); });
      });
      const bound = server.address();
      if (typeof bound === 'object' && bound) port = bound.port;
      servers.push(server);
    }
  } catch (error) {
    for (const server of servers) server.close();
    throw error;
  }
  log(`listening on ${o.addresses.map((a) => (a.includes(':') ? `[${a}]:${port}` : `${a}:${port}`)).join(', ')}`);

  return {
    port,
    addresses: o.addresses,
    fingerprint,
    closeStreams: (deviceId) => { for (const s of [...streams]) if (s.device === deviceId) s.end(); },
    close: async () => {
      for (const s of [...streams]) s.end();
      await Promise.all(servers.map((server) => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); })));
    },
  };
}
