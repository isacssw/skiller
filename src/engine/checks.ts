// "Does it fire?" — the quick check on one skill. Six prompts a person might type (three should make an agent load
// the skill, three shouldn't), each given to your agent in an empty scratch folder with only this skill installed
// (or, asked, with your other skills beside it). A trial ends as soon as the agent loads the skill or answers.
// No test repository, no suite, no approval. Compare answers runs one prompt to the end twice, with the skill and
// without it, for the person to judge.
//
// Where things live, under `<home>/.skiller/checks/<skill>.json`: the prompts, every run with its results, and the
// comparisons.
// Nothing is ever written to the skill's folder.
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ScanResult, Skill } from '../core/types.ts';
import { isRecord, isString, readJsonOrNull } from '../lib/guards.ts';
import type { AgentBackend, SessionState, TranscriptEntry } from './agent/backend.ts';
import { launchFor } from './agent/agents.ts';
import { backendFor, chooseAgent, chooseTrialAgent, NO_TRIAL_AGENT, type AgentChoice } from './agent/select.ts';
import { egressProxy, NO_SANDBOX, programDirs, sandboxAvailable, sandboxEnv, spawnSandboxed } from './evals/sandbox.ts';
import { trialFolder } from './evals/trial.ts';
import type { TrialEvent } from './model.ts';
import { isYourCopy } from './records.ts';
import { skillerDir, writeJsonAtomic } from './store.ts';
import type { CheckAnswerView, CheckCompareView, CheckPick, CheckPrompt, CheckResultView, CheckRunView, CheckSummary, CheckView } from './types.ts';

export type ChecksContext = {
  home: string;
  scan: () => ScanResult;
  now?: () => Date;
  log?: (line: string) => void;
  /** Tests: a stand-in for T3 Code's `t3` command. */
  t3Bin?: string;
};

/** The limits a check runs under, shown on its Run button before it starts. */
const CHECK_LIMITS = { secondsEach: 120, spendUsd: 1, atOnce: 3 } as const;
/** How many prompts of each kind a drafted check has. */
const PER_KIND = 3;

type ResultRecord = {
  prompt: string; text: string; should: boolean;
  state: CheckResultView['state'];
  seconds: number | null; costUsd: number | null; reason: string | null; events: TrialEvent[];
};
type RunRecord = {
  id: string; number: number; startedAt: string; endedAt: string | null;
  status: CheckRunView['status'];
  /** The skill folder's hash it ran on: a different hash now means the skill was edited since. */
  revision: string;
  /** The prompts it ran: a run compares only with one on the same prompts. */
  promptsDigest: string;
  agent: string;
  /** Your other skills installed beside it; missing on runs before the option: 0. */
  others?: number;
  /** What else shaped it: the agent's id and model, and each other skill's name and revision. A run compares only with one on the same setup. */
  setup?: string;
  results: ResultRecord[];
};
type AnswerRecord = CheckAnswerView;
type CompareRecord = {
  prompt: string; text: string; agent: string; startedAt: string; revision: string;
  /** Your other skills installed on both sides; missing on compares before the option: 0. */
  others?: number;
  with: AnswerRecord; without: AnswerRecord; pick: CheckPick | null;
};
type CheckFile = { version: 1; skill: string; prompts: CheckPrompt[]; draftedBy: string | null; runs: RunRecord[]; compares: CompareRecord[] };
const PICKS: readonly CheckPick[] = ['with', 'without', 'same'];

const FILE_RE = /^[A-Za-z0-9._-]+$/;
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** A run's setup, as one comparable string: the agent and model, and the other skills installed with their revisions. */
const setupOf = (choice: { agent: { id: string }; label: string; model: string | null }, others: readonly { name: string; hash: string }[]): string =>
  createHash('sha256').update(JSON.stringify([choice.agent.id, choice.label, choice.model, others.map((o) => `${o.name}@${o.hash}`).toSorted((x, y) => x.localeCompare(y))])).digest('hex').slice(0, 16);
const digestOf = (prompts: CheckPrompt[]): string => createHash('sha256').update(JSON.stringify(prompts.map((p) => [p.text.trim(), p.should]))).digest('hex').slice(0, 16);

/** A result is right when the agent did what the prompt's kind expects: loaded the skill, or left it alone. */
const rightOf = (r: Pick<ResultRecord, 'state' | 'should'>): boolean | null =>
  r.state === 'fired' ? r.should : r.state === 'quiet' ? !r.should : null;

/** Parses the drafting agent's ```skiller-check block: three prompts that should fire, three that shouldn't. */
export function parseCheckDraft(text: string): CheckPrompt[] {
  const m = /```skiller-check\s*\n([\s\S]*?)\n```/.exec(text);
  if (!m?.[1]) throw new Error('The agent sent no prompts. Draft again, or write your own.');
  let data: unknown;
  try { data = JSON.parse(m[1]); } catch { throw new Error('The agent\'s prompts weren\'t valid JSON. Draft again, or write your own.'); }
  if (!isRecord(data)) throw new Error('The agent\'s prompts weren\'t a list. Draft again.');
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isString).map((s) => s.trim()).filter(Boolean).slice(0, PER_KIND) : []);
  const should = list(data.should);
  const shouldNot = list(data.shouldNot ?? data.should_not);
  if (should.length === 0 || shouldNot.length === 0) throw new Error('The agent sent only one kind of prompt. Draft again, or write your own.');
  return [...should.map((t, i) => ({ id: `s${i + 1}`, text: t, should: true })), ...shouldNot.map((t, i) => ({ id: `n${i + 1}`, text: t, should: false }))];
}

