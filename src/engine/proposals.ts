// The agent proposes an edit to one of your skills; you approve it as a diff (plan section 3b, the loop's "change a
// skill"). The agent drafts read-only on a scratch copy of the skill, like Eval Studio's drafting: T3 or a sandboxed
// ACP agent, its reply read only once its turn ends, the session kept on disk so a restart finds a T3 thread again.
// Nothing here writes a skill: `planProposal` returns a normal save plan, which `applyPlan` runs and History undoes.
//
// Where things live, under `<home>/.skiller/proposals/<id>/`:
//   proposal.json      the skill, the goal, the run it came from, the folder hash it was made on, status, the reply
//   conversation.json  the agent's conversation and its session (backend, id, link)
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { folderFiles, hashFolder } from '../core/hash.ts';
import { isRecord, isString, readJsonOrNull } from '../lib/guards.ts';
import type { AgentBackend, SessionState, TranscriptEntry } from './agent/backend.ts';
import { backendFor, chooseAgent, type AgentChoice } from './agent/select.ts';
import type { RunFailures } from './evals/index.ts';
import { egressProxy, NO_SANDBOX, programDirs, sandboxAvailable, sandboxEnv, spawnSandboxed } from './evals/sandbox.ts';
import { trialFolder } from './evals/trial.ts';
import { skillMdProblem } from './lifecycle.ts';
import { skillerDir, writeJsonAtomic } from './store.ts';
import type { EditProposalView, FileDiff, Plan, SkillDetail } from './types.ts';

export type ProposalsContext = {
  home: string;
  skillDetail: (name: string) => Promise<SkillDetail>;
  planEdit: (input: { name: string; files: { path: string; content: string }[]; title?: string }) => Promise<Plan>;
  failures: (runId: string) => RunFailures;
  /** The last check's misses ("Does it fire?"), for an edit asked from the Check tab. */
  checkMisses?: (skill: string) => CheckMisses | null;
  now?: () => Date;
  log?: (line: string) => void;
  /** Tests: a stand-in for T3 Code's `t3` command. */
  t3Bin?: string;
};

type Status = EditProposalView['status'];
type ProposedFile = { path: string; content: string };
type SavedSession = { backend: 't3' | 'acp'; id: string; link: string | null };

/** A check's misses, and the compared answers where the skill didn't help (you judged without better, or the same). */
type CheckMisses = { number: number; missed: string[]; extra: string[]; unhelpful?: { prompt: string; with: string; without: string; pick: 'without' | 'same' }[] };

type ProposalRecord = {
  id: string;
  skill: string;
  goal: string;
  runId: string | null;
  /** Asked from a check: the prompts it missed and the ones it fired on but shouldn't have. */
  check?: CheckMisses | null;
  createdAt: string;
  /** The skill folder's hash when the agent was given it: a different hash now means the proposal is stale. */
  base: string;
  status: 'drafting' | 'ready' | 'failed' | 'discarded';
  why: string | null;
  files: ProposedFile[] | null;
  error: string | null;
  /** The last request the person asked with (Ask again), for a new session's brief. */
  request: string | null;
};

type Live = {
  id: string;
  choice: AgentChoice;
  backend: AgentBackend;
  sessionId: string;
  workdir: string;
  closeProxy: () => Promise<void>;
  /** Assistant replies already read. */
  consumed: number;
  prior: TranscriptEntry[];
  saved: string;
  link: string | null;
  state: SessionState | null;
  timer: ReturnType<typeof setTimeout> | null;
  watching: Promise<void> | null;
  closed: boolean;
  /** Until when (ms) a reply is due after a send: a stale idle or failed from the last turn doesn't end the watch. */
  expectUntil: number;
  /** Whether the turn sent last was seen running: once it was, idle or failed is its real end. */
  sawTurn: boolean;
};

const isProposalId = (v: unknown): v is string => isString(v) && /^edit-\d+-[a-f0-9]{4}$/.test(v);

const isRecordFile = (v: unknown): v is ProposalRecord =>
  isRecord(v) && isProposalId(v.id) && isString(v.skill) && isString(v.goal) && isString(v.base) && isString(v.status) && isString(v.createdAt);

