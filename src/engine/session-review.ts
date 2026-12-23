// What an agent finds reading your sessions: whether a session followed a skill it loaded (`checkFollowed`), and which
// prompts should have loaded a skill or repeat with no skill to cover them (`startSessionReview`). Every finding quotes
// the session word for word, and Skiller drops one whose quote is not there; what is left faces a second agent asked to
// prove it wrong. The briefs, the parsing and the gates are session-review.logic.ts and followed.logic.ts.
//
// The agent is the one you picked. It works read-only in an empty scratch folder, never in your repository, and gets
// nothing but the brief: text from the logs, common credentials taken out (redact.ts).
//
// `<home>/.skiller/session-review.json`: the last review and its findings, your verdicts, the misses added to a test,
// and the followed checks. The findings hold the prompts they are about, redacted; nothing else of a session is kept.
// The app and the command line may run side by side on it. A run belongs to the process that started it; another one
// stops it with a `session-review-stop-<run>` file there, which its owner looks for while it runs.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { hashFolder } from '../core/hash.ts';
import { bareSkill, projectSkillFolders, readTranscript, type SessionFacts, type SkillLoad, type TranscriptStep } from '../core/sessions.ts';
import type { ScanResult, Skill } from '../core/types.ts';
import { isBoolean, isNumber, isRecord, isString, isStringOrNull, readJsonOrNull } from '../lib/guards.ts';
import { findT3 } from './agent/agents.ts';
import { askAgent, askBlocked } from './agent/ask.ts';
import { chooseAgent, type AgentChoice } from './agent/select.ts';
import { trialFolder } from './evals/trial.ts';
import { fitSteps, FOLLOWED_LIMITS, followedBrief, loadStep, parseFollowed, printedSkill, readStep, readyForJudge, sameSkill } from './followed.logic.ts';
import type { Receipts } from './receipts.ts';
import { redact } from './redact.ts';
import { isYourCopy, isYours, loadingOf } from './records.ts';
import {
  cutAround, gateMisses, gateRepeats, parseReview, promptIndex, refuteBrief, REFUTE_AT_ONCE, reviewBatches, reviewBrief, sameRepeat, survivors, type Miss, type RawMiss, type RawRepeat, type Repeat, type ReviewSession, type Suspect, type WrongRepeat,
} from './session-review.logic.ts';
import { skillInLog } from './skill-in-log.ts';
import { skillerDir, writePrivateJson } from './store.ts';
import type { CheckPrompt, CheckView, FollowedStep, FollowedView, ReceiptDetail, ReceiptsView, SessionReviewView } from './types.ts';

export type SessionReviewContext = {
  home: string;
  scan: () => ScanResult;
  receipts: Receipts;
  check: (skill: string) => Promise<CheckView>;
  saveCheckPrompts: (input: { skill: string; prompts: CheckPrompt[] }) => Promise<CheckView>;
  now?: () => Date;
  log?: (line: string) => void;
  /** Tests: a stand-in for T3 Code's `t3` command. */
  t3Bin?: string;
};

export type SessionReviews = {
  /** The receipts, each with what its checks found. */
  receipts(options?: { days?: number }): Promise<ReceiptsView>;
  receipt(id: string): Promise<ReceiptDetail>;
  checkFollowed(input: { id: string; skill: string }): Promise<ReceiptDetail>;
  sessionReview(): Promise<SessionReviewView>;
  startSessionReview(options?: { days?: number }): Promise<SessionReviewView>;
  cancelSessionReview(input?: { id: string; skill: string }): Promise<SessionReviewView>;
  judgeFinding(input: { id: string; right: boolean }): Promise<SessionReviewView>;
  addMissToTest(findingId: string): Promise<CheckView>;
  close(): Promise<void>;
};

/** Minutes for one turn of the judge. */
const MINUTES = 10;
/** A run says it is going before each turn. Silent for longer than a turn can take, with the time T3 Code needs to answer, it was cut off, whoever has its pid now. */
const SILENT_MS = (MINUTES + 5) * 60_000;
/** How often a run looks for a stop from another process, and how long that process waits to see it stop. */
const STOP_POLL_MS = 300;
const STOP_WAIT_MS = 10_000;
/** What a cancel can't do. */
const T3_GOES_ON = 'Stopped here. T3 Code may still finish its turn: only T3 Code can stop it.';
/** Followed checks going at once, and kept. */
const FOLLOWED_AT_ONCE = 3;
const FOLLOWED_KEPT = 200;
/** A check's own limits (checks.ts): prompts in it, and characters of one. */
const CHECK_PROMPTS = 12;
const CHECK_PROMPT_CHARS = 600;
/** The brief of every session Skiller starts itself opens with this tag: never a prompt of yours. */
const SKILLER_TAG = /^\s*\[skiller:[\w-]+\]/;