/** Checks hand-edited prompts: 1 to 12, each kind at least once, no blank one. */
function cleanPrompts(prompts: unknown): CheckPrompt[] {
  if (!Array.isArray(prompts)) throw new Error('prompts must be a list.');
  const out = prompts.map((p, i): CheckPrompt => {
    if (!isRecord(p) || !isString(p.text) || typeof p.should !== 'boolean') throw new Error('Each prompt needs its text and whether it should fire.');
    const text = p.text.trim().slice(0, 600);
    if (!text) throw new Error('A prompt is empty. Write it, or remove it.');
    return { id: isString(p.id) && /^[\w-]{1,24}$/.test(p.id) ? p.id : `p${i + 1}`, text, should: p.should };
  });
  if (out.length === 0 || out.length > 12) throw new Error('A check has 1 to 12 prompts.');
  if (new Set(out.map((p) => p.id)).size !== out.length) return out.map((p, i) => ({ ...p, id: `p${i + 1}` }));
  return out;
}

/** Did this transcript entry load `skill`? By its Skill tool, or by reading its SKILL.md. A refused try counts: the agent chose it. */
export function loadsSkill(e: Pick<TranscriptEntry, 'role' | 'text'>, skill: string): boolean {
  if (e.role !== 'tool') return false;
  const name = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`skills/${name}/SKILL\\.md`).test(e.text) || new RegExp(`^Load skill: (?:[\\w-]+:)?${name}\\s*$`).test(e.text.trim());
}

