// The Mac's side of the gateway, ported from Serra (src/gateway/client.ts): reaching a team server, pinned to the
// certificate it showed at pairing. Every request checks that the server presents exactly that certificate, whatever
// name or address reaches it, so a machine in the middle gets no request at all. Each request says the protocol this
// app speaks; a server that can't serve it answers with which side to update. The device token goes in a header only,
// never a URL, and never into an error or a log.
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import { connect, type PeerCertificate } from 'node:tls';
import { isNumber, isRecord, isString } from '../../lib/guards.ts';
import { certFingerprint, pemFromDer } from '../../server/cert.ts';
import { isHello, PROTOCOL_HEADER, protocolMismatch, TEAM_PROTOCOL, type ServerHello } from '../../server/protocol.ts';
import { DEFAULT_PORT } from '../../server/state.ts';
import { pairingWords } from '../../server/words.ts';
import { HERE, Here } from '../../lib/platform.ts';

export type Endpoint = { host: string; port: number };
export type Pin = { cert: string; fingerprint: string };

/** An address as typed: `team-server`, `team-server:47830`, `100.101.102.103`, `[fd7a::1]:47830`, or `https://team-server.example.ts.net:47830`. */
export function parseAddress(text: string): Endpoint | null {
  let value = text.trim();
  if (!value) return null;
  if (/^https:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      return { host: url.hostname.replace(/^\[|\]$/g, ''), port: url.port ? Number(url.port) : DEFAULT_PORT };
    } catch { return null; }
  }
  if (/^[a-z]+:\/\//i.test(value)) return null;
  let port = DEFAULT_PORT;
  const bracket = /^\[([0-9a-f:.]+)\](?::(\d{1,5}))?$/i.exec(value);
  if (bracket?.[1]) return { host: bracket[1], port: bracket[2] ? Number(bracket[2]) : port };
  const withPort = /^([^:\s/]+):(\d{1,5})$/.exec(value);
  if (withPort?.[1]) { value = withPort[1]; port = Number(withPort[2]); }
  if (port < 1 || port > 65_535) return null;
  if (/^[0-9a-f:]+$/i.test(value) && value.includes(':')) return { host: value, port };
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(value)) return null;
  return { host: value, port };
}

/** Couldn't reach the server, in words with the fix. Never carries a token. */
export class Unreachable extends Error {}
/** The token was refused: the device was revoked, or the member left. Pairing again is the fix. */
export class NotPaired extends Error {}
/** The app and the server speak protocols that don't work together. The message names which side to update. */
export class VersionMismatch extends Error {}
/** The server refused for a reason the person reads as is: a role, the author's own proposal. */
export class Refused extends Error {}
/** Approve is blocked: the team moved on since the proposal. */
export class StaleBase extends Error {
  readonly from: number | null;
  readonly to: number;
  constructor(message: string, from: number | null, to: number) { super(message); this.from = from; this.to = to; }
}

const reachError = (endpoint: Endpoint, error: unknown): Unreachable => {
  const code = isRecord(error) && isString(error.code) ? error.code : '';
  const where = `${endpoint.host}:${endpoint.port}`;
  const fix = 'Is skiller server running there, and Tailscale (or your SSH tunnel) up?';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new Unreachable(`Can't find ${endpoint.host}. ${fix}`);
  if (code === 'ECONNREFUSED') return new Unreachable(`Nothing answers at ${where}. ${fix}`);
  if (code === 'ETIMEDOUT' || code === 'TIMEOUT') return new Unreachable(`${where} didn't answer. ${fix}`);
  if (code === 'PIN' || /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/.test(code)) return new Unreachable(`${where} isn't the server ${HERE} paired with. Pair again.`);
  return new Unreachable(`Can't reach ${where}. ${fix}`);
};