// --- The file

type Status = 'running' | 'done' | 'failed' | 'cancelled';
type ReviewRecord = {
  status: Status; error: string | null; judge: string | null; startedAt: string; endedAt: string | null; costUsd: number | null; days: number;
  read: { prompts: number; sessions: number };
  /** The process it runs in, and when it last said so, to tell a review that goes on in another Skiller from one that was cut off. */
  pid: number; beat: string;
  /** Of the last review that finished: a cancelled or failed one leaves them. */
  misses: Miss[]; repeats: Repeat[];
};
type FollowedRecord = {
  session: string; skill: string;
  /** The skill's folder and its hash when it was judged: another hash now means the skill changed. Empty when it was gone already. */
  dir: string; hash: string;
  /** It was judged on the text in the log, and the skill was another one by then. */
  changed?: boolean;
  judgedOn?: 'today';
  status: Status; error: string | null; judge: string; at: string; costUsd: number | null; steps: FollowedStep[]; pid: number;
};
type Verdict = { right: boolean; at: string; repeat?: WrongRepeat };
type ReviewFile = { version: 1; review: ReviewRecord | null; verdicts: Record<string, Verdict>; inTest: string[]; followed: FollowedRecord[] };

const isStatus = (v: unknown): v is Status => v === 'running' || v === 'done' || v === 'failed' || v === 'cancelled';
const isNumberOrNull = (v: unknown): v is number | null => v === null || isNumber(v);
const isMiss = (v: unknown): v is Miss =>
  isRecord(v) && isString(v.id) && isString(v.session) && isStringOrNull(v.at) && isStringOrNull(v.project) && isString(v.skill) && isString(v.prompt) && isString(v.quote) && isString(v.why);
const isRepeat = (v: unknown): v is Repeat =>
  isRecord(v) && isString(v.id) && isString(v.title) && isString(v.why) && isRecord(v.suggested) && isString(v.suggested.name) && isString(v.suggested.description)
  && Array.isArray(v.sessions) && v.sessions.every((s) => isRecord(s) && isString(s.id) && isString(s.quote) && isStringOrNull(s.at));
const isStep = (v: unknown): v is FollowedStep =>
  isRecord(v) && isString(v.instruction) && (v.result === 'done' || v.result === 'skipped' || v.result === 'unclear') && isStringOrNull(v.evidence) && (v.why === undefined || isString(v.why));
const isFollowed = (v: unknown): v is FollowedRecord =>
  isRecord(v) && isString(v.session) && isString(v.skill) && isString(v.dir) && isString(v.hash) && isStatus(v.status) && isStringOrNull(v.error) && isString(v.judge) && isString(v.at) && isNumberOrNull(v.costUsd)
  && Array.isArray(v.steps) && v.steps.every(isStep) && isNumber(v.pid) && (v.changed === undefined || isBoolean(v.changed)) && (v.judgedOn === undefined || v.judgedOn === 'today');
const isWrongRepeat = (v: unknown): v is WrongRepeat => isRecord(v) && isString(v.name) && isString(v.title) && Array.isArray(v.sessions) && v.sessions.every(isString);
const isVerdict = (v: unknown): v is Verdict => isRecord(v) && isBoolean(v.right) && isString(v.at) && (v.repeat === undefined || isWrongRepeat(v.repeat));

const reviewFrom = (v: unknown): ReviewRecord | null => {
  if (!isRecord(v) || !isStatus(v.status) || !isString(v.startedAt)) return null;
  const read = isRecord(v.read) ? v.read : {};
  return {
    status: v.status, startedAt: v.startedAt, error: isString(v.error) ? v.error : null, judge: isString(v.judge) ? v.judge : null, endedAt: isString(v.endedAt) ? v.endedAt : null,
    costUsd: isNumber(v.costUsd) ? v.costUsd : null, days: isNumber(v.days) ? v.days : 30, read: { prompts: isNumber(read.prompts) ? read.prompts : 0, sessions: isNumber(read.sessions) ? read.sessions : 0 },
    pid: isNumber(v.pid) ? v.pid : 0, beat: isString(v.beat) ? v.beat : v.startedAt, misses: Array.isArray(v.misses) ? v.misses.filter(isMiss) : [], repeats: Array.isArray(v.repeats) ? v.repeats.filter(isRepeat) : [],
  };
};

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** Without a float's tail of digits. */
const dollars = (usd: number): number => Math.round(usd * 10_000) / 10_000;

