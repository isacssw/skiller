// The built-in agent: the ACP backend against the scripted agent (fixtures/fake-acp-agent), the agent choice in
// Settings, and the T3 backend against a fake `t3` CLI. Nothing here calls a model or the network.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { createAcpBackend } from '../src/engine/agent/acp.ts';
import { askAgent } from '../src/engine/agent/ask.ts';
import { launchFor, readAgentSettings, searchPath, writeAgentSettings, type AcpAgent } from '../src/engine/agent/agents.ts';
import { claudeAccessArgs } from '../src/engine/agent/claude-cli.ts';
import { programDirs, sandboxAvailable, sandboxEnv } from '../src/engine/evals/sandbox.ts';
import type { AgentBackend, SessionState } from '../src/engine/agent/backend.ts';
import { backendFor, chooseTrialAgent, NO_TRIAL_AGENT } from '../src/engine/agent/select.ts';
import { createT3Backend } from '../src/engine/agent/t3.ts';
import { createEngine } from '../src/engine/index.ts';
import { FAKE_AGENT, FAKE_CLAUDE_CLI, NEEDS_SANDBOX, withFakeAgent } from './fixture-home.ts';

const dirs: string[] = [];
const backends: AgentBackend[] = [];
const newDir = (): string => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-agent-'))); dirs.push(d); return d; };
after(async () => {
  for (const b of backends) await b.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const fake = (args: string[] = []): AcpAgent => ({ id: 'fake', name: 'Scripted agent', command: process.execPath, args: [FAKE_AGENT, ...args], apiHosts: [] });
const backendOf = (args: string[] = [], model: string | null = null): AgentBackend => {
  const agent = fake(args);
  const b = createAcpBackend({ agent, launch: { command: agent.command, args: agent.args, env: { PATH: process.env.PATH ?? '', HOME: newDir() } }, model });
  backends.push(b);
  return b;
};

const until = async (b: AgentBackend, id: string, done: (s: SessionState) => boolean): Promise<SessionState> => {
  for (let i = 0; i < 200; i++) {
    const s = await b.read(id);
    if (done(s)) return s;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timed out');
};

describe('ACP backend', () => {
  test('a draft streams tools, waits on a question, and ends with the reply once it is answered', async () => {
    const cwd = newDir();
    mkdirSync(join(cwd, 'target'));
    writeFileSync(join(cwd, 'target/SKILL.md'), '# a skill\n');
    const b = backendOf([], 'scripted');
    const brief = '[skiller:draft] Draft.\n```skiller-context\n{"target":{"title":"bug-fix"},"skills":["a"],"files":["target/SKILL.md"],"fixture":"bug-fix-eval"}\n```';
    const id = await b.start({ cwd, title: 'draft', brief, access: 'read-only' });
    const waiting = await until(b, id, (s) => s.waiting.length > 0);
    assert.equal(waiting.status, 'waiting');
    assert.equal(waiting.waiting[0]?.questions[0]?.question, 'Should QA have to attach proof (test output or a screenshot) to pass?');
    assert.deepEqual(waiting.waiting[0]?.questions[0]?.options.map((o) => o.label), ['Yes', 'No']);
    assert.ok(waiting.entries.some((e) => e.role === 'tool' && e.text === 'Read target/SKILL.md' && !e.failed), 'the read shows as a tool call');
    await b.answer(id, waiting.waiting[0]!.requestId, { qaProof: 'true' });
    const done = await b.wait(id, 10_000);
    assert.equal(done.status, 'idle');
    assert.match(done.answer ?? '', /QA will need proof/);
    assert.match(done.answer ?? '', /```skiller-suite/);
    assert.ok(done.cost && done.cost.amount > 0, 'the cost the agent reported is kept');
    assert.equal(done.entries.find((e) => e.ask === 'question')?.outcome, 'answered');
  });

  test('a read-only session refuses every tool that asks: the file stays as it was', async () => {
    const cwd = newDir();
    mkdirSync(join(cwd, 'src'));
    writeFileSync(join(cwd, 'src/pager.js'), 'start + size + 1\n');
    const b = backendOf();
    const id = await b.start({ cwd, title: 'trial', brief: '[skiller:trial] Fix it.\n```skiller-context\n{"task":"t"}\n```', access: 'read-only' });
    const done = await b.wait(id, 10_000);
    assert.notEqual(done.status, 'running');
    const asks = done.entries.filter((e) => e.ask === 'permission');
    assert.ok(asks.length > 0 && asks.every((e) => e.outcome === 'denied'), 'every permission was refused');
    assert.equal(readFileSync(join(cwd, 'src/pager.js'), 'utf8'), 'start + size + 1\n');
  });

  test('a policy session allows only the tool kinds it was given', async () => {
    const cwd = newDir();
    mkdirSync(join(cwd, 'src'));
    writeFileSync(join(cwd, 'src/pager.js'), 'start + size + 1\n');
    const b = backendOf();
    const id = await b.start({ cwd, title: 'trial', brief: '[skiller:trial] Fix it.\n```skiller-context\n{"task":"t"}\n```', access: 'policy', tools: ['read', 'edit'] });
    const done = await b.wait(id, 10_000);
    const asks = done.entries.filter((e) => e.ask === 'permission');
    assert.ok(asks.some((e) => e.kind === 'edit' && e.outcome === 'allowed'), 'edit is allowed');
    assert.ok(asks.some((e) => e.kind === 'execute' && e.outcome === 'denied'), 'execute is refused');
    assert.equal(readFileSync(join(cwd, 'src/pager.js'), 'utf8'), 'start + size\n');
  });

  test('the model asked for is set on the session', async () => {
    const b = backendOf([], 'scripted');
    const id = await b.start({ cwd: newDir(), title: 'hello', brief: 'hello', access: 'read-only' });
    assert.match((await b.wait(id, 10_000)).answer ?? '', /Model: scripted/);
  });

  test('interrupt stops a turn that is going', async () => {
    const cwd = newDir();
    mkdirSync(join(cwd, 'src'));
    writeFileSync(join(cwd, 'src/pager.js'), 'start + size + 1\n');
    const b = backendOf(['--delay-ms', '400']);
    const id = await b.start({ cwd, title: 'trial', brief: '[skiller:trial] Fix it.\n```skiller-context\n{"task":"t"}\n```', access: 'policy', tools: ['read'] });
    await until(b, id, (s) => s.entries.some((e) => e.role === 'tool'));
    await b.interrupt(id);
    const done = await b.wait(id, 10_000);
    assert.equal(done.status, 'failed');
    assert.equal(done.error, 'Stopped.');
  });

  test('an agent that never finishes starting: a close ends it at once, and its process with it', async () => {
    let child: ChildProcess | undefined;
    const agent = fake(['--hang']);
    const b = createAcpBackend({ agent, launch: { command: agent.command, args: agent.args, env: { PATH: process.env.PATH ?? '', HOME: newDir() } }, spawn: (l, cwd) => (child = spawn(l.command, l.args, { cwd, env: l.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true })) });
    const started = assert.rejects(b.start({ cwd: newDir(), title: 'x', brief: 'x', access: 'read-only' }), /Skiller closed the session|stopped/);
    await new Promise((r) => { setTimeout(r, 200); });
    const from = Date.now();
    await b.close();
    await started;
    assert.ok(Date.now() - from < 2500, `${Date.now() - from} ms`);
    assert.ok(child && (child.exitCode !== null || child.signalCode !== null), 'the process is gone');
  });

  test('a close while the model is being set starts no second agent', async () => {
    const script = join(newDir(), 'agent.mjs');
    // Opens a session, then never answers the request that sets its model.
    writeFileSync(script, `import { createInterface } from 'node:readline';
const say = (id, result) => console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line);
  if (method === 'initialize') say(id, { protocolVersion: 1 });
  if (method === 'session/new') say(id, { sessionId: 's1', configOptions: [{ id: 'model', category: 'model' }] });
  if (method === 'session/set_config_option') console.error('asked');
});`);
    const started: ChildProcess[] = [];
    let asked = (): void => {};
    const settingModel = new Promise<void>((resolve) => { asked = resolve; });
    const b = createAcpBackend({
      agent: { ...fake(), args: [script] }, launch: { command: process.execPath, args: [script], env: {} }, model: 'any',
      spawn: (l, cwd) => {
        const child = spawn(l.command, l.args, { cwd, env: l.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
        started.push(child);
        child.stderr.once('data', asked);
        return child;
      },
    });
    const start = b.start({ cwd: newDir(), title: 'x', brief: 'x', access: 'read-only' });
    await settingModel;
    try {
      await Promise.all([assert.rejects(start, /Skiller closed the session/), b.close()]);
      assert.equal(started.length, 1);
    } finally { for (const c of started) c.kill('SIGKILL'); }
  });

  test('a stop, or the time limit, ends a question to an agent that never starts', NEEDS_SANDBOX, async () => {
    const ask = (minutes: number, signal: AbortSignal) => {
      const workdir = newDir();
      for (const d of ['home', 'tmp']) mkdirSync(join(workdir, d));
      return askAgent({ home: newDir(), choice: { backend: 'acp', agent: fake(['--hang']), model: null, key: 'acp:fake', label: 'Scripted agent' }, workdir, title: 'x', brief: 'x', signal, minutes, next: 'Ask again.', log: () => {} });
    };
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 300);
    const from = Date.now();
    await assert.rejects(ask(10, stop.signal), /^Error: Stopped\.$/);
    await assert.rejects(ask(0.005, new AbortController().signal), /The agent took over .* minutes\. Ask again\./);
    assert.ok(Date.now() - from < 8000, `${Date.now() - from} ms`);
  });

  test('an agent that is not installed says so in a sentence', async () => {
    const agent: AcpAgent = { id: 'nope', name: 'Nope', command: '/nonexistent/agent', args: [], apiHosts: [] };
    const b = createAcpBackend({ agent, launch: { command: agent.command, args: [], env: {} } });
    backends.push(b);
    await assert.rejects(b.start({ cwd: newDir(), title: 'x', brief: 'x', access: 'read-only' }), /No `\/nonexistent\/agent`\. Install /);
  });
});

describe('the agent choice in Settings', () => {
  test('T3 by default; an ACP agent and a model per agent once picked; a bad model or unknown agent refused', async () => {
    const home = newDir();
    assert.equal(readAgentSettings(home).backend, 't3');
    withFakeAgent(home);
    const engine = createEngine({ home });
    const view = await engine.agentSettings();
    assert.equal(view.backend, 'acp');
    const row = view.agents.find((a) => a.id === 'fake');
    assert.equal(row?.installed, true, 'the scripted agent is found');
    assert.equal(row?.model, 'scripted');
    assert.deepEqual(view.agents.slice(0, 4).map((a) => a.name), ['Claude Code', 'Codex', 'Gemini CLI', 'OpenCode']);
    if (sandboxAvailable()) assert.ok(view.sandbox.covers.length > 0 && view.sandbox.doesNotCover.length > 0, 'what the sandbox covers and does not is said');
    else assert.deepEqual(view.sandbox, { available: false, covers: [], doesNotCover: [] }, 'no sandbox here (Linux): no coverage is claimed');
    const next = await engine.updateAgentSettings({ backend: 'acp', agent: 'fake', model: 'other-model' });
    assert.equal(next.agents.find((a) => a.id === 'fake')?.model, 'other-model');
    assert.throws(() => writeAgentSettings(home, { backend: 'acp', agent: 'fake', model: '--rm' }), /isn't a model name/);
    await assert.rejects(engine.updateAgentSettings({ backend: 'acp', agent: 'ghost' }), /No agent "ghost"\./);
    assert.equal((await engine.updateAgentSettings({ backend: 't3' })).backend, 't3');
  });

  test('drafting on T3, trials run on the ACP agent installed here; with none, the reason says what to install', () => {
    const home = newDir();
    withFakeAgent(home);
    writeAgentSettings(home, { backend: 't3' });
    const trialAgent = chooseTrialAgent(home);
    assert.equal(trialAgent?.agent.id, 'claude', 'T3 drafts; Claude Code, first of the agents installed here, runs trials');
    assert.equal(trialAgent?.agent.needs, FAKE_CLAUDE_CLI, 'in a fixture home, the scripted CLI, never the real one');
    const bare = newDir();
    mkdirSync(join(bare, '.skiller'), { recursive: true });
    writeFileSync(join(bare, '.skiller/agent.json'), JSON.stringify({ backend: 't3', agents: [{ id: 'claude', name: 'Claude Code', command: '/nonexistent/claude-agent-acp', apiHosts: [] }, { id: 'codex', name: 'Codex', command: '/nonexistent/codex-acp', apiHosts: [] }, { id: 'gemini', name: 'Gemini CLI', command: '/nonexistent/gemini', apiHosts: [] }, { id: 'opencode', name: 'OpenCode', command: '/nonexistent/opencode', apiHosts: [] }] }));
    assert.equal(chooseTrialAgent(bare), null);
    assert.match(NO_TRIAL_AGENT, /^No agent to run on .+\. Install Claude Code and sign in once with `claude`\.$/);
    assert.doesNotMatch(NO_TRIAL_AGENT, /npm|-g /, 'nothing to install globally');
  });
});

describe('T3 backend', () => {
  test('starts a thread in the folder with the brief on stdin and reads its messages', async () => {
    const calls: { args: string[]; input?: string }[] = [];
    const b = createT3Backend({
      bin: 't3', model: 'gpt-x',
      cli: async (args, input) => {
        calls.push({ args, ...(input === undefined ? {} : { input }) });
        if (args[1] === 'start') return JSON.stringify({ threadId: 'th-1' });
        if (args[1] === 'show') return JSON.stringify({ thread: { activeRunId: null, latestRunId: 'r1', pendingRequestCount: 0, createdAt: '2026-12-06T10:00:00.000Z' }, messages: [{ role: 'user', runId: 'r1', text: 'hi' }, { role: 'assistant', runId: 'r1', text: 'done' }] });
        return '';
      },
    });
    const id = await b.start({ cwd: '/tmp/x', title: 'Draft', brief: 'the brief', access: 'read-only' });
    assert.equal(id, 'th-1');
    assert.deepEqual(calls[0]?.args, ['project', 'add', '--title', 'Draft', '/tmp/x']);
    assert.deepEqual(calls[1], { args: ['thread', 'start', '--title', 'Draft', '--model', 'gpt-x', '--json', '/tmp/x', '-'], input: 'the brief' });
    const state = await b.read(id);
    assert.equal(state.status, 'idle');
    assert.equal(state.answer, 'done');
    assert.equal(state.entries[0]?.at, '2026-12-06T10:00:00.000Z', 'the first message is dated by the thread, so a draft shows a clock');
    assert.equal(b.capabilities.sandboxable, false, 'T3 can\'t run inside Skiller\'s sandbox');
    await assert.rejects(b.interrupt(id), /can't stop a turn/);
  });

  test('a failed turn reads as failed, with the reason T3 gives beside the thread', async () => {
    const b = createT3Backend({
      bin: 't3',
      cli: async () => JSON.stringify({ thread: { activeRunId: null, pendingRequestCount: 0 }, messages: [{ role: 'user', runId: 'r1', text: 'hi' }], error: 'Not signed in.' }),
    });
    const state = await b.read('th-1');
    assert.equal(state.status, 'failed');
    assert.equal(state.error, 'Not signed in.');
  });
});

test('an agent that signs in through the Keychain finds it from a scratch home, and only that folder is readable', () => {
  const home = newDir();
  const agent: AcpAgent = { ...fake(), login: 'keychain' };
  const launch = launchFor(agent, { HOME: home }, process.env.PATH ?? '');
  assert.ok(!('missing' in launch));
  const own = join(userInfo().homedir, 'Library/Keychains');
  if (!existsSync(own)) {
    assert.equal(launch.readable, undefined, 'no Keychains folder (Linux): nothing is linked or made readable');
    return;
  }
  assert.deepEqual(launch.readable, [own], 'the sandbox may read the Keychains folder, nothing else of the home');
  assert.equal(readlinkSync(join(home, 'Library/Keychains')), own, 'the scratch home links to it');
  assert.ok(programDirs(launch, []).includes(own));
  const plain = launchFor(fake(), { HOME: newDir() }, process.env.PATH ?? '');
  assert.ok(!('missing' in plain) && plain.readable === undefined, 'an agent without it gets nothing');
  assert.equal(sandboxEnv('/w/home', '/w/tmp').CLAUDE_CODE_TMPDIR, '/w/tmp', 'Claude Code keeps its temp files in the session folder');
});

// Claude Code without its ACP adapter: Skiller drives the signed-in `claude` CLI itself (claude-cli.ts), here the
// scripted stand-in fixtures/fake-claude-cli/claude.
describe('Claude Code through its own CLI', () => {
  const FAKE_CLAUDE = FAKE_CLAUDE_CLI;
  const claudeAgent = (env: Record<string, string> = {}): AcpAgent => ({ id: 'claude', name: 'Claude Code', command: '/nonexistent/claude-agent-acp', args: [], env, needs: FAKE_CLAUDE, cli: 'claude', apiHosts: ['api.anthropic.com'] });
  const cliBackend = (extra: Record<string, string> = {}): AgentBackend => {
    const home = newDir();
    const b = backendFor({ backend: 'acp', agent: claudeAgent(extra), model: null, key: 'acp:claude', label: 'Claude Code' }, { env: { PATH: process.env.PATH ?? '', HOME: home } });
    backends.push(b);
    return b;
  };

  test('with no ACP adapter installed, Claude Code is still offered: Skiller runs the signed-in CLI, nothing to install', () => {
    const launch = launchFor(claudeAgent(), { HOME: newDir() }, process.env.PATH ?? '');
    assert.ok(!('missing' in launch), 'not missing');
    assert.equal('protocol' in launch && launch.protocol, 'claude-cli');
    assert.equal(launch.command, FAKE_CLAUDE);
    const home = newDir();
    mkdirSync(join(home, '.skiller'), { recursive: true });
    writeFileSync(join(home, '.skiller/agent.json'), JSON.stringify({ backend: 't3', agents: [{ ...claudeAgent() }] }));
    assert.equal(chooseTrialAgent(home)?.agent.id, 'claude', 'with T3 picked for drafting, trials still find Claude Code');
  });

  test('a trial-style session runs the tools its policy allows and reports the reply and cost', async () => {
    const b = cliBackend();
    const cwd = newDir();
    writeFileSync(join(cwd, 'README.md'), 'hi');
    const id = await b.start({ cwd, title: 't', brief: 'hello there', access: 'policy', tools: ['read', 'execute'] });
    const s = await until(b, id, (x) => x.status !== 'running');
    assert.equal(s.status, 'idle');
    assert.equal(s.answer, 'ok: hello there');
    assert.ok(s.entries.some((e) => e.role === 'tool' && e.kind === 'execute' && e.text === 'ls' && !e.ask), 'Bash ran: execute is allowed');
    assert.equal(s.cost?.amount, 0.01);
  });

  test('a read-only session refuses a command, and the refusal is in the transcript', async () => {
    const b = cliBackend();
    const id = await b.start({ cwd: newDir(), title: 't', brief: 'look around', access: 'read-only' });
    const s = await until(b, id, (x) => x.status !== 'running');
    const refusal = s.entries.find((e) => e.ask === 'permission');
    assert.equal(refusal?.outcome, 'denied');
    assert.match(refusal?.text ?? '', /refused by the tool policy/);
  });

  test('a signed-out Claude Code fails with what to do, not its own text', async () => {
    const b = cliBackend({ FAKE_CLAUDE_SIGNED_OUT: '1' });
    const id = await b.start({ cwd: newDir(), title: 't', brief: 'hi', access: 'policy', tools: ['read'] });
    const s = await until(b, id, (x) => x.status !== 'running');
    assert.equal(s.status, 'failed');
    assert.match(s.error ?? '', /needs you to sign in. Run `claude` once/);
  });

  test('the access flags never put Claude Code in a mode that skips asking', () => {
    const args = claudeAccessArgs('policy', ['read', 'edit']).join(' ');
    assert.match(args, /--permission-mode manual --permission-prompts none/);
    assert.doesNotMatch(args, /bypass|dangerously|acceptEdits|auto/);
    assert.match(args, /--allowedTools Skill,TodoWrite,Read,NotebookRead,Edit,MultiEdit,Write,NotebookEdit/);
    const readOnly = claudeAccessArgs('read-only');
    assert.doesNotMatch(readOnly[readOnly.indexOf('--allowedTools') + 1] ?? '', /Bash|Edit/);
    assert.match(readOnly[readOnly.indexOf('--disallowedTools') + 1] ?? '', /Bash/, 'a command Claude Code would run unasked is taken away');
  });
});

test('Node installed with nvm is found though the app\'s own PATH is short', () => {
  const real = userInfo().homedir;
  const nvm = join(real, '.nvm/versions/node');
  if (!existsSync(nvm)) return;
  assert.ok(searchPath().split(':').some((d) => d.startsWith(nvm)), 'nvm\'s bin folders are on the search path');
});