/** The certificate the server at `endpoint` shows, from a TLS handshake that sends nothing else. */
const probeCertificate = (endpoint: Endpoint, timeoutMs = 8000): Promise<Pin> => new Promise((done, fail) => {
  // Not verified on purpose: there is nothing to verify against yet. Only the certificate is read.
  const socket = connect({ host: endpoint.host, port: endpoint.port, rejectUnauthorized: false, timeout: timeoutMs }, () => {
    const der = socket.getPeerX509Certificate()?.raw;
    socket.destroy();
    if (!der) { fail(new Unreachable(`${endpoint.host} sent no certificate.`)); return; }
    const cert = pemFromDer(der);
    done({ cert, fingerprint: certFingerprint(cert) });
  });
  socket.once('timeout', () => { socket.destroy(); fail(reachError(endpoint, { code: 'TIMEOUT' })); });
  socket.once('error', (error) => { fail(reachError(endpoint, error)); });
});

const pinnedOptions = (endpoint: Endpoint, pin: Pin, agent: HttpsAgent | false = false) => ({
  host: endpoint.host,
  port: endpoint.port,
  ca: [pin.cert],
  checkServerIdentity: (_host: string, cert: PeerCertificate): Error | undefined =>
    certFingerprint(cert.raw) === pin.fingerprint ? undefined : Object.assign(new Error('pin'), { code: 'PIN' }),
  agent,
});

type Reply = { status: number; body: unknown };

/** One JSON request to a pinned server, saying the protocol this app speaks. */
const pinnedRequest = (endpoint: Endpoint, pin: Pin, { method = 'GET', path, body, token, timeoutMs = 30_000, protocol = TEAM_PROTOCOL, agent = false }: {
  method?: string; path: string; body?: unknown; token?: string; timeoutMs?: number; protocol?: number; agent?: HttpsAgent | false;
}): Promise<Reply> => new Promise((done, fail) => {
  const text = body === undefined ? undefined : JSON.stringify(body);
  const headers: Record<string, string> = { accept: 'application/json', [PROTOCOL_HEADER]: String(protocol) };
  if (text !== undefined) { headers['content-type'] = 'application/json'; headers['content-length'] = String(Buffer.byteLength(text)); }
  if (token) headers.authorization = `Bearer ${token}`;
  const request = httpsRequest({ ...pinnedOptions(endpoint, pin, agent), method, path, headers, timeout: timeoutMs }, (response) => {
    const chunks: Buffer[] = [];
    response.on('data', (chunk: Buffer) => chunks.push(chunk));
    response.on('end', () => {
      let parsed: unknown = null;
      try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* not JSON */ }
      done({ status: response.statusCode ?? 0, body: parsed });
    });
    response.on('error', (error) => fail(reachError(endpoint, error)));
  });
  request.once('timeout', () => { request.destroy(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })); });
  request.once('error', (error) => fail(reachError(endpoint, error)));
  request.end(text);
});

/** A server first contacted: its certificate, the three words, and who it says it is. */
export type Probe = { endpoint: Endpoint; pin: Pin; words: [string, string, string]; hello: ServerHello };

/** Reads the server's certificate and says who it is; refuses one whose protocol this app can't speak. Sends no secret. */
export async function probeServer(endpoint: Endpoint, code: string, protocol = TEAM_PROTOCOL): Promise<Probe> {
  const pin = await probeCertificate(endpoint);
  const reply = await pinnedRequest(endpoint, pin, { path: '/.well-known/skiller', timeoutMs: 8000, protocol });
  if (reply.status !== 200 || !isHello(reply.body) || !/^s_[a-z0-9]{6,16}$/.test(reply.body.id)) throw new Unreachable(`${endpoint.host} isn't a Skiller team server.`);
  const problem = protocolMismatch(reply.body.team, protocol, reply.body.protocol, reply.body.minProtocol);
  if (problem) throw new VersionMismatch(problem);
  return { endpoint, pin, words: pairingWords(pin.fingerprint, code), hello: reply.body };
}

