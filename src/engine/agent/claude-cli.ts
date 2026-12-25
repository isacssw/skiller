// Claude Code's own CLI behind the agent port (backend.ts), with no ACP adapter: `claude -p` speaks newline-delimited
// JSON on stdio (`--input-format stream-json --output-format stream-json`). It runs your installed, signed-in `claude`,
// so trials need nothing extra installed. Skiller starts it like an ACP agent, through `spawn`, which the evals runner
// points at its sandbox (evals/sandbox.ts).
//
// Access (backend.ts), held by Claude Code's own permission rules, never by a mode that skips asking:
// `--permission-mode manual --permission-prompts none` refuses anything that would ask, and `--allowedTools` names
// the only tools that run. A read-only session gets the read and search tools; a policy session gets the tools of
// the kinds it was given; every other tool is taken away (`--disallowedTools`), since Claude Code runs some commands
// it deems read-only without asking. Questions (AskUserQuestion) are refused: the agent asks in its reply instead.
//
// One process per session; each message is a turn, ended by its `result` line.
import { spawn as spawnChild, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { isRecord } from '../../lib/guards.ts';
import type { AcpAgent, AcpLaunch } from './agents.ts';
import type { AgentBackend, SessionState, StartSession, TranscriptEntry } from './backend.ts';

/** Claude Code's tools by the ACP kind Skiller's tool policy speaks. */
const TOOL_KINDS: Record<string, string> = {
  Read: 'read', NotebookRead: 'read',
  Glob: 'search', Grep: 'search', LS: 'search',
  Edit: 'edit', MultiEdit: 'edit', Write: 'edit', NotebookEdit: 'edit',
  Bash: 'execute', BashOutput: 'execute', KillShell: 'execute', KillBash: 'execute',
  WebFetch: 'fetch', WebSearch: 'fetch',
  TodoWrite: 'think',
  Skill: 'other',
};
/** Always allowed: loading a skill is what a trial tests, and a to-do list touches nothing. */
const ALWAYS = ['Skill', 'TodoWrite'];
const OUTPUT_CHARS = 2000;

/** The flags that hold a session to its access. */
export function claudeAccessArgs(access: StartSession['access'], tools: string[] = []): string[] {
  const kinds = access === 'read-only' ? ['read', 'search'] : tools;
  const allowed = [...new Set([...ALWAYS, ...Object.keys(TOOL_KINDS).filter((t) => kinds.includes(TOOL_KINDS[t] ?? ''))])];
  // Claude Code runs some commands without asking (`ls`, `git status`): a kind outside the policy is taken away outright.
  const blocked = [...Object.keys(TOOL_KINDS).filter((t) => !allowed.includes(t)), 'AskUserQuestion'];
  return ['--permission-mode', 'manual', '--permission-prompts', 'none', '--allowedTools', allowed.join(','), '--disallowedTools', blocked.join(',')];
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A tool call in words, as the transcript and the trial timeline show it. */
function toolTitle(name: string, input: Record<string, unknown>): string {
  const path = str(input.file_path) || str(input.notebook_path) || str(input.path);
  switch (name) {
    case 'Skill': return `Load skill: ${str(input.skill) || str(input.name)}`;
    case 'Read': case 'Edit': case 'MultiEdit': case 'Write': case 'NotebookEdit': return `${name} ${path}`;
    case 'Bash': return str(input.command).slice(0, 200) || 'Run a command';
    case 'Grep': return `Search for ${str(input.pattern)}${path ? ` in ${path}` : ''}`;
    case 'Glob': return `Find ${str(input.pattern)}`;
    case 'WebFetch': return `Fetch ${str(input.url)}`;
    case 'WebSearch': return `Search the web for ${str(input.query)}`;
    default: return name;
  }
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (isRecord(c) && c.type === 'text' ? str(c.text) : '')).filter(Boolean).join('\n');
  return '';
}

const DENIED = /requested permissions? to use|haven't granted|No such tool available|disabled for this session|permission (?:to use .* )?(?:was )?denied|not allowed/i;

/** Why a turn failed, as a fixed sentence: never the agent's own text, which can quote the brief. */
function failure(text: string, name: string): string {
  if (/not logged in|\/login|invalid api key|authenticat|oauth/i.test(text)) return `${name} needs you to sign in. Run \`claude\` once in a terminal and sign in, then try again.`;
  if (/rate.?limit|usage limit|overloaded/i.test(text)) return `${name} hit its usage or rate limit. Try again later.`;
  return `${name} stopped with an error.`;
}

type Session = {
  id: string;
  child: ChildProcess;
  runs: number;
  active: string | null;
  reply: string;
  open: Map<string, { id: string; title: string; kind: string | null; runId: string }>;
  entries: TranscriptEntry[];
  queue: string[];
  cost: { amount: number; currency: string } | null;
  failed: string | null;
  answer: string | null;
  exited: boolean;
  stderr: string;
};

export type ClaudeCliOptions = {
  agent: AcpAgent;
  launch: AcpLaunch;
  model?: string | null;
  spawn?: (launch: AcpLaunch, cwd: string) => ChildProcess;
  log?: (line: string) => void;
  now?: () => Date;
};

const defaultSpawn = (launch: AcpLaunch, cwd: string): ChildProcess =>
  spawnChild(launch.command, launch.args, { cwd, env: launch.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });

export function createClaudeCliBackend({ agent, launch, model = null, spawn = defaultSpawn, log = () => {}, now = () => new Date() }: ClaudeCliOptions): AgentBackend {
  const sessions = new Map<string, Session>();
  const wakers = new Set<() => void>();
  const changed = (): void => { for (const wake of [...wakers]) wake(); };
  const note = (s: Session, entry: Omit<TranscriptEntry, 'at'>): void => { s.entries.push({ ...entry, at: now().toISOString() }); changed(); };
  const runOf = (s: Session): string => s.active ?? `run-${s.runs}`;

  const write = (s: Session, line: unknown): void => { if (!s.exited) s.child.stdin?.write(`${JSON.stringify(line)}\n`); };

  const endTurn = (s: Session, error: string | null): void => {
    if (!s.active) return;
    const runId = s.active;
    if (s.reply) { s.answer = s.reply; note(s, { role: 'assistant', runId, text: s.reply }); }
    s.failed = error;
    s.active = null;
    s.open.clear();
    changed();
    const next = s.queue.shift();
    if (next !== undefined && !s.exited) turn(s, next);
  };

  const turn = (s: Session, text: string): void => {
    s.runs += 1;
    const runId = `run-${s.runs}`;
    note(s, { role: 'user', runId, text });
    s.active = runId;
    s.reply = '';
    s.failed = null;
    write(s, { type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } });
    changed();
  };

  const onLine = (s: Session, line: string): void => {
    let msg: unknown;
    try { msg = JSON.parse(line); } catch { return; }
    if (!isRecord(msg)) return;
    const message = isRecord(msg.message) ? msg.message : null;
    const content = Array.isArray(message?.content) ? message.content.filter(isRecord) : [];
    if (msg.type === 'assistant') {
      for (const c of content) {
        if (c.type === 'text') s.reply += `${s.reply ? '\n\n' : ''}${str(c.text)}`;
        if (c.type === 'tool_use') {
          const name = str(c.name);
          s.open.set(str(c.id), { id: str(c.id), title: toolTitle(name, isRecord(c.input) ? c.input : {}), kind: TOOL_KINDS[name] ?? 'other', runId: runOf(s) });
        }
      }
      changed();
    } else if (msg.type === 'user') {
      for (const c of content) {
        if (c.type !== 'tool_result') continue;
        const id = str(c.tool_use_id);
        const open = s.open.get(id) ?? { id, title: 'Tool', kind: 'other', runId: runOf(s) };
        s.open.delete(id);
        const output = resultText(c.content).slice(0, OUTPUT_CHARS);
        const kind = open.kind ?? 'other';
        if (c.is_error === true && DENIED.test(output)) {
          note(s, { role: 'tool', runId: open.runId, text: `Asked to use ${open.title} (${kind}): refused by the tool policy`, kind, ask: 'permission', outcome: 'denied' });
        } else {
          note(s, { role: 'tool', runId: open.runId, text: open.title, kind, ...(c.is_error === true ? { failed: true } : {}), ...(output ? { output } : {}) });
        }
      }
    } else if (msg.type === 'result') {
      if (typeof msg.total_cost_usd === 'number') s.cost = { amount: msg.total_cost_usd, currency: 'USD' };
      const bad = msg.is_error === true || (typeof msg.subtype === 'string' && msg.subtype !== 'success');
      if (bad) log(`${agent.name}'s turn ended: ${str(msg.subtype)}.`);
      endTurn(s, bad ? failure(`${str(msg.result)} ${str(msg.subtype)}`, agent.name) : null);
    }
  };

  const get = (id: string): Session => {
    const s = sessions.get(id);
    if (!s) throw new Error(`${agent.name}'s session ${id} ended. Ask again.`);
    return s;
  };

  const state = (s: Session): SessionState => ({
    status: s.active ? 'running' : s.failed ? 'failed' : 'idle',
    error: s.active ? null : s.failed,
    entries: s.entries.map((e) => ({ ...e })),
    live: s.active ? { reply: s.reply, tools: [...s.open.values()].map(({ id, title, kind }) => ({ id, title, kind })) } : null,
    waiting: [],
    cost: s.cost,
    answer: s.answer,
  });

  const stop = async (s: Session): Promise<void> => {
    const c = s.child;
    if (s.exited || c.exitCode !== null || c.signalCode !== null) return;
    const ended = new Promise<void>((resolve) => { c.once('exit', () => resolve()); });
    c.stdin?.end();
    const kill = (signal: NodeJS.Signals): void => {
      try { if (c.pid) { process.kill(-c.pid, signal); return; } } catch { /* not a group leader */ }
      c.kill(signal);
    };
    const term = setTimeout(() => kill('SIGTERM'), 500);
    const hard = setTimeout(() => kill('SIGKILL'), 2500);
    await ended;
    clearTimeout(term);
    clearTimeout(hard);
  };

  return {
    id: 'acp',
    key: `acp:${agent.id}`,
    label: agent.name,
    model,
    capabilities: { sandboxable: true, readOnly: true, interrupt: true, cost: true },
    start: async (input) => {
      const args = [
        ...launch.args, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
        '--strict-mcp-config', '--no-session-persistence', ...claudeAccessArgs(input.access, input.tools),
        ...(model ? ['--model', model] : []),
      ];
      const child = spawn({ ...launch, args }, input.cwd);
      const s: Session = {
        id: randomUUID(), child, runs: 0, active: null, reply: '', open: new Map(), entries: [], queue: [], cost: null, failed: null,
        answer: null, exited: false, stderr: '',
      };
      sessions.set(s.id, s);
      // It can end before it reads what is written to it (EPIPE): `close` below says why.
      child.stdin?.on('error', () => {});
      child.stderr?.on('data', (chunk: Buffer) => { s.stderr = `${s.stderr}${chunk.toString()}`.slice(-4000); });
      if (child.stdout) createInterface({ input: child.stdout }).on('line', (line) => onLine(s, line));
      const gone = (why: string): void => {
        if (s.exited) return;
        s.exited = true;
        if (s.stderr.trim()) log(`${agent.name} stopped; last log line: ${s.stderr.trim().split('\n').at(-1)?.slice(0, 200) ?? ''}`);
        s.queue = [];
        endTurn(s, why);
        changed();
      };
      child.once('error', (error: NodeJS.ErrnoException) => gone(error.code === 'ENOENT' ? `No \`${launch.command}\`. Install ${agent.name}, or pick another agent in Settings.` : `${agent.name} couldn't start: ${error.message}`));
      // stdout can still hold the last lines when the process exits: let them land first.
      child.once('close', (code, signal) => gone(s.stderr && /log ?in|auth/i.test(s.stderr) ? failure(s.stderr, agent.name) : `${agent.name} stopped (${signal ?? `exit ${code ?? '?'}`}).`));
      turn(s, input.brief);
      return s.id;
    },
    send: async (id, message) => {
      const s = get(id);
      if (s.exited) throw new Error(`${agent.name} has stopped. Start a new session.`);
      if (s.active) s.queue.push(message);
      else turn(s, message);
    },
    interrupt: async (id) => {
      const s = get(id);
      s.queue = [];
      if (s.active) write(s, { type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } });
    },
    read: async (id) => state(get(id)),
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
    answer: async () => { throw new Error(`${agent.name} asks in its reply here; answer it with a message.`); },
    close: async () => { await Promise.all([...sessions.values()].map(stop)); },
  };
}