// --- A session's skills

const SAFE_NAME = /^[A-Za-z0-9][\w.-]*$/;

/** The folder of a skill that lives in the project the session ran in, the nearest one first. */
const projectSkill = (cwd: string | null, name: string, home: string): string | null =>
  (cwd && SAFE_NAME.test(name) ? projectSkillFolders(cwd, home).map((d) => join(d, name)).find((d) => existsSync(join(d, 'SKILL.md'))) : undefined) ?? null;

/** Codex reads the shared folder too. A catalog is on disk and never loaded. */
const loadsHere = (skill: Skill, agent: SessionFacts['agent']): boolean =>
  skill.copies.some((c) => c.installs.some((i) => i.kind !== 'catalog' && (i.agent === agent || (i.agent === 'shared' && agent === 'codex'))));

type Going = { controller: AbortController; done: Promise<void> };
/** A run's name in this process and in its stop file. */
const REVIEW = 'review';
const keyOf = (session: string, skill: string): string => `${session}\n${skill}`;

export function createSessionReviews(ctx: SessionReviewContext): SessionReviews {
  const { home, receipts } = ctx;
  const now = ctx.now ?? (() => new Date());
  const log = ctx.log ?? (() => {});
  const path = join(skillerDir(home), 'session-review.json');
  let reviewing: Going | null = null;
  /** Followed checks going, by `<session>\n<skill>`. */
  const following = new Map<string, Going>();

  const readFile = (): ReviewFile => {
    const raw = readJsonOrNull(path, isRecord);
    if (raw?.version !== 1) return { version: 1, review: null, verdicts: {}, inTest: [], followed: [] };
    const file: ReviewFile = {
      version: 1,
      review: reviewFrom(raw.review),
      verdicts: isRecord(raw.verdicts) ? Object.fromEntries(Object.entries(raw.verdicts).filter((e): e is [string, Verdict] => isVerdict(e[1]))) : {},
      inTest: Array.isArray(raw.inTest) ? raw.inTest.filter(isString) : [],
      followed: Array.isArray(raw.followed) ? raw.followed.filter(isFollowed) : [],
    };
    // Running, but not here, and its Skiller is gone (or is this one, started again), or silent for too long: after a
    // restart of the computer another program may have its pid.
    const cutOff = (r: { status: Status; pid: number }, beat: string, here: boolean): boolean =>
      r.status === 'running' && !here && (r.pid === process.pid || !alive(r.pid) || !(now().getTime() - Date.parse(beat) < SILENT_MS));
    if (file.review && cutOff(file.review, file.review.beat, reviewing !== null)) file.review = { ...file.review, status: 'cancelled' };
    file.followed = file.followed.map((f) => (cutOff(f, f.at, following.has(keyOf(f.session, f.skill))) ? { ...f, status: 'cancelled' } : f));
    return file;
  };
  /** Reads the file again and writes it changed, with no wait between, so a verdict given while a review runs is kept. */
  const change = (edit: (f: ReviewFile) => void): void => {
    const f = readFile();
    edit(f);
    writePrivateJson(path, f);
  };

  // --- Stopping

  const stopFile = (key: string): string => join(skillerDir(home), `session-review-stop-${createHash('sha256').update(key).digest('hex').slice(0, 12)}`);
  const clearStop = (key: string): void => { try { rmSync(stopFile(key), { force: true }); } catch { /* the next run clears it */ } };
  /** Runs `work`, stopping it when another Skiller asks. Whatever asked before it began meant an earlier run. */
  const stoppable = async (key: string, controller: AbortController, work: () => Promise<void>): Promise<void> => {
    clearStop(key);
    const look = setInterval(() => { if (existsSync(stopFile(key))) controller.abort(); }, STOP_POLL_MS);
    try { await work(); } finally { clearInterval(look); clearStop(key); }
  };
  /** Stops a run, here or in the Skiller that runs it, and returns when it has stopped, or that one gave no sign. */
  const stop = async (key: string, here: Going | null, running: () => boolean): Promise<void> => {
    if (here) { here.controller.abort(); await here.done; return; }
    if (!running()) return;
    writeFileSync(stopFile(key), '');
    for (const until = Date.now() + STOP_WAIT_MS; running() && Date.now() < until;) await new Promise((r) => { setTimeout(r, STOP_POLL_MS); });
    // It ended by itself meanwhile, or its Skiller is gone: nothing is left to stop.
    if (!running()) clearStop(key);
  };

  const yoursFirst = (): Map<string, Skill> => {
    const out = new Map<string, Skill>();
    for (const s of ctx.scan().skills) {
      const had = out.get(s.name);
      if (!had || (!isYours(had) && isYours(s))) out.set(s.name, s);
    }
    return out;
  };

  /** Why the agent can't be asked here, in a sentence; null when it can. */
  const blocked = (): string | null => {
    const why = askBlocked(home);
    if (why || ctx.t3Bin) return why;
    return chooseAgent(home).backend === 't3' && !findT3() ? 'No `t3` command. Install T3 Code, or pick another agent in Settings.' : null;
  };

  /** One read-only turn of a new session in an empty folder. */
  const ask = async (choice: AgentChoice, title: string, brief: string, signal: AbortSignal, next: string, spend: (usd: number) => void): Promise<string> => {
    const workdir = trialFolder('review');
    try {
      const cwd = join(workdir, 'empty');
      for (const d of ['home', 'tmp', 'empty']) mkdirSync(join(workdir, d), { recursive: true });
      const reply = await askAgent({ home, choice, workdir, cwd, title, brief, signal, minutes: MINUTES, next, onCost: spend, log, ...(ctx.t3Bin ? { t3Bin: ctx.t3Bin } : {}) });
      if (signal.aborted) throw new Error('Stopped.');
      return reply;
    } finally {
      try { rmSync(workdir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* temp */ }
    }
  };

  // --- Followed?

  /** The folder of the skill the session loaded: only the project's or the plugin's when the log says so, else the copy its agent loads from your folders. */
  const skillFolder = ({ agent, cwd }: SessionFacts, { skill: name, from, plugin: of }: SkillLoad): string | null => {
    const project = projectSkill(cwd, name, home);
    if (from === 'project') return project;
    const skills = ctx.scan().skills.filter((s) => s.name === name).toSorted((a, b) => Number(isYours(b)) - Number(isYours(a)));
    const copies = skills.flatMap((s) => s.copies);
    // Two plugins may each have a skill of that name: only the one the log names will do.
    const loaded = (plugin: boolean) => copies.find((c) => c.installs.some((i) => i.agent === agent && i.kind !== 'catalog' && (!plugin || (i.kind === 'plugin' && (!of || i.path.split('/').includes(of))))))?.realPath;
    if (from === 'plugin') return loaded(true) ?? null;
    return loaded(false) ?? skills.find((s) => loadsHere(s, agent))?.copies.find(isYourCopy)?.realPath ?? project ?? copies[0]?.realPath ?? null;
  };
  const hashOf = (dir: string | null): string | null => { try { return dir ? hashFolder(dir).hash : null; } catch { return null; } };

  /** What is known of one skill in one session: the latest check, and the answer that still stands when that one gave none. */
  const latest = (file: ReviewFile, session: string): { skill: string; check: FollowedRecord; answer: FollowedRecord | undefined }[] => {
    const mine = file.followed.filter((f) => f.session === session);
    return [...new Map(mine.map((f) => [f.skill, f])).values()].map((check) => ({ skill: check.skill, check, answer: mine.findLast((f) => f.skill === check.skill && f.status === 'done') }));
  };

  const receiptList = async (options?: { days?: number }): Promise<ReceiptsView> => {
    const view = await receipts.receipts(options);
    const file = readFile();
    return {
      ...view,
      sessions: view.sessions.map((s) => {
        const checked = latest(file, s.id).filter(({ check, answer }) => answer !== undefined || check.status === 'running')
          .map(({ skill, check, answer }) => ({ skill, skipped: answer ? answer.steps.filter((x) => x.result === 'skipped').length : null, going: check.status === 'running' }));
        return checked.length ? { ...s, checked } : s;
      }),
    };
  };

  const receipt = async (id: string): Promise<ReceiptDetail> => {
    const detail = await receipts.detail(id);
    return {
      ...detail,
      followed: latest(readFile(), id).map(({ skill, check, answer }): FollowedView => {
        const judged = answer ?? check;
        const current = hashOf(judged.dir || null);
        return {
          skill, status: check.status, error: check.error, judge: check.judge, at: check.at, costUsd: check.costUsd, steps: answer?.steps ?? [],
          skillChanged: judged.changed === true || (current !== null && current !== judged.hash), ...(judged.judgedOn ? { judgedOn: judged.judgedOn } : {}),
        };
      }),
      followBlocked: blocked(),
    };
  };

  type Answer = Pick<FollowedRecord, 'steps' | 'changed' | 'judgedOn'>;
  const follow = async (facts: SessionFacts, load: SkillLoad, dir: string | null, choice: AgentChoice, signal: AbortSignal, spend: (usd: number) => void): Promise<Answer> => {
    const { skill, at } = load;
    const file = dir ? join(dir, 'SKILL.md') : null;
    const today = file ? readFileSync(file, 'utf8') : null;
    const read = await readTranscript(facts.path, facts.agent, { maxChars: FOLLOWED_LIMITS.readChars });
    if (read.length === 0) throw new Error('That session\'s log has no steps to read.');
    // The text this very load gave the agent: sent with a command or the Skill tool, or printed by the read that was it.
    const near = loadStep(read, skill, at);
    const its = load.via === 'file' ? readStep(read, load, near, { cwd: facts.cwd, home }) : null;
    const at0 = its ?? near;
    const step = its === null ? undefined : read[its];
    const loaded = load.via === 'file' ? (step ? printedSkill(step, skill, today) : null) : await skillInLog(facts.path, facts.agent, load);
    const text = loaded ?? today;
    if (text === null) throw new Error(`${skill} is no longer here, so there is nothing to check the session against.`);
    const changed = loaded !== null && today !== null && !sameSkill(loaded, today);
    const mayBeNewer = loaded === null && file !== null && !(at !== null && statSync(file).mtimeMs <= Date.parse(at));

    const steps: TranscriptStep[] = [];
    // A few at a time: this runs in the app's main process, and a long session is megabytes to look through.
    for (let i = 0; i < read.length; i += 100) {
      steps.push(...readyForJudge(read.slice(i, i + 100), skill, [text, ...(today ? [today] : [])]));
      await new Promise((r) => { setImmediate(r); });
    }
    const loadedAt = steps[at0]?.index ?? 0;
    const { kept, cuts } = fitSteps(steps, at0);
    const reply = await ask(choice, `Followed ${skill}?`, followedBrief({ skill, skillMd: redact(text), mayBeNewer, steps: kept, cuts, loadedAt }), signal, 'Check again.', spend);
    const found = parseFollowed(reply, kept, { loadedAt, cuts });
    return { steps: found, ...(changed ? { changed } : {}), ...(mayBeNewer ? { judgedOn: 'today' } : {}) };
  };

  const checkFollowed = async ({ id, skill: asked }: { id: string; skill: string }): Promise<ReceiptDetail> => {
    if (!isString(id) || !isString(asked)) throw new Error('Pick a session and a skill it loaded.');
    const skill = bareSkill(asked);
    const key = keyOf(id, skill);
    const facts = await receipts.find(id);
    if (!facts) throw new Error('No session with that id. Its log may be gone.');
    const load = facts.loads.find((l) => bareSkill(l.skill) === skill);
    if (!load) throw new Error(`That session never loaded ${skill}.`);
    const why = blocked();
    if (why) throw new Error(why);
    const mine = (x: FollowedRecord): boolean => x.session === id && x.skill === skill;
    if (following.has(key) || readFile().followed.findLast(mine)?.status === 'running') return receipt(id);
    if (following.size >= FOLLOWED_AT_ONCE) throw new Error(`${FOLLOWED_AT_ONCE} sessions are being checked. Wait for one to end.`);
    const dir = skillFolder(facts, { ...load, skill });
    const hash = dir && existsSync(join(dir, 'SKILL.md')) ? hashOf(dir) : null;
    const choice = chooseAgent(home);
    const record: FollowedRecord = { session: id, skill, dir: hash && dir ? dir : '', hash: hash ?? '', status: 'running', error: null, judge: choice.label, at: now().toISOString(), costUsd: null, steps: [], pid: process.pid };
    // The latest check, newest last, and before it the answer it has not replaced. A cancel with an answer there leaves only that.
    const save = (): void => change((f) => {
      const before = record.status === 'done' ? undefined : f.followed.findLast((x) => mine(x) && x.status === 'done');
      const now_ = record.status === 'cancelled' && !record.error && before ? [] : [record];
      f.followed = [...f.followed.filter((x) => !mine(x)), ...(before ? [before] : []), ...now_].slice(-FOLLOWED_KEPT);
    });
    const controller = new AbortController();
    const run = async (): Promise<void> => {
      try {
        Object.assign(record, await follow(facts, { ...load, skill }, record.dir || null, choice, controller.signal, (usd) => { record.costUsd = dollars(usd); }), { status: 'done' });
      } catch (error) {
        // A cancel is not a failure: nothing red.
        record.status = controller.signal.aborted ? 'cancelled' : 'failed';
        record.error = !controller.signal.aborted ? errorText(error) : choice.backend === 't3' ? T3_GOES_ON : null;
        if (record.status === 'failed') log(`Followed check of ${skill} failed: ${record.error ?? ''}`);
      }
      save();
    };
    const going: Going = { controller, done: Promise.resolve() };
    following.set(key, going);
    try { save(); } catch (error) { following.delete(key); throw error; }
    going.done = stoppable(key, controller, run).catch((e: unknown) => log(`Followed check of ${skill} was not saved: ${errorText(e)}`)).finally(() => following.delete(key));
    return receipt(id);
  };

  // --- The review

  const view = (): SessionReviewView => {
    const f = readFile();
    const r = f.review;
    const verdicts = Object.values(f.verdicts);
    const judged = (id: string): boolean | null => f.verdicts[id]?.right ?? null;
    return {
      status: r?.status ?? 'none', error: r?.error ?? null, judge: r?.judge ?? null, startedAt: r?.startedAt ?? null, endedAt: r?.endedAt ?? null, costUsd: r?.costUsd ?? null, days: r?.days ?? 30,
      read: r?.read ?? { prompts: 0, sessions: 0 },
      misses: (r?.misses ?? []).filter((m) => judged(m.id) !== false).map((m) => ({ ...m, kind: 'miss', right: judged(m.id), inTest: f.inTest.includes(m.id) })),
      repeats: (r?.repeats ?? []).filter((x) => judged(x.id) !== false).map((x) => ({ ...x, kind: 'repeat', right: judged(x.id) })),
      verdicts: { right: verdicts.filter((v) => v.right).length, wrong: verdicts.filter((v) => !v.right).length },
      blocked: blocked(),
    };
  };

  /** Your sessions as the review reads them: each with the skills it could have loaded by itself and didn't have to be told. */
  const reviewSessions = (facts: SessionFacts[], skills: ReadonlyMap<string, Skill>): ReviewSession[] => {
    let n = 0;
    // Claude Code keeps a subagent's log in a folder named after the session it worked for. What it loaded for that
    // session was not missed by it.
    const helped = new Map<string, string[]>();
    for (const f of facts) {
      const parent = /^(.*)\/subagents\/[^/]+$/.exec(f.path)?.[1];
      if (parent) helped.set(`${parent}.jsonl`, [...helped.get(`${parent}.jsonl`) ?? [], ...f.loads.map((l) => l.skill)]);
    }
    return facts.flatMap((f): ReviewSession[] => {
      if (f.startedBy !== 'you' || f.prompts.some((p) => SKILLER_TAG.test(p.text))) return [];
      const prompts = f.prompts.filter((p) => p.text.trim()).map((p) => ({ n: ++n, text: redact(p.text.trim()), at: p.at }));
      if (prompts.length === 0) return [];
      const shown = f.offered ?? [...skills.values()].filter((s) => loadsHere(s, f.agent)).map((s) => ({ name: s.name, description: s.description }));
      const could = new Map<string, { name: string; description: string }>();
      for (const o of shown) {
        const name = bareSkill(o.name);
        const skill = skills.get(name);
        // One that loads only when named is no miss; one with no file here (an agent's built-in command) nobody could fix.
        if (skill ? loadingOf(skill, f.agent) === 'asked' : projectSkill(f.cwd, name, home) === null) continue;
        if (!could.has(name)) could.set(name, { name, description: redact(o.description || skill?.description || '') });
      }
      const loaded = [...new Set([...f.loads.map((l) => l.skill), ...helped.get(f.path) ?? []].map(bareSkill))];
      return [{ id: f.id, at: f.startedAt, project: f.cwd ? basename(f.cwd) : null, could: [...could.values()], loaded, prompts }];
    });
  };

  const review = async (days: number, choice: AgentChoice, signal: AbortSignal, spend: (usd: number) => void, going: (read?: ReviewRecord['read']) => void): Promise<{ misses: Miss[]; repeats: Repeat[] }> => {
    const facts = (await receipts.facts({ days })).toSorted((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));
    const skills = yoursFirst();
    const sessions = reviewSessions(facts, skills);
    const batches = reviewBatches(sessions);
    const asked = [...skills.values()].filter((s) => loadingOf(s) === 'asked').map((s) => s.name);
    const read = { prompts: 0, sessions: 0 };
    const misses: RawMiss[] = [];
    const repeats: RawRepeat[] = [];
    let malformed: unknown = null;
    for (const batch of batches) {
      going();
      const seen = new Set(batch.flatMap((s) => s.prompts.map((p) => p.n)));
      const reply = await ask(choice, 'Session review', reviewBrief({ sessions: batch, asked, of: batches.length, earlier: repeats }), signal, 'Review again.', spend);
      try {
        const found = parseReview(reply);
        // A number from another part is a guess: this agent never saw it.
        misses.push(...found.misses.filter((m) => seen.has(m.prompt)));
        repeats.push(...found.repeats.map((r) => ({ ...r, prompts: r.prompts.filter((n) => seen.has(n)) })));
      } catch (error) {
        // One unreadable answer of several doesn't cost the others; its prompts don't count as read.
        malformed = error;
        log(`Session review: a part was left out: ${errorText(error)}`);
        continue;
      }
      read.prompts += seen.size;
      read.sessions += batch.length;
      going({ ...read });
    }
    if (malformed && read.sessions === 0) throw malformed instanceof Error ? malformed : new Error(errorText(malformed));

    const index = promptIndex(batches.flat());
    const { verdicts } = readFile();
    const wrong = Object.entries(verdicts).filter(([, v]) => !v.right);
    const wrongIds = new Set(wrong.map(([id]) => id));
    const wrongRepeats = wrong.flatMap(([, v]) => (v.repeat ? [v.repeat] : []));
    const existing = [...skills.keys(), ...sessions.flatMap((s) => s.could.map((c) => c.name)), ...facts.flatMap((f) => (f.offered ?? []).map((o) => bareSkill(o.name)))];
    const suspects: Suspect[] = [
      ...gateMisses(misses, index).filter((m) => !wrongIds.has(m.id)).map((miss): Suspect => ({
        kind: 'miss', miss, description: sessions.find((s) => s.id === miss.session)?.could.find((c) => c.name === miss.skill)?.description ?? '',
      })),
      ...gateRepeats(repeats, index, existing).filter(({ repeat }) => !wrongIds.has(repeat.id) && !wrongRepeats.some((w) => sameRepeat(repeat, w))).map((r): Suspect => ({ kind: 'repeat', ...r })),
    ];
    const catalogue = [...new Map([...sessions.flatMap((s) => s.could), ...[...skills.values()].map((s) => ({ name: s.name, description: redact(s.description) }))].map((s) => [s.name, s])).values()];
    const held: Suspect[] = [];
    for (let i = 0; i < suspects.length; i += REFUTE_AT_ONCE) {
      going();
      const some = suspects.slice(i, i + REFUTE_AT_ONCE);
      held.push(...survivors(await ask(choice, 'Session review: second look', refuteBrief(some, catalogue), signal, 'Review again.', spend), some));
    }
    return {
      misses: held.flatMap((s) => (s.kind === 'miss' ? [s.miss] : [])).toSorted((a, b) => (b.at ?? '').localeCompare(a.at ?? '')),
      repeats: held.flatMap((s) => (s.kind === 'repeat' ? [s.repeat] : [])).toSorted((a, b) => b.sessions.length - a.sessions.length),
    };
  };

  const startSessionReview = async ({ days = 30 }: { days?: number } = {}): Promise<SessionReviewView> => {
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('A review reads 1 to 365 days.');
    const last = readFile().review;
    if (reviewing || last?.status === 'running') throw new Error('A review is going. Wait for it, or cancel it.');
    const why = blocked();
    if (why) throw new Error(why);
    const choice = chooseAgent(home);
    const record: ReviewRecord = {
      status: 'running', error: null, judge: choice.label, startedAt: now().toISOString(), endedAt: null, costUsd: null, days, read: { prompts: 0, sessions: 0 }, pid: process.pid, beat: now().toISOString(),
      misses: last?.misses ?? [], repeats: last?.repeats ?? [],
    };
    const save = (): void => change((f) => { f.review = record; });
    const controller = new AbortController();
    const run = async (): Promise<void> => {
      try {
        const found = await review(days, choice, controller.signal, (usd) => { record.costUsd = dollars((record.costUsd ?? 0) + usd); }, (read) => { if (read) record.read = read; record.beat = now().toISOString(); save(); });
        if (controller.signal.aborted) throw new Error('Stopped.');
        Object.assign(record, found, { status: 'done' });
      } catch (error) {
        record.status = controller.signal.aborted ? 'cancelled' : 'failed';
        record.error = !controller.signal.aborted ? errorText(error) : choice.backend === 't3' ? T3_GOES_ON : null;
        if (record.status === 'failed') log(`Session review failed: ${record.error ?? ''}`);
      }
      record.endedAt = now().toISOString();
      save();
    };
    const going: Going = { controller, done: Promise.resolve() };
    reviewing = going;
    try { save(); } catch (error) { reviewing = null; throw error; }
    going.done = stoppable(REVIEW, controller, run).catch((e: unknown) => log(`Session review was not saved: ${errorText(e)}`)).finally(() => { reviewing = null; });
    return view();
  };

  const cancelSessionReview = async (input?: { id: string; skill: string }): Promise<SessionReviewView> => {
    if (input === undefined) await stop(REVIEW, reviewing, () => readFile().review?.status === 'running');
    else {
      if (!isRecord(input) || !isString(input.id) || !isString(input.skill)) throw new Error('Pick a session and a skill it loaded.');
      const skill = bareSkill(input.skill);
      const key = keyOf(input.id, skill);
      await stop(key, following.get(key) ?? null, () => readFile().followed.some((f) => f.session === input.id && f.skill === skill && f.status === 'running'));
    }
    return view();
  };

  /** Stops what runs here, and returns when it has stopped. */
  const close = async (): Promise<void> => {
    const all = [...(reviewing ? [reviewing] : []), ...following.values()];
    for (const g of all) g.controller.abort();
    await Promise.all(all.map((g) => g.done));
  };

  const judgeFinding = async ({ id, right }: { id: string; right: boolean }): Promise<SessionReviewView> => {
    if (!isBoolean(right)) throw new Error('Say whether the finding is right.');
    change((f) => {
      const repeat = f.review?.repeats.find((r) => r.id === id);
      if (!repeat && !f.review?.misses.some((m) => m.id === id)) throw new Error('That finding is gone. Review again.');
      f.verdicts[id] = { right, at: now().toISOString(), ...(repeat ? { repeat: { name: repeat.suggested.name, title: repeat.title, sessions: repeat.sessions.map((s) => s.id) } } : {}) };
    });
    return view();
  };

  const addMissToTest = async (id: string): Promise<CheckView> => {
    const f = readFile();
    const miss = f.review?.misses.find((m) => m.id === id);
    if (!miss) throw new Error('That finding is gone. Review again.');
    if (f.verdicts[id]?.right === false) throw new Error('You marked that finding wrong, so it isn\'t a test.');
    const skill = yoursFirst().get(miss.skill);
    if (!skill) throw new Error(`${miss.skill} isn't in your skill folders, so it has no test here.`);
    if (loadingOf(skill) === 'asked') throw new Error(`${miss.skill} only loads when you name it, so no prompt should load it by itself.`);
    const text = cutAround(miss.prompt, miss.quote, CHECK_PROMPT_CHARS);
    const current = await ctx.check(miss.skill);
    const mark = (): void => change((x) => { if (!x.inTest.includes(id)) x.inTest.push(id); });
    if (current.prompts.some((p) => p.id === id || p.text.trim() === text)) { mark(); return current; }
    // Saving would stop the draft and lose it.
    if (current.drafting?.status === 'drafting') throw new Error('Your agent is drafting this test. Add the prompt when it\'s done.');
    const prompts = [...current.prompts];
    if (prompts.length >= CHECK_PROMPTS) {
      // Drafted prompts carry the ids checks.ts gives them (s1, fs1, …). One you wrote is never thrown away.
      const oldest = prompts.findIndex((p) => p.should && /^f*s\d+$/.test(p.id));
      if (oldest < 0) throw new Error(`${miss.skill}'s test is full with ${CHECK_PROMPTS} prompts. Remove one, then add this.`);
      prompts.splice(oldest, 1);
    }
    const saved = await ctx.saveCheckPrompts({ skill: miss.skill, prompts: [...prompts, { id, text, should: true }] });
    mark();
    return saved;
  };

  return {
    receipts: receiptList,
    receipt,
    checkFollowed,
    sessionReview: async () => view(),
    startSessionReview,
    cancelSessionReview,
    judgeFinding,
    addMissToTest,
    close,
  };
}