export type CodeOutcome =
  | { ok: true; token: string; deviceId: string; member: { id: string; name: string; role: string }; server: { id: string; team: string; protocol: number } }
  | { ok: false; reason: 'wrong'; triesLeft: number }
  | { ok: false; reason: 'locked' | 'expired' };

/** Sends the code to the pinned server. Only once the person said the words match. */
export async function sendCode(probe: Probe, code: string, device: string, protocol = TEAM_PROTOCOL): Promise<CodeOutcome> {
  const reply = await pinnedRequest(probe.endpoint, probe.pin, { method: 'POST', path: '/pair', body: { code, device }, timeoutMs: 15_000, protocol });
  const body = isRecord(reply.body) ? reply.body : {};
  if (reply.status === 426) throw new VersionMismatch(isString(body.error) ? body.error : 'The app and the server need the same Skiller version.');
  const member = isRecord(body.member) ? body.member : null;
  const server = isRecord(body.server) ? body.server : null;
  if (reply.status === 200 && isString(body.token) && isRecord(body.device) && isString(body.device.id) && member && isString(member.id) && isString(member.name) && isString(member.role)
    && server && server.id === probe.hello.id && isString(server.team) && isNumber(server.protocol)) {
    return { ok: true, token: body.token, deviceId: body.device.id, member: { id: member.id, name: member.name, role: member.role }, server: { id: server.id, team: server.team, protocol: server.protocol } };
  }
  if (reply.status === 401 && isNumber(body.triesLeft)) return { ok: false, reason: 'wrong', triesLeft: body.triesLeft };
  if (reply.status === 410) return { ok: false, reason: body.error === 'locked' ? 'locked' : 'expired' };
  throw new Unreachable(`${probe.hello.team} didn't take the code.`);
}

type StreamState = 'connecting' | 'live' | 'offline';