export function createChecks(ctx: ChecksContext) {
  const { home } = ctx;
  const now = ctx.now ?? (() => new Date());
  const log = ctx.log ?? (() => {});
  const dir = join(skillerDir(home), 'checks');
  const drafting = new Map<string, { error: string | null; done: Promise<void> | null; cancel: () => void }>();
  const running = new Map<string, { controller: AbortController; done: Promise<void> }>();
  /** Comparisons going, by `<skill>\n<prompt id>`. */
  const comparing = new Map<string, { controller: AbortController; done: Promise<void> }>();

  const fileOf = (skill: string): string => {
    if (!FILE_RE.test(skill)) throw new Error(`Not a skill name: ${skill}`);
    return join(dir, `${skill}.json`);
  };
  const isPrompt = (p: unknown): p is CheckPrompt => isRecord(p) && isString(p.id) && isString(p.text) && typeof p.should === 'boolean';
  const fileCache = new Map<string, { mtimeMs: number; size: number; ino: number; file: CheckFile }>();
  const emptyFile = (skill: string): CheckFile => ({ version: 1, skill, prompts: [], draftedBy: null, runs: [], compares: [] });
  const readCached = (skill: string): CheckFile => {
    const path = fileOf(skill);
    let st: ReturnType<typeof statSync>;
    try { st = statSync(path); } catch { fileCache.delete(path); return emptyFile(skill); }
    const hit = fileCache.get(path);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size && hit.ino === st.ino) return hit.file;
    const raw = readJsonOrNull(path, isRecord);
    const prompts = Array.isArray(raw?.prompts) ? raw.prompts.filter(isPrompt) : [];
    const runs = Array.isArray(raw?.runs) ? raw.runs.filter((r): r is RunRecord => isRecord(r) && isString(r.id) && Array.isArray(r.results)) : [];
    const compares = Array.isArray(raw?.compares) ? raw.compares.filter((c): c is CompareRecord => isRecord(c) && isString(c.prompt) && isRecord(c.with) && isRecord(c.without)) : [];
    const file: CheckFile = { version: 1, skill, prompts, draftedBy: isString(raw?.draftedBy) ? raw.draftedBy : null, runs, compares };
    fileCache.set(path, { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, file });
    return file;
  };
  /** Returns a fresh clone for callers that mutate the record before writing. */
  const read = (skill: string): CheckFile => structuredClone(readCached(skill));
  const write = (f: CheckFile): void => {
    const path = fileOf(f.skill);
    mkdirSync(dir, { recursive: true });
    writeJsonAtomic(path, f);
    fileCache.delete(path);
  };

  /** The skill a check runs on: yours first, else a tool's own. Its folder and the hash of its files. */
  const skillOf = (name: string): { skill: Skill; dir: string; hash: string } => {
    const scan = ctx.scan();
    const skill = scan.skills.find((s) => s.name === name && !s.builtIn) ?? scan.skills.find((s) => s.name === name);
    const copy = skill ? skill.copies.find(isYourCopy) ?? skill.copies[0] : undefined;
    if (!skill || !copy) throw new Error(`No skill named ${name}.`);
    return { skill, dir: copy.realPath, hash: copy.hash };
  };

  /** Your other skills, one copy each: what a run with others installs beside the checked one. */
  const othersOf = (name: string): { name: string; dir: string; hash: string }[] => {
    let skills: Skill[] = [];
    try { skills = ctx.scan().skills; } catch { return []; }
    const seen = new Set<string>([name]);
    return skills.flatMap((s) => {
      if (s.builtIn || seen.has(s.name) || !FILE_RE.test(s.name)) return [];
      const copy = s.copies.find(isYourCopy) ?? s.copies[0];
      if (!copy) return [];
      seen.add(s.name);
      return [{ name: s.name, dir: copy.realPath, hash: copy.hash }];
    });
  };

  // A run left "running" by a Skiller that quit is cut off: its unfinished prompts never count.
  const needsSettle = (f: CheckFile): boolean =>
    f.runs.some((r) => r.status === 'running' && !running.has(f.skill))
    || f.compares.some((c) => !comparing.has(`${f.skill}\n${c.prompt}`) && (c.with.state === 'running' || c.without.state === 'running'));
  const settle = (f: CheckFile): CheckFile => {
    if (!needsSettle(f)) return f;
    const copy = structuredClone(f);
    for (const r of copy.runs) {
      if (r.status !== 'running' || running.has(copy.skill)) continue;
      r.status = 'cancelled';
      r.endedAt ??= now().toISOString();
      for (const x of r.results) if (x.state === 'running' || x.state === 'queued') { x.state = 'cancelled'; x.reason = 'Skiller stopped before it finished.'; }
    }
    for (const c of copy.compares) {
      if (comparing.has(`${copy.skill}\n${c.prompt}`)) continue;
      for (const a of [c.with, c.without]) if (a.state === 'running') { a.state = 'cancelled'; a.reason = 'Skiller stopped before it finished.'; }
    }
    write(copy);
    return copy;
  };

  const runView = (r: RunRecord): CheckRunView => {
    const results: CheckResultView[] = r.results.map((x) => ({ ...x, right: rightOf(x) }));
    const done = results.filter((x) => x.right !== null);
    const should = results.filter((x) => x.should);
    const not = results.filter((x) => !x.should);
    const cost = results.reduce<number | null>((sum, x) => (x.costUsd === null ? sum : (sum ?? 0) + x.costUsd), null);
    return {
      id: r.id, number: r.number, status: r.status, startedAt: r.startedAt, endedAt: r.endedAt, revision: r.revision, agent: r.agent, others: r.others ?? 0, setup: r.setup ?? null,
      right: done.filter((x) => x.right).length, total: results.length,
      fires: { right: should.filter((x) => x.right).length, of: should.length },
      quiet: { right: not.filter((x) => x.right).length, of: not.length },
      errors: results.filter((x) => x.state === 'error').length,
      costUsd: cost === null ? null : Math.round(cost * 100) / 100,
      seconds: r.endedAt ? Math.round((Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 1000) : null,
      promptsDigest: r.promptsDigest,
      results,
    };
  };

  /** Why Run can't start here, in a sentence; null when it can. */
  const blocked = (): string | null => {
    if (!sandboxAvailable()) return NO_SANDBOX.trial;
    try {
      const choice = chooseTrialAgent(home);
      if (!choice) return NO_TRIAL_AGENT;
      // The picked agent must be on this computer: say what's missing before Draft or Run, not after.
      const launch = launchFor(choice.agent, {});
      return 'missing' in launch ? launch.missing : null;
    } catch (e) { return errorText(e); }
  };

  /** Why Draft can't start here, in a sentence; null when it can. T3 Code drafts outside the sandbox. */
  const draftBlocked = (): string | null => {
    try {
      const choice = chooseAgent(home);
      if (choice.backend === 't3') return null;
      if (!sandboxAvailable()) return NO_SANDBOX.acp;
      const launch = launchFor(choice.agent, {});
      return 'missing' in launch ? launch.missing : null;
    } catch (e) { return errorText(e); }
  };

  const view = (skill: string): CheckView => {
    const f = settle(readCached(skill));
    let current: string | null = null;
    try { current = skillOf(skill).hash; } catch { /* gone */ }
    const runs = f.runs.map(runView);
    const latest = runs.at(-1) ?? null;
    const finished = runs.filter((r) => r.status === 'done');
    const last = finished.at(-1) ?? null;
    // Before → after: the finished run before the last one, on the same prompts and agent, alone or with your other
    // skills alike, both without errors.
    const earlier = last ? finished.slice(0, -1).findLast((r) => r.promptsDigest === last.promptsDigest) ?? null : null;
    // A run from before setups were recorded has an unknown setup: never comparable, a fresh baseline instead.
    const comparable = earlier !== null && last !== null && earlier.setup !== null && earlier.setup === last.setup && earlier.errors === 0 && last.errors === 0;
    const before = comparable ? earlier : null;
    const d = drafting.get(skill);
    let agent: string | null = null;
    try { agent = chooseTrialAgent(home)?.label ?? null; } catch { /* none */ }
    return {
      skill,
      prompts: f.prompts,
      draftedBy: f.draftedBy,
      drafting: d ? { status: d.done ? 'drafting' : 'failed', error: d.error } : null,
      agent,
      blocked: blocked(),
      draftBlocked: draftBlocked(),
      limits: { trials: f.prompts.length, ...CHECK_LIMITS },
      latest,
      last,
      before,
      edited: last !== null && current !== null && last.revision !== current,
      promptsChanged: last !== null && last.promptsDigest !== digestOf(f.prompts),
      agentChanged: earlier !== null && last !== null && (earlier.setup === null || earlier.setup !== last.setup),
      othersAvailable: othersOf(skill).length,
      compares: f.compares.toReversed().map((c): CheckCompareView => ({
        prompt: c.prompt, text: c.text, agent: c.agent, startedAt: c.startedAt,
        status: c.with.state === 'running' || c.without.state === 'running' ? 'running' : 'done',
        with: c.with, without: c.without, pick: c.pick, others: c.others ?? 0,
        edited: current !== null && c.revision !== current,
      })),
      history: finished.map((r) => ({ number: r.number, right: r.right, total: r.total, at: r.endedAt ?? r.startedAt })),
    };
  };

  // --- Drafting the prompts

  const draftBrief = (name: string, description: string, files: string[], others: string, avoid: string[]): string => [
    `[skiller:check-draft] Write ${PER_KIND * 2} test prompts for the skill "${name}".`,
    '',
    `Its files are under skill/. Other skills on this computer are listed in others.md. You work read-only.`,
    `${PER_KIND} prompts a person might type to their coding agent that SHOULD make it load "${name}", and ${PER_KIND} that should NOT:`,
    'near misses close in topic that are another skill\'s job, or no skill\'s. Write each as the person would, one or two sentences,',
    `in their words: never name the skill. Vary them: one plain, one indirect, one with context. Its description: ${description.slice(0, 600)}`,
    ...(avoid.length ? ['', 'These were tested already: write new ones, unlike them (the "avoid" list in the context).'] : []),
    '',
    'Answer with one block and nothing after it:',
    '```skiller-check',
    '{"should": ["...", "...", "..."], "shouldNot": ["...", "...", "..."]}',
    '```',
    '',
    '```skiller-context',
    JSON.stringify({ skill: name, description, files: files.map((f) => `skill/${f}`), others, ...(avoid.length ? { avoid } : {}) }),
    '```',
  ].join('\n');

  const OTHERS_MAX = 40;
  const othersMd = (name: string): string => ctx.scan().skills
    .filter((s) => s.name !== name && !s.builtIn).slice(0, OTHERS_MAX)
    .map((s) => `- ${s.name}: ${s.description.replace(/\s+/g, ' ').slice(0, 200)}`).join('\n');

  /** What a skill copy takes: no .git or node_modules, and no link that leads nowhere (it would stop the copy). */
  const copyable = (p: string): boolean => !/\/(\.git|node_modules)(\/|$)/.test(p) && existsSync(p);

  /** One read-only turn of the drafting agent in a scratch folder: its last reply, or a sentence why not. */
  const oneTurn = async (choice: AgentChoice, workdir: string, title: string, brief: string, signal: AbortSignal): Promise<string> => {
    if (choice.backend === 'acp' && !sandboxAvailable()) throw new Error(NO_SANDBOX.acp);
    const proxy = await egressProxy(choice.backend === 'acp' ? choice.agent.apiHosts : [], (e) => { if (!e.allowed) log(`Check draft: refused a connection to ${e.target}.`); });
    const port = Number(new URL(proxy.url).port);
    const env = sandboxEnv(join(workdir, 'home'), join(workdir, 'tmp'), { HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url, https_proxy: proxy.url, http_proxy: proxy.url });
    let backend: AgentBackend | undefined;
    try {
      backend = backendFor(choice, {
        env, log, ...(ctx.t3Bin ? { t3Bin: ctx.t3Bin } : {}),
        spawn: (launch, cwd) => spawnSandboxed(launch, { workdir, protect: [home], readable: programDirs(launch, [home]), ports: [port] }, cwd),
      });
      const id = await backend.start({ cwd: workdir, title, brief, access: 'read-only' });
      const deadline = Date.now() + 5 * 60_000;
      let state: SessionState;
      for (;;) {
        state = await backend.wait(id, 500);
        if (state.status !== 'running') break;
        if (signal.aborted) throw new Error('Stopped.');
        if (Date.now() > deadline) throw new Error('The agent took over 5 minutes. Draft again, or write your own.');
      }
      if (state.status === 'waiting') throw new Error('The agent asked a question instead. Draft again, or write your own.');
      const reply = state.entries.filter((e) => e.role === 'assistant').at(-1)?.text ?? state.answer ?? '';
      if (!reply && state.error) throw new Error(`The agent stopped: ${state.error}`);
      return reply;
    } finally {
      await backend?.close().catch(() => {});
      await proxy.close();
    }
  };

  /** Drafts six prompts; `fresh` adds six new ones beside those there, unlike them, so a re-check isn't only on the examples an edit was made from. */
  const draft = (skill: string, fresh = false): void => {
    const existing = drafting.get(skill);
    if (existing?.done) return;
    const { skill: s, dir: source } = skillOf(skill);
    const controller = new AbortController();
    const entry: { error: string | null; done: Promise<void> | null; cancel: () => void } = { error: null, done: null, cancel: () => controller.abort() };
    drafting.set(skill, entry);
    entry.done = (async () => {
      const workdir = trialFolder(`check-draft-${skill}`);
      try {
        const choice = chooseAgent(home);
        cpSync(source, join(workdir, 'skill'), { recursive: true, dereference: true, filter: copyable });
        for (const d of ['home', 'tmp']) mkdirSync(join(workdir, d), { recursive: true });
        writeFileSync(join(workdir, 'others.md'), `${othersMd(skill)}\n`);
        const files = existsSync(join(workdir, 'skill', 'SKILL.md')) ? ['SKILL.md'] : [];
        const had = fresh ? read(skill).prompts : [];
        const reply = await oneTurn(choice, workdir, `Check ${skill}`, draftBrief(skill, s.description, files, 'others.md', had.map((p) => p.text)), controller.signal);
        const drafted = parseCheckDraft(reply);
        const seen = new Set(had.map((p) => p.text.trim().toLowerCase()));
        // Fresh ids never collide with the prompts there, even after More prompts twice.
        const taken = new Set(had.map((p) => p.id));
        const added = drafted.filter((p) => !seen.has(p.text.trim().toLowerCase())).map((p) => {
          let id = `f${p.id}`;
          while (taken.has(id)) id = `f${id}`;
          taken.add(id);
          return { ...p, id };
        });
        if (fresh && added.length === 0) throw new Error('The agent repeated your prompts. Draft again, or write your own.');
        // A cancel, or prompts saved by hand meanwhile, wins over a draft that finishes late.
        if (controller.signal.aborted) throw new Error('Stopped.');
        const f = read(skill);
        write({ ...f, prompts: fresh ? [...had, ...added].slice(0, 12) : drafted, draftedBy: choice.label });
        drafting.delete(skill);
      } catch (error) {
        // A cancel is not a failure: no red "Stopped.", just the prompts as they were.
        if (controller.signal.aborted) drafting.delete(skill);
        else {
          entry.error = errorText(error);
          log(`Check draft for ${skill} failed: ${entry.error}`);
        }
      } finally {
        entry.done = null;
        try { rmSync(workdir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* temp */ }
      }
    })();
  };

  // --- Running it

  type Install = { name: string; dir: string };
  type Opened = { b: AgentBackend; id: string; close: () => Promise<void> };

  /** The agent in an empty scratch folder, sandboxed, with `installs` as its only skills, given `brief` as typed. */
  const openSession = async (input: { choice: Extract<AgentChoice, { backend: 'acp' }>; label: string; title: string; installs: Install[]; brief: string; onRefused: (target: string) => void }): Promise<Opened> => {
    const { choice } = input;
    const work = trialFolder(input.label);
    const project = join(work, 'project');
    const agentHome = join(work, 'home');
    const temp = join(work, 'tmp');
    let backend: AgentBackend | null = null;
    let closeProxy: (() => Promise<void>) | null = null;
    const close = async () => {
      await backend?.close().catch(() => {});
      await closeProxy?.();
      try { rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* temp */ }
    };
    try {
      for (const d of [project, agentHome, temp]) mkdirSync(d, { recursive: true });
      for (const s of input.installs) {
        for (const folder of ['.claude/skills', '.agents/skills', '.codex/skills']) cpSync(s.dir, join(agentHome, folder, s.name), { recursive: true, dereference: true, filter: copyable });
      }
      const proxy = await egressProxy(choice.agent.apiHosts, (e) => { if (!e.allowed) input.onRefused(e.target); });
      closeProxy = proxy.close;
      const port = Number(new URL(proxy.url).port);
      const env = sandboxEnv(agentHome, temp, { HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url, https_proxy: proxy.url, http_proxy: proxy.url, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', SKILLER_CHECK: '1' });
      const b = backendFor(choice, { env, log, spawn: (launch, cwd) => spawnSandboxed(launch, { workdir: work, protect: [home], readable: programDirs(launch, [home]), ports: [port] }, cwd) });
      backend = b;
      // The prompt exactly as a person would type it: nothing tells the agent it is being checked.
      const id = await b.start({ cwd: project, title: input.title, brief: input.brief, access: 'policy', tools: ['read', 'search', 'think'] });
      return { b, id, close };
    } catch (error) {
      await close();
      throw error;
    }
  };

  /** One prompt, one trial: the agent in an empty folder with this skill (and maybe your others). Ends when it loads the skill or answers. */
  const trial = async (input: { choice: Extract<AgentChoice, { backend: 'acp' }>; skill: string; installs: Install[]; result: ResultRecord; signal: AbortSignal; spent: () => number; progress: () => void }): Promise<void> => {
    const { choice, skill, result, signal, progress } = input;
    const started = Date.now();
    const event = (e: Omit<TrialEvent, 'at'>) => { result.events.push({ at: now().toISOString(), ...e }); progress(); };
    let opened: Opened | null = null;
    try {
      const others = input.installs.length - 1;
      event({ kind: 'setup', text: others > 0 ? `An empty folder, with ${skill} and your ${others} other skill${others === 1 ? '' : 's'} installed` : `An empty folder, with only ${skill} installed`, ok: null });
      opened = await openSession({ choice, label: `check-${skill}-${result.prompt}`, title: `Check ${skill}`, installs: input.installs, brief: result.text, onRefused: (t) => event({ kind: 'network', text: `Refused a connection to ${t}`, ok: false }) });
      const { b, id } = opened;
      let seen = 0;
      for (;;) {
        const state = await b.wait(id, 250);
        const fresh = state.entries.slice(seen);
        seen = state.entries.length;
        result.costUsd = state.cost ? state.cost.amount : result.costUsd;
        for (const e of fresh) {
          if (e.role === 'assistant' && e.text.trim()) event({ kind: 'agent', text: e.text.slice(0, 600), ok: null });
          else if (e.role === 'tool') event({ kind: loadsSkill(e, skill) ? 'skill' : 'tool', text: e.text, ok: e.failed ? false : null });
        }
        if (fresh.some((e) => loadsSkill(e, skill))) {
          result.state = 'fired';
          await b.interrupt(id).catch(() => {});
          break;
        }
        if (state.status !== 'running' && state.status !== 'waiting') {
          // Only an answer that ends well is a choice not to load it: a failed agent never scores as staying off.
          if (state.status === 'failed') { result.state = 'error'; result.reason = state.error ?? 'The agent stopped with an error.'; }
          else result.state = 'quiet';
          break;
        }
        if (state.status === 'waiting') { result.state = 'quiet'; result.reason = 'It asked a question without loading the skill.'; await b.interrupt(id).catch(() => {}); break; }
        if (signal.aborted) { result.state = 'cancelled'; result.reason = 'Cancelled.'; await b.interrupt(id).catch(() => {}); break; }
        if (Date.now() - started > CHECK_LIMITS.secondsEach * 1000) { result.state = 'error'; result.reason = `No answer within ${CHECK_LIMITS.secondsEach / 60} min.`; await b.interrupt(id).catch(() => {}); break; }
        if (input.spent() + (result.costUsd ?? 0) > CHECK_LIMITS.spendUsd) { result.state = 'error'; result.reason = `Stopped at the $${CHECK_LIMITS.spendUsd} limit.`; await b.interrupt(id).catch(() => {}); break; }
      }
      event({ kind: result.state === 'fired' ? 'skill' : 'check', text: result.state === 'fired' ? `Loaded ${skill}` : result.state === 'quiet' ? `Didn't load ${skill}` : result.reason ?? result.state, ok: rightOf(result) });
    } catch (error) {
      result.state = 'error';
      result.reason = errorText(error);
    } finally {
      result.seconds = Math.round((Date.now() - started) / 100) / 10;
      await opened?.close();
      progress();
    }
  };

  /** One prompt answered to the end: the agent's whole answer, and whether it loaded the skill on the way. */
  const answer = async (input: { choice: Extract<AgentChoice, { backend: 'acp' }>; skill: string; installs: Install[]; prompt: string; text: string; out: AnswerRecord; signal: AbortSignal; spent: () => number; progress: () => void }): Promise<void> => {
    const { choice, skill, out, signal, progress } = input;
    const started = Date.now();
    let opened: Opened | null = null;
    try {
      opened = await openSession({ choice, label: `answer-${skill}-${input.prompt}`, title: `Answer ${skill}`, installs: input.installs, brief: input.text, onRefused: () => {} });
      const { b, id } = opened;
      for (;;) {
        const state = await b.wait(id, 250);
        out.costUsd = state.cost ? state.cost.amount : out.costUsd;
        out.loaded ||= state.entries.some((e) => loadsSkill(e, skill));
        const said = state.entries.filter((e) => e.role === 'assistant' && e.text.trim()).map((e) => e.text.trim());
        out.text = (said.join('\n\n') || state.answer || '').slice(0, 8000);
        progress();
        if (state.status === 'failed') { out.state = 'error'; out.reason = state.error ?? 'The agent stopped with an error.'; break; }
        if (state.status !== 'running' && state.status !== 'waiting') { out.state = 'done'; break; }
        // A question back is its answer: nobody is there to reply.
        if (state.status === 'waiting') { out.state = 'done'; await b.interrupt(id).catch(() => {}); break; }
        if (signal.aborted) { out.state = 'cancelled'; out.reason = 'Cancelled.'; await b.interrupt(id).catch(() => {}); break; }
        if (Date.now() - started > CHECK_LIMITS.secondsEach * 1000) { out.state = 'error'; out.reason = `No answer within ${CHECK_LIMITS.secondsEach / 60} min.`; await b.interrupt(id).catch(() => {}); break; }
        if (input.spent() > CHECK_LIMITS.spendUsd) { out.state = 'error'; out.reason = `Stopped at the $${CHECK_LIMITS.spendUsd} limit.`; await b.interrupt(id).catch(() => {}); break; }
      }
    } catch (error) {
      out.state = 'error';
      out.reason = errorText(error);
    } finally {
      out.seconds = Math.round((Date.now() - started) / 100) / 10;
      await opened?.close();
      progress();
    }
  };

  const compare = (skill: string, promptId: string, withOthers: boolean): void => {
    const key = `${skill}\n${promptId}`;
    if (comparing.has(key)) throw new Error('Those answers are being compared.');
    if (running.has(skill)) throw new Error('Wait for the check, or cancel it.');
    const why = blocked();
    if (why) throw new Error(why);
    const choice = chooseTrialAgent(home);
    if (!choice) throw new Error(NO_TRIAL_AGENT);
    const { dir: source, hash } = skillOf(skill);
    const f = settle(read(skill));
    const p = f.prompts.find((x) => x.id === promptId);
    if (!p) throw new Error('That prompt is gone. Pick one from the list.');
    const blank = (): AnswerRecord => ({ state: 'running', text: '', loaded: false, seconds: null, costUsd: null, reason: null });
    // With your other skills, both sides get them: the only difference between the answers is this skill.
    const others = withOthers ? othersOf(skill) : [];
    const record: CompareRecord = { prompt: p.id, text: p.text, agent: choice.label, startedAt: now().toISOString(), revision: hash, others: others.length, with: blank(), without: blank(), pick: null };
    const save = () => {
      const latest = read(skill);
      latest.compares = [...latest.compares.filter((c) => c.prompt !== record.prompt), record].slice(-12);
      write(latest);
    };
    save();
    const controller = new AbortController();
    const spent = () => (record.with.costUsd ?? 0) + (record.without.costUsd ?? 0);
    const sides: [AnswerRecord, Install[]][] = [[record.with, [{ name: skill, dir: source }, ...others]], [record.without, others]];
    const done = Promise.all(sides.map(([out, installs]) => answer({ choice, skill, installs, prompt: p.id, text: p.text, out, signal: controller.signal, spent, progress: save })))
      .then(() => save())
      .catch((e: unknown) => log(`Compare of ${skill} failed: ${errorText(e)}`))
      .finally(() => comparing.delete(key));
    comparing.set(key, { controller, done });
  };

  const start = (skill: string, withOthers: boolean): void => {
    if (running.has(skill)) throw new Error(`A check of ${skill} is running.`);
    const why = blocked();
    if (why) throw new Error(why);
    const choice = chooseTrialAgent(home);
    if (!choice) throw new Error(NO_TRIAL_AGENT);
    const { dir: source, hash } = skillOf(skill);
    const others = withOthers ? othersOf(skill) : [];
    const installs: Install[] = [{ name: skill, dir: source }, ...others];
    const f = settle(read(skill));
    if (f.prompts.length === 0) throw new Error('Draft the prompts first, or write them.');
    const run: RunRecord = {
      id: `check-${now().getTime()}-${randomBytes(2).toString('hex')}`,
      number: (f.runs.at(-1)?.number ?? 0) + 1,
      startedAt: now().toISOString(), endedAt: null, status: 'running', revision: hash, promptsDigest: digestOf(f.prompts), agent: choice.label, others: others.length, setup: setupOf(choice, others),
      results: f.prompts.map((p) => ({ prompt: p.id, text: p.text, should: p.should, state: 'queued', seconds: null, costUsd: null, reason: null, events: [] })),
    };
    f.runs.push(run);
    // Keep the last 20 runs: enough for a history, small enough to read at once.
    if (f.runs.length > 20) f.runs = f.runs.slice(-20);
    write(f);
    const controller = new AbortController();
    let saving = false;
    const save = () => {
      if (saving) return;
      saving = true;
      queueMicrotask(() => { saving = false; const latest = read(skill); const i = latest.runs.findIndex((r) => r.id === run.id); if (i >= 0) { latest.runs[i] = run; write(latest); } });
    };
    const spent = () => run.results.reduce((n, r) => n + (r.costUsd ?? 0), 0);
    const done = (async () => {
      const queue = [...run.results];
      const worker = async () => {
        for (let r = queue.shift(); r; r = queue.shift()) {
          if (controller.signal.aborted) { r.state = 'cancelled'; r.reason = 'Cancelled before it started.'; continue; }
          if (spent() > CHECK_LIMITS.spendUsd) { r.state = 'cancelled'; r.reason = `Not run: the check reached its $${CHECK_LIMITS.spendUsd} limit.`; continue; }
          r.state = 'running';
          save();
          await trial({ choice, skill, installs, result: r, signal: controller.signal, spent: () => spent() - (r.costUsd ?? 0), progress: save });
        }
      };
      await Promise.all(Array.from({ length: CHECK_LIMITS.atOnce }, worker));
      run.status = controller.signal.aborted ? 'cancelled' : 'done';
      run.endedAt = now().toISOString();
      const latest = read(skill);
      const i = latest.runs.findIndex((r) => r.id === run.id);
      if (i >= 0) { latest.runs[i] = run; write(latest); }
    })().catch((e: unknown) => log(`Check of ${skill} failed: ${errorText(e)}`)).finally(() => running.delete(skill));
    running.set(skill, { controller, done });
  };

  /** One line per skill with a check file, for the Skills list. Light path: skips agent probing, othersOf, and compares. */
  const summaries = (): CheckSummary[] => {
    let skills: Skill[] = [];
    try { skills = ctx.scan().skills; } catch { /* no scan */ }
    let existing: Set<string>;
    try {
      existing = new Set(readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)));
    } catch {
      return [];
    }
    if (existing.size === 0) return [];
    const hashByName = new Map<string, string>();
    const names: string[] = [];
    const seen = new Set<string>();
    const yoursSeen = new Set<string>();
    for (const s of skills) {
      if (!seen.has(s.name)) { seen.add(s.name); names.push(s.name); }
      const copy = s.copies.find(isYourCopy) ?? s.copies[0];
      if (!copy) continue;
      // The skill a run uses (skillOf): the first that isn't built in, else the first.
      if (!hashByName.has(s.name) || (!s.builtIn && !yoursSeen.has(s.name))) hashByName.set(s.name, copy.hash);
      if (!s.builtIn) yoursSeen.add(s.name);
    }
    const out: CheckSummary[] = [];
    for (const name of names) {
      if (!FILE_RE.test(name) || !existing.has(name)) continue;
      const f = settle(readCached(name));
      const runs = f.runs.map(runView);
      const latest = runs.at(-1) ?? null;
      const finished = runs.filter((r) => r.status === 'done');
      const last = finished.at(-1) ?? null;
      const earlier = last ? finished.slice(0, -1).findLast((r) => r.promptsDigest === last.promptsDigest) ?? null : null;
      const comparable = earlier !== null && last !== null && earlier.setup !== null && earlier.setup === last.setup && earlier.errors === 0 && last.errors === 0;
      const before = comparable ? earlier : null;
      const current = hashByName.get(name) ?? null;
      out.push({
        skill: name,
        last: last ? { right: last.right, total: last.total, errors: last.errors, at: last.endedAt ?? last.startedAt, costUsd: last.costUsd } : null,
        before: before ? { right: before.right, total: before.total } : null,
        running: latest?.status === 'running',
        edited: last !== null && current !== null && last.revision !== current,
      });
    }
    return out;
  };

  /** The misses of the last finished run, for the agent asked to improve the skill. */
  const misses = (skill: string): { number: number; missed: string[]; extra: string[] } | null => {
    const v = view(skill);
    const last = v.last;
    if (!last) return null;
    // Only judgments of the skill as it is now: an answer from before an edit is no evidence about this version.
    const unhelpful = v.compares.flatMap((c) => (!c.edited && (c.pick === 'without' || c.pick === 'same') ? [{ prompt: c.text, with: c.with.text, without: c.without.text, pick: c.pick }] : []));
    return {
      number: last.number,
      missed: last.results.filter((r) => r.should && r.right === false).map((r) => r.text),
      extra: last.results.filter((r) => !r.should && r.right === false).map((r) => r.text),
      ...(unhelpful.length ? { unhelpful } : {}),
    };
  };

  return {
    check: async (skill: string): Promise<CheckView> => view(skill),
    draftCheck: async (skill: string, options?: { fresh?: boolean }): Promise<CheckView> => {
      if (options?.fresh && running.has(skill)) throw new Error('Wait for the check, or cancel it.');
      draft(skill, options?.fresh === true);
      return view(skill);
    },
    saveCheckPrompts: async ({ skill, prompts }: { skill: string; prompts: CheckPrompt[] }): Promise<CheckView> => {
      skillOf(skill);
      if (running.has(skill)) throw new Error('Wait for the check, or cancel it.');
      // A draft still running would overwrite what you saved: stop it first.
      const draftNow = drafting.get(skill);
      draftNow?.cancel();
      await draftNow?.done;
      const f = read(skill);
      write({ ...f, prompts: cleanPrompts(prompts) });
      drafting.delete(skill);
      return view(skill);
    },
    runCheck: async (skill: string, options?: { others?: boolean }): Promise<CheckView> => { start(skill, options?.others === true); return view(skill); },
    compareAnswers: async ({ skill, prompt, others }: { skill: string; prompt: string; others?: boolean }): Promise<CheckView> => { compare(skill, prompt, others === true); return view(skill); },
    pickAnswer: async ({ skill, prompt, pick }: { skill: string; prompt: string; pick: CheckPick }): Promise<CheckView> => {
      if (!PICKS.includes(pick)) throw new Error('Pick with, without or same.');
      const f = read(skill);
      const c = f.compares.find((x) => x.prompt === prompt);
      if (!c) throw new Error('Compare those answers first.');
      if (c.with.state === 'running' || c.without.state === 'running') throw new Error('Wait for both answers.');
      // A judgment needs two answers: an error or a cancel on either side is nothing to judge.
      if (c.with.state !== 'done' || c.without.state !== 'done') throw new Error('One side has no answer. Compare again.');
      // With the skill installed but never loaded, both answers are without it: nothing about the skill to judge.
      if (!c.with.loaded) throw new Error(`The agent didn't load ${skill}, so both answers are without it.`);
      c.pick = pick;
      write(f);
      return view(skill);
    },
    cancelCheck: async (skill: string): Promise<CheckView> => {
      running.get(skill)?.controller.abort();
      const draftNow = drafting.get(skill);
      draftNow?.cancel();
      const mine = [...comparing].filter(([k]) => k.startsWith(`${skill}\n`)).map(([, c]) => c);
      for (const c of mine) c.controller.abort();
      await running.get(skill)?.done;
      await draftNow?.done;
      await Promise.all(mine.map((c) => c.done));
      return view(skill);
    },
    checks: async (): Promise<CheckSummary[]> => summaries(),
    /** Not on SkillerApi: proposals read it to brief the agent. */
    misses,
    /** Waits for every check and draft going (tests, close). */
    settled: async (): Promise<void> => { await Promise.all([...running.values(), ...comparing.values()].map((r) => r.done)); await Promise.all([...drafting.values()].flatMap((d) => (d.done ? [d.done] : []))); },
    close: async (): Promise<void> => {
      for (const r of [...running.values(), ...comparing.values()]) r.controller.abort();
      for (const d of drafting.values()) d.cancel();
      await Promise.all([...running.values(), ...comparing.values()].map((r) => r.done));
      await Promise.all([...drafting.values()].flatMap((d) => (d.done ? [d.done] : [])));
    },
  };
}