/** A reply's ```skiller-skill and ```skiller-file blocks, and the words before them. Throws a sentence when it doesn't hold. */
export function parseProposal(reply: string, skill: string): { why: string; files: ProposedFile[] } {
  const opener = /^(`{3,})skiller-(skill|file)([^\n]*)$/gm;
  const found = [...reply.matchAll(opener)];
  if (!found.some((m) => m[2] === 'skill')) throw new Error('The agent answered without a new SKILL.md (a ```skiller-skill block), so there is nothing to approve. Ask again.');
  const files: ProposedFile[] = [];
  found.forEach((m, i) => {
    const fence = m[1] ?? '```';
    const start = (m.index ?? 0) + m[0].length + 1;
    const end = found[i + 1]?.index ?? reply.length;
    const lines = reply.slice(start, end).split('\n');
    // The block ends at the last fence before the next block: a SKILL.md may hold fences of its own.
    const close = lines.findLastIndex((l) => l.trimEnd() === fence);
    if (close < 0) throw new Error('A block in the agent\'s reply isn\'t closed, so its file may be cut short. Ask again.');
    const content = `${lines.slice(0, close).join('\n')}\n`;
    let path = 'SKILL.md';
    if (m[2] === 'file') {
      const p = /\bpath=("?)([^"\s]+)\1/.exec(m[3] ?? '')?.[2];
      if (!p) throw new Error('A ```skiller-file block in the agent\'s reply names no path=. Ask again.');
      path = p.replace(/^\.\//, '');
    }
    if (path.startsWith('/') || path.split('/').some((x) => x === '..' || x === '' || x === '.')) throw new Error(`The agent wrote to ${path}, outside ${skill}'s folder. Ask again.`);
    if (files.some((f) => f.path === path)) throw new Error(`The agent sent ${path} twice. Ask again.`);
    files.push({ path, content });
  });
  const skillMd = files.find((f) => f.path === 'SKILL.md');
  const problem = skillMd ? skillMdProblem(skillMd.content, skill) : null;
  if (problem) throw new Error(`The agent's SKILL.md doesn't hold: ${problem} Ask again.`);
  const why = reply.slice(0, found[0]?.index ?? 0).trim().slice(0, 2000);
  return { why, files };
}