export type TeamClient = {
  /** One team method. Throws the server's own words: Refused (a role), StaleBase, VersionMismatch, NotPaired, Unreachable. */
  call(method: string, args?: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  /**
   * Follows the event stream. Reconnects by itself with `Last-Event-ID` (1 s, then up to `maxRetryMs` apart), so
   * events missed while away arrive in order; `reset` says the log no longer had them. Returns a stop function.
   */
  follow(listener: {
    event(event: { seq: number; kind: string; id: string | null }): void;
    reset?(): void;
    state?(state: StreamState, error?: string): void;
    notPaired?(): void;
  }, options?: { retryMs?: number; maxRetryMs?: number; after?: number }): () => void;
  /** Destroys any idle keep-alive sockets held for this pinned endpoint. */
  close(): void;
};

export function teamClient({ endpoint, pin, token, team, protocol = TEAM_PROTOCOL }: { endpoint: Endpoint; pin: Pin; token: string; team: string; protocol?: number }): TeamClient {
  const rpcAgent = new HttpsAgent({
    keepAlive: true,
    keepAliveMsecs: 15_000,
    maxSockets: 6,
    maxFreeSockets: 2,
    ca: [pin.cert],
    checkServerIdentity: (_host: string, cert: PeerCertificate): Error | undefined =>
      certFingerprint(cert.raw) === pin.fingerprint ? undefined : Object.assign(new Error('pin'), { code: 'PIN' }),
  });
  return {
    async call(method, args = {}, timeoutMs) {
      const reply = await pinnedRequest(endpoint, pin, { method: 'POST', path: '/rpc', body: { method, args }, token, protocol, agent: rpcAgent, ...(timeoutMs ? { timeoutMs } : {}) });
      const body = isRecord(reply.body) ? reply.body : {};
      const error = isString(body.error) ? body.error : null;
      if (reply.status === 401) throw new NotPaired(`${Here} isn't paired with ${team} any more: its device was revoked or you left the team. Pair again.`);
      if (reply.status === 426) throw new VersionMismatch(error ?? 'The app and the server need the same Skiller version.');
      if (reply.status === 403) throw new Refused(error ?? `${team} refused.`);
      if (reply.status === 409 && isRecord(body.stale)) {
        const s = body.stale;
        throw new StaleBase(error ?? 'The team moved on since this was proposed.', isNumber(s.from) ? s.from : null, isNumber(s.to) ? s.to : 0);
      }
      if (reply.status !== 200 || typeof body.ok !== 'boolean') throw new Error(error ?? `${team} answered ${reply.status}.`);
      if (!body.ok) throw new Error(error ?? `${team} couldn't do that.`);
      return body.value;
    },
    follow(listener, { retryMs = 1000, maxRetryMs = 30_000, after } = {}) {
      let stopped = false;
      let lastSeq: number | null = after ?? null;
      let wait = retryMs;
      let current: { destroy(): void } | null = null;
      let timer: NodeJS.Timeout | null = null;
      const state = (next: StreamState, error?: string): void => { if (!stopped) listener.state?.(next, error); };
      const again = (error?: string): void => {
        current = null;
        if (stopped) return;
        state('offline', error);
        timer = setTimeout(open, wait);
        wait = Math.min(wait * 2, maxRetryMs);
      };
      const open = (): void => {
        if (stopped) return;
        state('connecting');
        const headers: Record<string, string> = { accept: 'text/event-stream', authorization: `Bearer ${token}`, [PROTOCOL_HEADER]: String(protocol) };
        if (lastSeq !== null) headers['last-event-id'] = String(lastSeq);
        let finished = false;
        const drop = (error?: string): void => { if (finished) return; finished = true; again(error); };
        const request = httpsRequest({ ...pinnedOptions(endpoint, pin), method: 'GET', path: '/events', headers }, (response) => {
          if (response.statusCode === 401) {
            finished = true;
            stopped = true;
            response.resume();
            listener.notPaired?.();
            return;
          }
          if (response.statusCode === 426) {
            const chunks: Buffer[] = [];
            response.on('data', (c: Buffer) => chunks.push(c));
            response.on('end', () => {
              let message = 'The app and the server need the same Skiller version.';
              try { const b: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (isRecord(b) && isString(b.error)) message = b.error; } catch { /* keep the default */ }
              drop(message);
            });
            return;
          }
          response.on('close', () => drop());
          if (response.statusCode !== 200) { response.resume(); return; }
          wait = retryMs;
          state('live');
          let buffer = '';
          response.setEncoding('utf8');
          response.on('data', (chunk: string) => {
            buffer += chunk;
            let end: number;
            while ((end = buffer.indexOf('\n\n')) !== -1) {
              const block = buffer.slice(0, end);
              buffer = buffer.slice(end + 2);
              let id: number | null = null;
              let kind = 'message';
              let data = '';
              for (const line of block.split('\n')) {
                if (line.startsWith('id: ')) id = Number(line.slice(4));
                else if (line.startsWith('event: ')) kind = line.slice(7);
                else if (line.startsWith('data: ')) data += line.slice(6);
              }
              if (id !== null && Number.isSafeInteger(id)) lastSeq = id;
              if (kind === 'reset') listener.reset?.();
              else if (kind === 'message' && data && id !== null) {
                try {
                  const parsed: unknown = JSON.parse(data);
                  if (isRecord(parsed) && isString(parsed.kind)) listener.event({ seq: id, kind: parsed.kind, id: isString(parsed.id) ? parsed.id : null });
                } catch { /* a broken line is skipped */ }
              }
            }
          });
          response.on('error', () => { /* 'close' follows */ });
        });
        request.on('error', (error) => drop(reachError(endpoint, error).message));
        current = request;
        request.end();
      };
      open();
      return () => {
        stopped = true;
        if (timer) clearTimeout(timer);
        current?.destroy();
      };
    },
    close() {
      rpcAgent.destroy();
    },
  };
}
