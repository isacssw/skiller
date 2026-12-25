// An ACP agent behind the agent port (backend.ts), ported from Serra (src/agent/acp.ts there) without its SDK: the
// Agent Client Protocol v1 is JSON-RPC over stdio (jsonrpc.ts), and Skiller speaks the part it needs: `initialize`,
// `session/new`, `session/set_mode`, `session/set_config_option` (the model), `session/prompt`, `session/cancel`,
// the streamed `session/update`s, and the agent's `session/request_permission` and form `elicitation/create`.
//
// Skiller offers the agent no file system or terminal of its own: the agent uses its own tools, in the folder the
// session opens in. Access (backend.ts): a read-only session refuses every tool that asks and puts questions to a
// person; a policy session allows the tool kinds it was given, refuses the rest, and declines questions. Skiller
// never puts an agent in a mode that skips asking (bypassPermissions and the like).
//
// `spawn` starts the agent: the evals runner passes one that wraps it in the trial's sandbox (evals/sandbox.ts).
import { spawn as spawnChild, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { isRecord } from '../../lib/guards.ts';
import type { AcpAgent, AcpLaunch } from './agents.ts';
import type { AgentBackend, Answers, Question, SessionState, StartSession, TranscriptEntry, WaitingQuestion } from './backend.ts';
import { connectStdio, RpcError, type Connection } from './jsonrpc.ts';

const PROTOCOL_VERSION = 1;
/** Modes in which an agent uses tools without asking: never chosen. */
const PERMISSIVE = /auto|bypass|accept|yolo|full|dont-?ask|never/i;
/** The most a tool's output keeps in the transcript. */
const OUTPUT_CHARS = 2000;

export type AcpBackendOptions = {
  agent: AcpAgent;
  launch: AcpLaunch;
  /** The model asked for; the agent's own default when absent. */
  model?: string | null;
  /** Starts the agent in `cwd`. Default: the launch as is, in a process group of its own. */
  spawn?: (launch: AcpLaunch, cwd: string) => ChildProcess;
  log?: (line: string) => void;
  now?: () => Date;
};

type Waiting = { request: WaitingQuestion; settle: (answers: Answers | null) => void };

type Session = {
  id: string;
  access: StartSession['access'];
  tools: Set<string>;
  runs: number;
  active: string | null;
  reply: string;
  openTools: Map<string, { id: string; title: string; kind: string | null; runId: string }>;
  entries: TranscriptEntry[];
  waiting: Map<string, Waiting>;
  queue: string[];
  cost: { amount: number; currency: string } | null;
  failed: string | null;
  answer: string | null;
};

const defaultSpawn = (launch: AcpLaunch, cwd: string): ChildProcess =>
  spawnChild(launch.command, launch.args, { cwd, env: launch.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A tool result's text: the agent's text content, else its raw output as JSON. */
function outputText(update: Record<string, unknown>): string | undefined {
  const parts = Array.isArray(update.content) ? update.content : [];
  const texts = parts.flatMap((p) => (isRecord(p) && isRecord(p.content) && p.content.type === 'text' && typeof p.content.text === 'string' ? [p.content.text] : []));
  if (texts.length) return texts.join('\n').slice(0, OUTPUT_CHARS);
  if (update.rawOutput !== undefined && update.rawOutput !== null) return JSON.stringify(update.rawOutput).slice(0, OUTPUT_CHARS);
  return undefined;
}

/** Why a turn failed, as a fixed sentence: never the agent's own text, which can quote the brief. */
function turnFailure(error: unknown, name: string): string {
  const code = error instanceof RpcError ? error.code : null;
  const data = error instanceof RpcError && isRecord(error.data) ? error.data : {};
  const kind = typeof data.errorKind === 'string' ? data.errorKind : null;
  if (code === -32000 || kind === 'authentication_failed') return `${name} needs you to sign in. Sign in with its own CLI, then try again.`;
  if (kind === 'rate_limit') return `${name} hit its usage or rate limit. Try again later.`;
  return `${name} stopped with an error${kind ? ` (${kind})` : ''}.`;
}

/** A form elicitation's fields as questions; a boolean is Yes / No. */
function formQuestions(message: string, schema: unknown): Question[] {
  const properties = isRecord(schema) && isRecord(schema.properties) ? schema.properties : {};
  return Object.entries(properties).flatMap(([id, field]): Question[] => {
    if (!isRecord(field)) return [];
    const options = field.type === 'boolean'
      ? [{ label: 'Yes', value: 'true' }, { label: 'No', value: 'false' }]
      : Array.isArray(field.enum) ? field.enum.filter((v): v is string => typeof v === 'string').map((v) => ({ label: v, value: v })) : [];
    const question = typeof field.description === 'string' && field.description.trim() ? field.description : message;
    return [{ id, header: str(field.title), question, options, allowCustomAnswer: options.length === 0 }];
  });
}

function formContent(schema: unknown, answers: Answers): Record<string, unknown> {
  const properties = isRecord(schema) && isRecord(schema.properties) ? schema.properties : {};
  const out: Record<string, unknown> = {};
  for (const [id, value] of Object.entries(answers)) {
    const field = properties[id];
    out[id] = isRecord(field) && field.type === 'boolean' ? value === 'true' : value;
  }
  return out;
}

export function createAcpBackend({ agent, launch, model = null, spawn = defaultSpawn, log = () => {}, now = () => new Date() }: AcpBackendOptions): AgentBackend {
  const sessions = new Map<string, Session>();
  let child: ChildProcess | null = null;
  let connection: Promise<Connection> | null = null;
  /** The connection from its first byte, before the agent has said hello, so a close can end one that never does. */
  let opened: Connection | null = null;
  let exited: string | null = null;
  let stderr = '';
  const wakers = new Set<() => void>();
  const changed = (): void => { for (const wake of [...wakers]) wake(); };

  const note = (s: Session, entry: Omit<TranscriptEntry, 'at'>): TranscriptEntry => {
    const full = { ...entry, at: now().toISOString() };
    s.entries.push(full);
    changed();
    return full;
  };
  const runOf = (s: Session): string => s.active ?? `run-${s.runs}`;

  /** Puts questions to a person and waits for the answers; null when they are cancelled. */
  const askPerson = (s: Session, questions: Question[], kind: 'permission' | 'question'): Promise<Answers | null> => new Promise((resolve) => {
    const requestId = randomUUID();
    const entry = note(s, { role: 'tool', runId: runOf(s), text: `Asked: ${questions.map((q) => q.question).join(' / ')}`, ask: kind });
    s.waiting.set(requestId, {
      request: { requestId, questions },
      settle: (answers) => {
        s.waiting.delete(requestId);
        entry.outcome = answers ? 'answered' : 'cancelled';
        changed();
        resolve(answers);
      },
    });
    changed();
  });

  const agentGone = (why: string): void => {
    exited = why;
    for (const s of sessions.values()) {
      for (const w of [...s.waiting.values()]) w.settle(null);
      if (s.active) { s.failed = why; s.active = null; }
    }
    child = null;
    connection = null;
    changed();
  };

  const wire = (conn: Connection): void => {
    conn.onNotification('session/update', (params) => {
      if (!isRecord(params) || !isRecord(params.update)) return;
      const s = sessions.get(str(params.sessionId));
      if (!s) return;
      const u = params.update;
      const runId = runOf(s);
      switch (u.sessionUpdate) {
        case 'agent_message_chunk':
          if (isRecord(u.content) && u.content.type === 'text') s.reply += str(u.content.text);
          break;
        case 'usage_update':
          if (isRecord(u.cost) && typeof u.cost.amount === 'number') s.cost = { amount: u.cost.amount, currency: str(u.cost.currency) || 'USD' };
          break;
        case 'tool_call':
          s.openTools.set(str(u.toolCallId), { id: str(u.toolCallId), title: str(u.title), kind: typeof u.kind === 'string' ? u.kind : null, runId });
          break;
        case 'tool_call_update': {
          const id = str(u.toolCallId);
          const open = s.openTools.get(id) ?? { id, title: '', kind: null, runId };
          const next = { ...open, ...(typeof u.title === 'string' && u.title ? { title: u.title } : {}), ...(typeof u.kind === 'string' ? { kind: u.kind } : {}) };
          s.openTools.set(id, next);
          if (u.status === 'completed' || u.status === 'failed') {
            s.openTools.delete(id);
            const output = outputText(u);
            note(s, { role: 'tool', runId: next.runId, text: next.title || next.kind || 'Tool', ...(next.kind ? { kind: next.kind } : {}), ...(u.status === 'failed' ? { failed: true } : {}), ...(output ? { output } : {}) });
          }
          break;
        }
        default:
          return;
      }
      changed();
    });

    conn.onRequest('session/request_permission', async (params) => {
      if (!isRecord(params) || !isRecord(params.toolCall)) return { outcome: { outcome: 'cancelled' } };
      const s = sessions.get(str(params.sessionId));
      const options = Array.isArray(params.options) ? params.options.filter(isRecord) : [];
      const pick = (kinds: string[]): unknown => {
        const option = kinds.map((k) => options.find((o) => o.kind === k)).find(Boolean);
        return option ? { outcome: { outcome: 'selected', optionId: option.optionId } } : { outcome: { outcome: 'cancelled' } };
      };
      const kind = str(params.toolCall.kind) || 'other';
      const title = str(params.toolCall.title) || kind;
      if (!s) return pick(['reject_once', 'reject_always']);
      const allow = s.access === 'policy' && s.tools.has(kind);
      note(s, { role: 'tool', runId: runOf(s), text: `Asked to use ${title} (${kind}): ${allow ? 'allowed by the tool policy' : s.access === 'read-only' ? 'refused, read-only' : 'refused by the tool policy'}`, kind, ask: 'permission', outcome: allow ? 'allowed' : 'denied' });
      log(`${agent.name} asked to use ${title} (${kind}): ${allow ? 'allowed' : 'refused'}.`);
      return allow ? pick(['allow_once', 'allow_always']) : pick(['reject_once', 'reject_always']);
    });

    conn.onRequest('elicitation/create', async (params) => {
      if (!isRecord(params) || params.mode !== 'form') return { action: 'decline' };
      const s = sessions.get(str(params.sessionId));
      if (!s) return { action: 'decline' };
      if (s.access === 'policy') {
        note(s, { role: 'tool', runId: runOf(s), text: `Asked: ${str(params.message)} (declined: a trial runs unattended)`, ask: 'question', outcome: 'declined' });
        return { action: 'decline' };
      }
      const questions = formQuestions(str(params.message), params.requestedSchema);
      if (!questions.length) return { action: 'decline' };
      const answers = await askPerson(s, questions, 'question');
      return answers ? { action: 'accept', content: formContent(params.requestedSchema, answers) } : { action: 'cancel' };
    });
  };

  const connect = (cwd: string): Promise<Connection> => (connection ??= (async () => {
    exited = null;
    const started = spawn(launch, cwd);
    child = started;
    stderr = '';
    started.stderr?.on('data', (chunk: Buffer) => { stderr = `${stderr}${chunk.toString()}`.slice(-4000); });
    const gone = new Promise<never>((_resolve, reject) => {
      started.once('error', (error: NodeJS.ErrnoException) => {
        const why = error.code === 'ENOENT' ? `No \`${launch.command}\`. Install ${agent.name}, or pick another agent in Settings.` : `${agent.name} couldn't start: ${error.message}`;
        if (child === started) agentGone(why);
        reject(new Error(why));
      });
      started.once('exit', (code, signal) => {
        const why = exited ?? `${agent.name} stopped (${signal ?? `exit ${code ?? '?'}`}).`;
        if (stderr.trim()) log(`${agent.name} stopped; last log line: ${stderr.trim().split('\n').at(-1)?.slice(0, 200) ?? ''}`);
        if (child === started) agentGone(why);
        reject(new Error(why));
      });
    });
    gone.catch(() => {});
    const conn = connectStdio(started);
    opened = conn;
    wire(conn);
    const hello = await Promise.race([
      conn.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} } },
        clientInfo: { name: 'skiller', version: '1' },
      }),
      gone,
    ]);
    if (isRecord(hello) && hello.protocolVersion !== PROTOCOL_VERSION) log(`${agent.name} speaks ACP ${String(hello.protocolVersion)}; Skiller speaks ${PROTOCOL_VERSION}.`);
    return conn;
  })());

  /** Puts a new session in a mode that asks before tools, and on the chosen model. */
  const configure = async (conn: Connection, sessionId: string, created: Record<string, unknown>, access: StartSession['access']): Promise<void> => {
    const modes = isRecord(created.modes) ? created.modes : null;
    if (modes) {
      const current = str(modes.currentModeId);
      const available = Array.isArray(modes.availableModes) ? modes.availableModes.filter(isRecord).map((m) => str(m.id)) : [];
      const readOnly = access === 'read-only' ? available.find((id) => /^read-?only$/i.test(id)) : undefined;
      const asking = readOnly ?? (PERMISSIVE.test(current) ? available.find((id) => /^(default|manual|ask)$/i.test(id)) : current);
      if (!asking) throw new Error(`${agent.name} has no mode that asks before using tools, so it can't run safely.`);
      if (asking !== current) await conn.request('session/set_mode', { sessionId, modeId: asking });
    }
    if (model) {
      const options = Array.isArray(created.configOptions) ? created.configOptions.filter(isRecord) : [];
      const option = options.find((o) => o.category === 'model' || o.id === 'model');
      if (option) await conn.request('session/set_config_option', { sessionId, configId: option.id, value: model }).catch((e: unknown) => log(`${agent.name} kept its own model: ${e instanceof Error ? e.message : String(e)}`));
      else log(`${agent.name} offers no model choice over ACP; it uses its own default.`);
    }
  };

  const turn = (s: Session, text: string, cwd: string): void => {
    s.runs += 1;
    const runId = `run-${s.runs}`;
    note(s, { role: 'user', runId, text });
    s.active = runId;
    s.reply = '';
    s.failed = null;
    changed();
    void (async () => {
      try {
        const conn = await connect(cwd);
        const done = await conn.request('session/prompt', { sessionId: s.id, prompt: [{ type: 'text', text }] });
        const stop = isRecord(done) ? str(done.stopReason) : '';
        if (stop && stop !== 'end_turn') log(`${agent.name}'s turn ${runId} ended: ${stop}.`);
        if (stop === 'cancelled') s.failed = 'Stopped.';
      } catch (error) {
        if (s.active === runId) s.failed = exited ?? turnFailure(error, agent.name);
      }
      if (s.active !== runId) return;
      if (s.reply) { s.answer = s.reply; note(s, { role: 'assistant', runId, text: s.reply }); }
      for (const w of [...s.waiting.values()]) w.settle(null);
      s.active = null;
      s.openTools.clear();
      changed();
      const next = s.queue.shift();
      if (next !== undefined) turn(s, next, cwd);
    })();
  };

  const cwds = new Map<string, string>();
  const get = (id: string): Session => {
    const s = sessions.get(id);
    if (!s) throw new Error(`${agent.name}'s session ${id} ended. Ask again.`);
    return s;
  };

  const state = (s: Session): SessionState => ({
    status: s.active ? (s.waiting.size ? 'waiting' : 'running') : s.failed ? 'failed' : 'idle',
    error: s.active ? null : s.failed,
    entries: s.entries.map((e) => ({ ...e })),
    live: s.active ? { reply: s.reply, tools: [...s.openTools.values()].map(({ id, title, kind }) => ({ id, title, kind })) } : null,
    waiting: [...s.waiting.values()].map((w) => structuredClone(w.request)),
    cost: s.cost,
    answer: s.answer,
  });

  const read = async (id: string): Promise<SessionState> => state(get(id));

  return {
    id: 'acp',
    key: `acp:${agent.id}`,
    label: agent.name,
    model,
    capabilities: { sandboxable: true, readOnly: true, interrupt: true, cost: true },
    start: async (input) => {
      const conn = await connect(input.cwd);
      let created: unknown;
      try { created = await conn.request('session/new', { cwd: input.cwd, mcpServers: [] }); } catch (error) {
        throw new Error(exited ?? turnFailure(error, agent.name));
      }
      if (!isRecord(created) || typeof created.sessionId !== 'string') throw new Error(`${agent.name} didn't open a session.`);
      const sessionId = created.sessionId;
      await configure(conn, sessionId, created, input.access);
      // Closed, or gone, while it was set up: sending the brief now would start a second agent that nothing stops.
      if (!connection) throw new Error(exited ?? 'Skiller closed the session.');
      const s: Session = {
        id: sessionId, access: input.access, tools: new Set(input.tools ?? []), runs: 0, active: null, reply: '', openTools: new Map(),
        entries: [], waiting: new Map(), queue: [], cost: null, failed: null, answer: null,
      };
      sessions.set(sessionId, s);
      cwds.set(sessionId, input.cwd);
      turn(s, input.brief, input.cwd);
      return sessionId;
    },
    send: async (id, message) => {
      const s = get(id);
      if (s.active) s.queue.push(message);
      else turn(s, message, cwds.get(id) ?? process.cwd());
    },
    interrupt: async (id) => {
      const s = get(id);
      s.queue = [];
      for (const w of [...s.waiting.values()]) w.settle(null);
      if (connection && s.active) (await connection).notify('session/cancel', { sessionId: id });
    },
    read,
    wait: async (id, timeoutMs) => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const current = state(get(id));
        if (current.status !== 'running' || Date.now() >= deadline) return current;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(done, Math.max(0, deadline - Date.now()));
          function done(): void { clearTimeout(timer); wakers.delete(done); resolve(); }
          wakers.add(done);
        });
      }
    },
    answer: async (id, requestId, answers) => {
      const w = get(id).waiting.get(requestId);
      if (!w) throw new Error(`${agent.name} isn't waiting on that question any more.`);
      w.settle(answers);
    },
    close: async () => {
      const running = child;
      const open = opened;
      child = null;
      connection = null;
      opened = null;
      for (const s of sessions.values()) for (const w of [...s.waiting.values()]) w.settle(null);
      open?.close('Skiller closed the session.');
      if (!running || running.exitCode !== null || running.signalCode !== null) return;
      const ended = new Promise<void>((resolve) => { running.once('exit', () => resolve()); });
      running.stdin?.end();
      const kill = (signal: NodeJS.Signals): void => {
        try { if (running.pid) { process.kill(-running.pid, signal); return; } } catch { /* not a group leader */ }
        running.kill(signal);
      };
      kill('SIGTERM');
      const timer = setTimeout(() => kill('SIGKILL'), 2000);
      await ended;
      clearTimeout(timer);
    },
  };
}
