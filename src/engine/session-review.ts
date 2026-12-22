// What an agent finds reading your sessions: whether a session followed a skill it loaded (`checkFollowed`), and which
// prompts should have loaded a skill or repeat with no skill to cover them (`startSessionReview`). Every finding quotes
// the session word for word, and Skiller drops one whose quote is not there; what is left faces a second agent asked to
// prove it wrong. The briefs, the parsing and the gates are session-review.logic.ts.
//
// The agent is the one you picked. It works read-only in an empty scratch folder, never in your repository, and gets
// nothing but the brief: text from the logs, credentials taken out.
//
// `<home>/.skiller/session-review.json`: the last review and its findings, your verdicts, the misses added to a test,
// and the followed checks. The findings hold the prompts they are about, redacted; nothing else of a session is kept.
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { hashFolder } from '../core/hash.ts';
import { bareSkill, projectSkillFolders, readTranscript, type SessionFacts, type SkillLoad } from '../core/sessions.ts';
import type { ScanResult, Skill } from '../core/types.ts';
import { isBoolean, isNumber, isRecord, isString, isStringOrNull, readJsonOrNull } from '../lib/guards.ts';
import { findT3 } from './agent/agents.ts';
import { askAgent, askBlocked } from './agent/ask.ts';
import { chooseAgent, type AgentChoice } from './agent/select.ts';
import { trialFolder } from './evals/trial.ts';
import type { Receipts } from './receipts.ts';
import { isYourCopy, isYours, loadingOf } from './records.ts';
import {
  cutAround, FOLLOWED_LIMITS, followedBrief, gateMisses, gateRepeats, loadStep, parseFollowed, parseReview, promptIndex, readyForJudge, redact, refuteBrief, REFUTE_AT_ONCE,
  reviewBatches, reviewBrief, sameRepeat, selectSteps, survivors, type Miss, type RawMiss, type RawRepeat, type Repeat, type ReviewSession, type Suspect, type WrongRepeat,
} from './session-review.logic.ts';
import { skillerDir, writeJsonAtomic } from './store.ts';
import type { CheckPrompt, CheckView, FollowedStep, FollowedView, ReceiptDetail, SessionReviewView } from './types.ts';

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
  receipt(id: string): Promise<ReceiptDetail>;
  checkFollowed(input: { id: string; skill: string }): Promise<ReceiptDetail>;
  sessionReview(): Promise<SessionReviewView>;
  startSessionReview(options?: { days?: number }): Promise<SessionReviewView>;
  cancelSessionReview(): Promise<SessionReviewView>;
  judgeFinding(input: { id: string; right: boolean }): Promise<SessionReviewView>;
  addMissToTest(findingId: string): Promise<CheckView>;
  close(): Promise<void>;
};

