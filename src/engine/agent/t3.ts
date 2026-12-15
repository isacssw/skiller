// T3 Code behind the agent port (backend.ts), ported from Serra (src/agent/t3.ts and src/t3.ts there) through the `t3`
// CLI only: a session is a T3 thread started in a folder (`t3 project add`, then `t3 thread start`), read with
// `t3 thread show --json` and followed up with `t3 thread send`.
//
// What T3 can't do for Skiller, said plainly: T3's own server runs the agent, so Skiller can't put it in its sandbox,
// hold it to read-only, stop a turn (the CLI has no interrupt) or read what it cost. Skiller drafts on T3 in a scratch
// copy of the target's files and never runs a trial or a grade on it (capabilities.sandboxable is false).
import { isRecord, isString } from '../../lib/guards.ts';
import { run } from '../../lib/run.ts';
import { pollUntilSettled, type AgentBackend, type SessionState, type TranscriptEntry } from './backend.ts';

/** T3 Code's provider instances by the agent's own name. */
const PROVIDERS: Record<string, string> = { claudeAgent: 'Claude Code', codex: 'Codex', cursor: 'Cursor' };

export type T3Cli = (args: string[], input?: string) => Promise<string>;

const parse = (raw: string, what: string): unknown => {
  const start = raw.search(/[[{]/);
  try { return JSON.parse(start === -1 ? raw : raw.slice(start)) as unknown; } catch { throw new Error(`Unexpected output from t3 ${what}: ${raw.slice(0, 200)}`); }
};

export function createT3Backend({ bin, model = null, cli }: { bin: string; model?: string | null; cli?: T3Cli }): AgentBackend {
  const t3: T3Cli = cli ?? ((args, input) => run(bin, args, { timeoutMs: 120_000, ...(input === undefined ? {} : { input }) }));

  const read = async (threadId: string): Promise<SessionState> => {
    const detail = parse(await t3(['thread', 'show', '--messages', '200', '--json', threadId]), 'thread show');
    const thread = isRecord(detail) && isRecord(detail.thread) ? detail.thread : null;
    if (!thread || !isRecord(detail)) throw new Error(`Unexpected t3 thread show output for ${threadId}.`);
    const messages = Array.isArray(detail.messages) ? detail.messages.filter(isRecord) : [];
    // T3's messages carry no time; the thread's first message was sent when the thread was created.
    const startedAt = isString(thread.createdAt) ? thread.createdAt : '';
    const entries: TranscriptEntry[] = messages.flatMap((m, i): TranscriptEntry[] => (m.role === 'user' || m.role === 'assistant') && isString(m.text)
      ? [{ role: m.role, runId: isString(m.runId) ? m.runId : '', text: m.text, at: isString(m.createdAt) ? m.createdAt : i === 0 ? startedAt : '' }] : []);
    const active = isString(thread.activeRunId);
    const pending = typeof thread.pendingRequestCount === 'number' ? thread.pendingRequestCount : 0;
    // T3's CLI puts a failed turn's reason beside the thread (`{ thread, messages, error }`), not in it.
    const error = isString(detail.error) ? detail.error : isString(thread.error) ? thread.error : null;
    return {
      status: active ? (pending ? 'waiting' : 'running') : error ? 'failed' : 'idle',
      error: active ? null : error,
      entries,
      live: null,
      // T3's questions are answered in T3 Code.
      waiting: [],
      cost: null,
      answer: entries.findLast((e) => e.role === 'assistant')?.text ?? null,
      link: isString(thread.link) ? thread.link : null,
      agent: isString(thread.providerInstanceId) ? PROVIDERS[thread.providerInstanceId] ?? null : null,
      model: isString(thread.model) ? thread.model : null,
    };
  };

  return {
    id: 't3',
    key: 't3',
    label: 'T3 Code',
    model,
    capabilities: { sandboxable: false, readOnly: false, interrupt: false, cost: false },
    start: async ({ cwd, title, brief }) => {
      try { await t3(['project', 'add', '--title', title, cwd]); } catch (error) {
        if (!/already exists/i.test(error instanceof Error ? error.message : String(error))) throw error;
      }
      const out = parse(await t3(['thread', 'start', '--title', title, ...(model ? ['--model', model] : []), '--json', cwd, '-'], brief), 'thread start');
      if (!isRecord(out) || !isString(out.threadId)) throw new Error('T3 Code didn\'t start the thread.');
      return out.threadId;
    },
    send: async (threadId, message) => { await t3(['thread', 'send', '--json', threadId, '-'], message); },
    interrupt: async () => { throw new Error('T3\'s CLI can\'t stop a turn. Stop it in T3 Code.'); },
    read,
    wait: (threadId, timeoutMs) => pollUntilSettled(read, threadId, timeoutMs),
    answer: async () => { throw new Error('Answer T3\'s questions in T3 Code.'); },
    close: async () => {},
  };
}