export function createProposals(ctx: ProposalsContext) {
  const { home } = ctx;
  const now = ctx.now ?? (() => new Date());
  const log = ctx.log ?? (() => {});
  const root = join(skillerDir(home), 'proposals');
  const live = new Map<string, Live>();

  const dir = (id: string): string => join(root, id);
  const read = (id: string): ProposalRecord | null => (isProposalId(id) ? readJsonOrNull(join(dir(id), 'proposal.json'), isRecordFile) : null);
  const get = (id: string): ProposalRecord => {
    const r = read(id);
    if (!r) throw new Error(`No proposal ${String(id)}.`);
    return r;
  };
  const write = (r: ProposalRecord): void => writeJsonAtomic(join(dir(r.id), 'proposal.json'), r);

  const conversationPath = (id: string): string => join(dir(id), 'conversation.json');
  const savedConversation = (id: string): { label: string; model: string | null; entries: TranscriptEntry[]; session: SavedSession | null } => {
    const file = readJsonOrNull(conversationPath(id), isRecord);
    const entries = Array.isArray(file?.entries) ? file.entries.filter((e): e is TranscriptEntry => isRecord(e) && isString(e.text) && (e.role === 'user' || e.role === 'assistant' || e.role === 'tool')) : [];
    const s = isRecord(file?.session) ? file.session : null;
    const session: SavedSession | null = s && (s.backend === 't3' || s.backend === 'acp') && isString(s.id) ? { backend: s.backend, id: s.id, link: isString(s.link) ? s.link : null } : null;
    return { label: isString(file?.label) ? file.label : 'the agent', model: isString(file?.model) ? file.model : null, entries, session };
  };

  /** The skill's folder now: your editable copy, or why it can't be edited. */
  const editable = async (skill: string): Promise<{ detail: SkillDetail; source: string }> => {
    if (!isString(skill) || !skill) throw new Error('Pick a skill.');
    const detail = await ctx.skillDetail(skill);
    if (detail.readOnly) throw new Error(detail.readOnly);
    if (detail.imported) throw new Error(`${detail.name} came from ${detail.sourceLabel ?? 'a repository'}. Edit it by hand as a draft, then Apply locally.`);
    if (!detail.source) throw new Error('No copy of it is on disk.');
    return { detail, source: detail.source };
  };

  const hashOf = (source: string): string => (existsSync(source) ? hashFolder(source).hash : '');

  // --- The brief

  const brief = (r: ProposalRecord, files: string[], previous: ProposalRecord | null): string => {
    const failures = r.runId ? ctx.failures(r.runId) : null;
    const lines = [
      `[skiller:edit] Improve the skill "${r.skill}" so it meets the person's goal.`,
      '',
      `Its files are under skill/ (a copy). You work read-only: every tool that writes is refused. You propose; the person reviews the diff and approves it.`,
      `Goal: ${r.goal}`,
    ];
    if (failures) {
      lines.push('', `Run #${failures.number} of "${failures.title}" failed ${failures.trials.length === 1 ? 'one trial' : `${failures.trials.length} trials`}. Change the skill so an agent following it passes them; don't write to the eval.`, 'Teach the general habit behind each failure, so it holds on any repository. Never name the eval, its graders or checks, or this fixture\'s files, functions or values in the skill: a skill tuned to the test only looks better on this suite.');
      for (const t of failures.trials.slice(0, 8)) {
        lines.push('', `- Task ${t.task} (trial ${t.attempt}): ${t.title}`, `  Prompt: ${t.prompt}`, `  Expected: ${t.expected}`);
        if (t.reason) lines.push(`  Why it failed: ${t.reason}`);
        for (const c of t.failedChecks) lines.push(`  Failed check: ${c}`);
        for (const g of t.grades) lines.push(`  Model grade, ${g.criterion}: ${g.score}/4. ${g.why}`);
      }
    }
    if (r.check) {
      const triggers = r.check.missed.length + r.check.extra.length > 0;
      if (triggers) lines.push('', `Check #${r.check.number} gave an agent prompts in an empty folder with this skill installed. Agents decide whether to load a skill mostly from its name and description (the frontmatter), so start there.`);
      if (r.check.missed.length) lines.push('It should have loaded the skill for these and didn\'t:', ...r.check.missed.map((t) => `- "${t}"`));
      if (r.check.extra.length) lines.push('It loaded the skill for these, which aren\'t its job:', ...r.check.extra.map((t) => `- "${t}"`));
      for (const u of r.check.unhelpful ?? []) {
        lines.push('', `For "${u.prompt}" it loaded the skill, but the person judged the answer ${u.pick === 'without' ? 'worse than without it' : 'no better than without it'}. Make the skill's guidance earn its place for requests like this.`,
          'With the skill:', u.with.slice(0, 1500), 'Without it:', u.without.slice(0, 1500));
      }
      if (triggers) lines.push('Describe the kind of request the skill is for, in the words people use, and what it is not for. Don\'t paste these prompts in.');
      else lines.push('', 'It loads when it should. Improve what it tells the agent to do, so its answers beat the ones without it. Don\'t paste these prompts in.');
    }
    if (previous?.files) {
      lines.push('', 'Your last proposal is below. Revise it as the person asks.');
      for (const f of previous.files) lines.push(`\`\`\`\`skiller-file path=${f.path}`, f.content.trimEnd(), '````');
    }
    if (r.request) lines.push('', `Request: ${r.request}`);
    lines.push(
      '',
      'Change only what the goal needs, and keep the frontmatter name and a description. Answer with a short why (two or three sentences), then the whole new SKILL.md in one block:',
      '````skiller-skill',
      '---',
      `name: ${r.skill}`,
      'description: ...',
      '---',
      '...',
      '````',
      'If another file of the skill must change too, send it whole in its own ````skiller-file path=<path in skill/> block. Use four backticks, as here, so fences inside a file stay inside it.',
      '',
      '```skiller-context',
      JSON.stringify({ skill: r.skill, files: files.map((f) => `skill/${f}`), goal: r.goal, request: r.request, run: failures ? { number: failures.number, failed: failures.trials.map((t) => t.task) } : null, check: r.check ?? null }, null, 2),
      '```',
    );
    return lines.join('\n');
  };

  const listFiles = (folder: string): string[] => folderFiles(folder).filter((f) => !f.split('/').some((p) => p.startsWith('.'))).slice(0, 200);

  // --- The session

  const workdirFor = (id: string, source: string): string => {
    const workdir = trialFolder(`edit-${id}`);
    cpSync(source, join(workdir, 'skill'), { recursive: true, dereference: true, filter: (p) => !/\/(\.git|node_modules)(\/|$)/.test(p) });
    mkdirSync(join(workdir, 'home'), { recursive: true });
    mkdirSync(join(workdir, 'tmp'), { recursive: true });
    return workdir;
  };

  const open = async (r: ProposalRecord, source: string): Promise<void> => {
    const choice = chooseAgent(home);
    if (choice.backend === 'acp' && !sandboxAvailable()) throw new Error(NO_SANDBOX.acp);
    const workdir = workdirFor(r.id, source);
    const proxy = await egressProxy(choice.backend === 'acp' ? choice.agent.apiHosts : [], (e) => { if (!e.allowed) log(`Editing agent: refused a connection to ${e.target}.`); });
    const port = Number(new URL(proxy.url).port);
    const env = sandboxEnv(join(workdir, 'home'), join(workdir, 'tmp'), { HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url, https_proxy: proxy.url, http_proxy: proxy.url });
    let backend: AgentBackend | undefined;
    let sessionId: string;
    try {
      backend = backendFor(choice, {
        env,
        ...(ctx.t3Bin ? { t3Bin: ctx.t3Bin } : {}),
        spawn: (launch, cwd) => spawnSandboxed(launch, { workdir, protect: [home], readable: programDirs(launch, [home]), ports: [port] }, cwd),
        log,
      });
      const text = brief(r, listFiles(join(workdir, 'skill')), r.files ? r : null);
      sessionId = await backend.start({ cwd: workdir, title: `Improve ${r.skill}`, brief: text, access: 'read-only' });
    } catch (error) {
      await backend?.close().catch(() => {});
      await proxy.close();
      try { rmSync(workdir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the start error matters */ }
      throw error;
    }
    attach(r.id, choice, backend, sessionId, workdir, proxy.close, savedConversation(r.id).entries);
  };

  const scheduleWatch = (l: Live): void => {
    if (l.closed || l.timer) return;
    l.timer = setTimeout(() => {
      l.timer = null;
      void watch(l);
    }, 300);
    l.timer.unref();
  };
  const REPLY_WAIT_MS = 120_000;
  const expectReply = (l: Live): void => {
    l.expectUntil = Date.now() + REPLY_WAIT_MS;
    l.sawTurn = false;
    scheduleWatch(l);
  };

  const attach = (id: string, choice: AgentChoice, backend: AgentBackend, sessionId: string, workdir: string, closeProxy: () => Promise<void>, prior: TranscriptEntry[]): Live => {
    const l: Live = { id, choice, backend, sessionId, workdir, closeProxy, consumed: 0, prior, saved: '', link: null, state: null, timer: null, watching: null, closed: false, expectUntil: 0, sawTurn: false };
    live.set(id, l);
    expectReply(l);
    return l;
  };

  /** Finds the T3 thread an earlier Skiller started for this proposal. ACP sessions end with Skiller. */
  const reattach = (r: ProposalRecord): Live | null => {
    const saved = savedConversation(r.id);
    const s = saved.session;
    if (!s || s.backend !== 't3') return null;
    const choice: AgentChoice = { backend: 't3', model: saved.model, key: 't3', label: 'T3 Code' };
    let backend: AgentBackend;
    try { backend = backendFor(choice, { env: {}, ...(ctx.t3Bin ? { t3Bin: ctx.t3Bin } : {}) }); } catch { return null; }
    const mine = encodeURIComponent(s.id);
    const prior = saved.entries.filter((e) => !e.runId.includes(mine) && !e.runId.includes(s.id));
    const l = attach(r.id, choice, backend, s.id, trialFolder(`edit-${r.id}`), async () => {}, prior);
    l.link = s.link;
    // Found again, not just sent to: one look says whether it is still working.
    l.expectUntil = 0;
    return l;
  };

  /** Who works on it: the agent you picked, or the one T3 Code runs it on ("Claude Code via T3 Code"). */
  const labelOf = (l: Live): string => (l.state?.agent ? `${l.state.agent} via ${l.choice.label}` : l.choice.label);
  const modelOf = (l: Live): string | null => l.choice.model ?? l.state?.model ?? null;

  /** Keeps the conversation on disk and reads the reply once the agent's turn has ended. Serialized; stops once idle/failed. */
  const watch = async (l: Live, force = false): Promise<void> => {
    if (l.watching) {
      if (!force) return;
      await l.watching;
    }
    const task = (async (): Promise<void> => {
      let state: SessionState;
      try { state = await l.backend.read(l.sessionId); } catch {
        // A failed read (a busy CLI, say) is tried again while a turn is under way or a reply is due.
        if (l.sawTurn || Date.now() < l.expectUntil) scheduleWatch(l);
        return;
      }
      l.state = state;
      if (state.link) l.link = state.link;
      const signature = `${state.status}:${state.entries.map((e) => e.text.length).join(',')}`;
      if (signature !== l.saved) {
        l.saved = signature;
        const session: SavedSession = { backend: l.backend.id, id: l.sessionId, link: l.link };
        writeJsonAtomic(conversationPath(l.id), { label: labelOf(l), model: modelOf(l), session, entries: [...l.prior, ...state.entries] });
      }
      if (state.status === 'running' || state.status === 'waiting') {
        l.sawTurn = true;
        scheduleWatch(l);
        return;
      }
      const r = read(l.id);
      if (!r || r.status !== 'drafting') { if (l.timer) { clearTimeout(l.timer); l.timer = null; } return; }
      const replies = state.entries.filter((e) => e.role === 'assistant');
      if (replies.length <= l.consumed) {
        // The turn just sent may not have started: idle or failed is from the last one until its reply is due.
        if (!l.sawTurn && Date.now() < l.expectUntil) { scheduleWatch(l); return; }
        if (l.timer) { clearTimeout(l.timer); l.timer = null; }
        if (state.status === 'failed') write({ ...r, status: 'failed', error: `The agent stopped: ${state.error ?? 'no reason given'}. Ask again.` });
        return;
      }
      if (l.timer) { clearTimeout(l.timer); l.timer = null; }
      l.expectUntil = 0;
      l.consumed = replies.length;
      try {
        const { why, files } = parseProposal(replies.at(-1)?.text ?? '', r.skill);
        write({ ...r, status: 'ready', why, files, error: null });
      } catch (error) {
        write({ ...r, status: 'failed', error: error instanceof Error ? error.message : String(error) });
      }
    })();
    l.watching = task;
    try { await task; } finally { l.watching = null; }
  };

  const close = async (id: string): Promise<void> => {
    const l = live.get(id);
    if (!l) return;
    l.closed = true;
    if (l.timer) { clearTimeout(l.timer); l.timer = null; }
    // Each step runs even when one before it fails: the proxy and the work folder never outlive the session.
    try {
      await watch(l, true).catch(() => {});
      live.delete(id);
      await l.backend.close().catch(() => {});
    } finally {
      await l.closeProxy().catch(() => {});
      rmSync(l.workdir, { recursive: true, force: true });
    }
  };

  /** Reads the live session (or finds a T3 one again) before a view is built. */
  const refresh = async (r: ProposalRecord): Promise<void> => {
    let l = live.get(r.id);
    if (!l && r.status === 'drafting') {
      l = reattach(r) ?? undefined;
      if (!l) { write({ ...r, status: 'failed', error: 'Skiller stopped before the agent answered. Ask again.' }); return; }
    }
    if (l) await watch(l, true);
  };

  // --- The view

  const STALE = 'The skill changed since; ask again.';

  const view = async (id: string): Promise<EditProposalView> => {
    const r = get(id);
    const l = live.get(id);
    const saved = savedConversation(id);
    let source: string | null = null;
    try { source = (await ctx.skillDetail(r.skill)).source; } catch { /* the skill is gone */ }
    const current = (path: string): string | null => {
      if (!source) return null;
      try { return readFileSync(join(source, path), 'utf8'); } catch { return null; }
    };
    const files: FileDiff[] = (r.files ?? []).flatMap((f) => {
      const before = current(f.path);
      return before === f.content ? [] : [{ path: f.path, change: before === null ? 'added' as const : 'modified' as const, before, after: f.content, binary: false }];
    });
    const applied = r.status === 'ready' && (r.files?.length ?? 0) > 0 && files.length === 0;
    const stale = r.status === 'ready' && !applied && (!source || hashOf(source) !== r.base);
    const status: Status = applied ? 'applied' : r.status;
    const state = l?.state;
    return {
      id: r.id, skill: r.skill, goal: r.goal, runId: r.runId, createdAt: r.createdAt, status,
      agent: l
        ? { label: labelOf(l), model: modelOf(l), status: state?.status ?? 'running', error: state?.error ?? null, entries: [...l.prior, ...(state?.entries ?? [])], live: state?.live ?? null, waiting: state?.waiting ?? [], costUsd: state?.cost?.amount ?? null, link: l.link }
        : { label: saved.label, model: saved.model, status: 'ended', error: null, entries: saved.entries, live: null, waiting: [], costUsd: null, link: saved.session?.link ?? null },
      why: r.why,
      files,
      error: r.error,
      stale: stale ? STALE : null,
    };
  };

  return {
    proposeEdit: async ({ skill, goal, runId, fromCheck }: { skill: string; goal: string; runId?: string | null; fromCheck?: boolean }): Promise<EditProposalView> => {
      if (!isString(goal) || !goal.trim()) throw new Error('Say what the skill should do better.');
      const { detail, source } = await editable(skill);
      if (runId) {
        const f = ctx.failures(runId);
        if (!f.skills.includes(detail.name)) throw new Error(`Run #${f.number} didn't use ${detail.name}.`);
      }
      const id = `edit-${now().getTime()}-${randomBytes(2).toString('hex')}`;
      const check = fromCheck ? ctx.checkMisses?.(detail.name) ?? null : null;
      if (fromCheck && !check) throw new Error(`Run a check of ${detail.name} first.`);
      const r: ProposalRecord = { id, skill: detail.name, goal: goal.trim().slice(0, 4000), runId: runId ?? null, check, createdAt: now().toISOString(), base: hashOf(source), status: 'drafting', why: null, files: null, error: null, request: null };
      write(r);
      try { await open(r, source); } catch (error) {
        rmSync(dir(id), { recursive: true, force: true });
        throw error;
      }
      await refresh(r);
      return view(id);
    },

    proposal: async (id: string): Promise<EditProposalView> => {
      await refresh(get(id));
      return view(id);
    },

    /** Your proposals for a skill that are still open (drafting, ready, failed), newest first. */
    skillProposals: async (skill: string): Promise<EditProposalView[]> => {
      let ids: string[] = [];
      try { ids = readdirSync(root).filter(isProposalId); } catch { /* none yet */ }
      const mine = ids.map(read).filter((r): r is ProposalRecord => r !== null && r.skill === skill && r.status !== 'discarded').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const views: EditProposalView[] = [];
      for (const r of mine.slice(0, 5)) {
        await refresh(r);
        const v = await view(r.id);
        if (v.status !== 'applied') views.push(v);
      }
      return views;
    },

    askProposal: async ({ id, message }: { id: string; message: string }): Promise<EditProposalView> => {
      if (!isString(message) || !message.trim()) throw new Error('Say what to change.');
      const r = get(id);
      await refresh(r);
      const v = await view(id);
      if (v.status === 'discarded') throw new Error('This proposal was discarded. Ask the agent for a new one.');
      if (v.status === 'applied') throw new Error('This proposal is applied. Ask the agent for a new one.');
      const l = live.get(id);
      const busy = l?.state?.status === 'running' || l?.state?.status === 'waiting';
      if (busy) throw new Error('The agent is still working. Wait for its answer first.');
      const { source } = await editable(r.skill);
      const base = hashOf(source);
      const next: ProposalRecord = { ...get(id), status: 'drafting', error: null, request: message.trim().slice(0, 4000), base };
      write(next);
      // The skill changed since the agent read it: a new session on the files as they are now.
      if (l && base === r.base) {
        await l.backend.send(l.sessionId, brief(next, listFiles(source), next.files ? next : null));
        expectReply(l);
      } else {
        await close(id);
        await open(next, source);
      }
      await refresh(next);
      return view(id);
    },

    discardProposal: async (id: string): Promise<EditProposalView> => {
      get(id);
      await close(id);
      write({ ...get(id), status: 'discarded' });
      return view(id);
    },

    planProposal: async (id: string): Promise<Plan> => {
      const r = get(id);
      // A ready proposal needs nothing from the agent: asking T3 again would only hold Approve back.
      if (r.status === 'drafting') await refresh(r);
      const v = await view(id);
      if (v.status === 'applied') throw new Error('This proposal is already applied.');
      if (v.status !== 'ready' || !r.files) throw new Error(v.status === 'drafting' ? 'The agent is still working on it.' : v.error ?? `This proposal is ${v.status}.`);
      const { source } = await editable(r.skill);
      if (hashOf(source) !== r.base) throw new Error(STALE);
      return ctx.planEdit({ name: r.skill, files: get(id).files ?? [], title: `Apply the agent's edit to ${r.skill}` });
    },

    close: async (): Promise<void> => {
      await Promise.allSettled([...live.keys()].map((id) => close(id)));
    },
  };
}