/** Minutes for one turn of the judge. */
const MINUTES = 10;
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
  /** The process it runs in, to tell a review that goes on in another Skiller from one that was cut off. */
  pid: number;
  /** Of the last review that finished: a cancelled or failed one leaves them. */
  misses: Miss[]; repeats: Repeat[];
};
type FollowedRecord = {
  session: string; skill: string;
  /** The skill's folder and its hash when it was judged: another hash now means the skill changed. */
  dir: string; hash: string;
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
  && Array.isArray(v.steps) && v.steps.every(isStep) && isNumber(v.pid);
const isWrongRepeat = (v: unknown): v is WrongRepeat => isRecord(v) && isString(v.name) && isString(v.title) && Array.isArray(v.sessions) && v.sessions.every(isString);
const isVerdict = (v: unknown): v is Verdict => isRecord(v) && isBoolean(v.right) && isString(v.at) && (v.repeat === undefined || isWrongRepeat(v.repeat));

const reviewFrom = (v: unknown): ReviewRecord | null => {
  if (!isRecord(v) || !isStatus(v.status) || !isString(v.startedAt)) return null;
  const read = isRecord(v.read) ? v.read : {};
  return {
    status: v.status, startedAt: v.startedAt, error: isString(v.error) ? v.error : null, judge: isString(v.judge) ? v.judge : null, endedAt: isString(v.endedAt) ? v.endedAt : null,
    costUsd: isNumber(v.costUsd) ? v.costUsd : null, days: isNumber(v.days) ? v.days : 30, read: { prompts: isNumber(read.prompts) ? read.prompts : 0, sessions: isNumber(read.sessions) ? read.sessions : 0 },
    pid: isNumber(v.pid) ? v.pid : 0, misses: Array.isArray(v.misses) ? v.misses.filter(isMiss) : [], repeats: Array.isArray(v.repeats) ? v.repeats.filter(isRepeat) : [],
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
    // Running, but not here, and its Skiller is gone (or is this one, started again): it was cut off.
    const cutOff = (r: { status: Status; pid: number }, here: boolean): boolean => r.status === 'running' && !here && (r.pid === process.pid || !alive(r.pid));
    if (file.review && cutOff(file.review, reviewing !== null)) file.review = { ...file.review, status: 'cancelled' };
    file.followed = file.followed.map((f) => (cutOff(f, following.has(`${f.session}\n${f.skill}`)) ? { ...f, status: 'cancelled' } : f));
    return file;
  };
  /** Reads the file again and writes it changed, with no wait between, so a verdict given while a review runs is kept. */
  const change = (edit: (f: ReviewFile) => void): void => {
    const f = readFile();
    edit(f);
    writeJsonAtomic(path, f);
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

  /** The folder of the skill the session loaded: the project's or the plugin's when the log says so, else the copy its agent loads from your folders. */
  const skillFolder = ({ agent, cwd }: SessionFacts, { skill: name, from }: SkillLoad): string | null => {
    const skills = ctx.scan().skills.filter((s) => s.name === name).toSorted((a, b) => Number(isYours(b)) - Number(isYours(a)));
    const copies = skills.flatMap((s) => s.copies);
    const loaded = (plugin: boolean) => copies.find((c) => c.installs.some((i) => i.agent === agent && i.kind !== 'catalog' && (!plugin || i.kind === 'plugin')))?.realPath;
    const project = projectSkill(cwd, name, home);
    return (from === 'project' ? project : from === 'plugin' ? loaded(true) : null) ?? loaded(false) ?? skills.find((s) => loadsHere(s, agent))?.copies.find(isYourCopy)?.realPath ?? project ?? copies[0]?.realPath ?? null;
  };
  const hashOf = (dir: string | null): string | null => { try { return dir ? hashFolder(dir).hash : null; } catch { return null; } };

  const receipt = async (id: string): Promise<ReceiptDetail> => {
    const detail = await receipts.detail(id);
    const mine = readFile().followed.filter((f) => f.session === id);
    // One answer a skill: the newest, whatever text of the skill it was judged against.
    const newest = [...new Map(mine.map((f) => [f.skill, f])).values()];
    return {
      ...detail,
      followed: newest.map((f): FollowedView => {
        const current = hashOf(f.dir);
        return { skill: f.skill, status: f.status, error: f.error, judge: f.judge, at: f.at, costUsd: f.costUsd, steps: f.steps, skillChanged: current !== null && current !== f.hash };
      }),
      followBlocked: blocked(),
    };
  };

  const follow = async (facts: SessionFacts, { skill, at }: SkillLoad, dir: string, choice: AgentChoice, signal: AbortSignal, spend: (usd: number) => void): Promise<FollowedStep[]> => {
    const skillMd = redact(readFileSync(join(dir, 'SKILL.md'), 'utf8'));
    const read = await readTranscript(facts.path, facts.agent, { maxChars: FOLLOWED_LIMITS.readChars });
    if (read.length === 0) throw new Error('That session\'s log has no steps to read.');
    const steps = readyForJudge(read, skill, skillMd);
    const from = loadStep(steps, skill, at);
    const loadedAt = steps[from]?.index ?? 0;
    const { kept, lost } = selectSteps(steps, from);
    const reply = await ask(choice, `Followed ${skill}?`, followedBrief({ skill, skillMd, steps: kept, total: steps.length, lost, loadedAt }), signal, 'Check again.', spend);
    const found = parseFollowed(reply, kept, { loadedAt, lost });
    if (found.length === 0) throw new Error(`The agent found no instruction of ${skill} it could check in this session.`);
    return found;
  };

  const checkFollowed = async ({ id, skill: asked }: { id: string; skill: string }): Promise<ReceiptDetail> => {
    if (!isString(id) || !isString(asked)) throw new Error('Pick a session and a skill it loaded.');
    const skill = bareSkill(asked);
    const key = `${id}\n${skill}`;
    // As far back as `receipt` looks.
    const facts = (await receipts.facts({ days: 30 })).find((f) => f.id === id);
    if (!facts) throw new Error('No session with that id. Its log may be gone.');
    const load = facts.loads.find((l) => bareSkill(l.skill) === skill);
    if (!load) throw new Error(`That session never loaded ${skill}.`);
    const why = blocked();
    if (why) throw new Error(why);
    if (following.has(key)) return receipt(id);
    if (following.size >= FOLLOWED_AT_ONCE) throw new Error(`${FOLLOWED_AT_ONCE} sessions are being checked. Wait for one to end.`);
    const dir = skillFolder(facts, { ...load, skill });
    const hash = hashOf(dir);
    if (!dir || !hash || !existsSync(join(dir, 'SKILL.md'))) throw new Error(`${skill} is no longer here, so there is nothing to check the session against.`);
    const choice = chooseAgent(home);
    const record: FollowedRecord = { session: id, skill, dir, hash, status: 'running', error: null, judge: choice.label, at: now().toISOString(), costUsd: null, steps: [], pid: process.pid };
    // One record per session, skill and text of the skill, newest last.
    const same = (x: FollowedRecord): boolean => x.session === id && x.skill === skill && x.hash === hash;
    const before = readFile().followed.find((x) => same(x) && x.status === 'done');
    const save = (r = record): void => change((f) => { f.followed = [...f.followed.filter((x) => !same(x)), r].slice(-FOLLOWED_KEPT); });
    const controller = new AbortController();
    const run = async (): Promise<void> => {
      try {
        record.steps = await follow(facts, { ...load, skill }, dir, choice, controller.signal, (usd) => { record.costUsd = dollars(usd); });
        record.status = 'done';
      } catch (error) {
        // A cancel is not a failure: nothing red.
        record.status = controller.signal.aborted ? 'cancelled' : 'failed';
        record.error = controller.signal.aborted ? null : errorText(error);
        if (record.error) log(`Followed check of ${skill} failed: ${record.error}`);
      }
      // Cancelling a second check leaves the answer you had.
      save(record.status === 'cancelled' && before ? before : record);
    };
    const going: Going = { controller, done: Promise.resolve() };
    following.set(key, going);
    try { save(); } catch (error) { following.delete(key); throw error; }
    going.done = run().catch((e: unknown) => log(`Followed check of ${skill} was not saved: ${errorText(e)}`)).finally(() => following.delete(key));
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
        if (skill ? loadingOf(skill) === 'asked' : projectSkill(f.cwd, name, home) === null) continue;
        if (!could.has(name)) could.set(name, { name, description: redact(o.description || skill?.description || '') });
      }
      const loaded = [...new Set([...f.loads.map((l) => l.skill), ...helped.get(f.path) ?? []].map(bareSkill))];
      return [{ id: f.id, at: f.startedAt, project: f.cwd ? basename(f.cwd) : null, could: [...could.values()], loaded, prompts }];
    });
  };

  const review = async (days: number, choice: AgentChoice, signal: AbortSignal, spend: (usd: number) => void, readSoFar: (read: ReviewRecord['read']) => void): Promise<{ misses: Miss[]; repeats: Repeat[] }> => {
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
      readSoFar({ ...read });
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
      status: 'running', error: null, judge: choice.label, startedAt: now().toISOString(), endedAt: null, costUsd: null, days, read: { prompts: 0, sessions: 0 }, pid: process.pid,
      misses: last?.misses ?? [], repeats: last?.repeats ?? [],
    };
    const save = (): void => change((f) => { f.review = record; });
    const controller = new AbortController();
    const run = async (): Promise<void> => {
      try {
        const found = await review(days, choice, controller.signal, (usd) => { record.costUsd = dollars((record.costUsd ?? 0) + usd); }, (read) => { record.read = read; save(); });
        if (controller.signal.aborted) throw new Error('Stopped.');
        Object.assign(record, found, { status: 'done' });
      } catch (error) {
        record.status = controller.signal.aborted ? 'cancelled' : 'failed';
        record.error = controller.signal.aborted ? null : errorText(error);
        if (record.error) log(`Session review failed: ${record.error}`);
      }
      record.endedAt = now().toISOString();
      save();
    };
    const going: Going = { controller, done: Promise.resolve() };
    reviewing = going;
    try { save(); } catch (error) { reviewing = null; throw error; }
    going.done = run().catch((e: unknown) => log(`Session review was not saved: ${errorText(e)}`)).finally(() => { reviewing = null; });
    return view();
  };

  /** Stops what runs here, and returns when it has stopped. */
  const stop = async (): Promise<void> => {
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
    receipt,
    checkFollowed,
    sessionReview: async () => view(),
    startSessionReview,
    cancelSessionReview: async () => { await stop(); return view(); },
    judgeFinding,
    addMissToTest,
    close: stop,
  };
}
