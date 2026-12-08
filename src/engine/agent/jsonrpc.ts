// JSON-RPC 2.0 over newline-delimited JSON on a child's stdio: the wire the Agent Client Protocol uses. Both sides
// send requests, so this answers the agent's requests (permissions, questions) as well as sending Skiller's own.
import type { ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { isRecord } from '../../lib/guards.ts';

/** An error the other side returned, with its JSON-RPC code. */
export class RpcError extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

type Handler = (params: unknown) => unknown;

export type Connection = {
  request(method: string, params: unknown): Promise<unknown>;
  notify(method: string, params: unknown): void;
  /** Answers the other side's `method` requests. An unknown method gets "method not found". */
  onRequest(method: string, handler: Handler): void;
  onNotification(method: string, handler: (params: unknown) => void): void;
  /** Rejects every request still waiting. */
  close(reason: string): void;
};

export function connectStdio(child: ChildProcess): Connection {
  if (!child.stdin || !child.stdout) throw new Error('The agent has no stdio to talk over.');
  const stdin = child.stdin;
  let next = 1;
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const requests = new Map<string, Handler>();
  const notifications = new Map<string, (params: unknown) => void>();
  let closed: string | null = null;

  const write = (message: Record<string, unknown>): void => {
    if (closed || stdin.destroyed) return;
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  };

  const close = (reason: string): void => {
    if (closed) return;
    closed = reason;
    for (const w of waiting.values()) w.reject(new Error(reason));
    waiting.clear();
  };

  createInterface({ input: child.stdout }).on('line', (line) => {
    if (!line.trim()) return;
    let message: unknown;
    try { message = JSON.parse(line); } catch { return; }
    if (!isRecord(message)) return;
    const { id, method } = message;
    if (typeof method !== 'string') {
      if (typeof id !== 'number') return;
      const w = waiting.get(id);
      waiting.delete(id);
      if (!w) return;
      if (isRecord(message.error)) w.reject(new RpcError(typeof message.error.code === 'number' ? message.error.code : -32603, typeof message.error.message === 'string' ? message.error.message : 'error', message.error.data));
      else w.resolve(message.result);
      return;
    }
    if (id === undefined) { notifications.get(method)?.(message.params); return; }
    const handler = requests.get(method);
    if (!handler) { write({ id, error: { code: -32601, message: `Method not found: ${method}` } }); return; }
    void Promise.resolve().then(() => handler(message.params)).then(
      (result) => write({ id, result: result ?? null }),
      (error: unknown) => write({ id, error: { code: error instanceof RpcError ? error.code : -32603, message: error instanceof Error ? error.message : String(error) } }),
    );
  });
  child.once('exit', () => close('The agent stopped.'));
  stdin.on('error', () => close('The agent stopped.'));

  return {
    request: (method, params) => new Promise((resolve, reject) => {
      if (closed) { reject(new Error(closed)); return; }
      const id = next++;
      waiting.set(id, { resolve, reject });
      write({ id, method, params });
    }),
    notify: (method, params) => write({ method, params }),
    onRequest: (method, handler) => { requests.set(method, handler); },
    onNotification: (method, handler) => { notifications.set(method, handler); },
    close,
  };
}
