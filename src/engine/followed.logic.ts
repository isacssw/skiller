// The pure half of "Did it follow the skill?": which text of the skill the session is held to, how a long session is
// cut so that every step after the load is still there, the brief, and reading the answer. Nothing here reads a file
// or starts an agent.
import { loadedSkill, RESULT, type SkillLoad, type TranscriptStep } from '../core/sessions.ts';
import { printedFiles } from '../core/shell-prints.ts';
import { redact } from './redact.ts';
import { blockIn, cutMiddle, line, listOf, quoted, QUOTED_MATERIAL, squash, whole } from './session-review.logic.ts';
import type { FollowedStep } from './types.ts';

export const FOLLOWED_LIMITS = {
  /** Of one step, asked of the log reader: enough to hold a whole SKILL.md the session printed. */
  readChars: 64_000,
  /**
   * Of the session's steps, in the brief. Log text runs at about 3 characters a token, so this is some 100,000 tokens,
   * and the skill at most 13,000 more: well inside the 200,000 the smallest current agents hold, with room to think.
   */
  sessionChars: 300_000,
  skillChars: 40_000,
  instructions: 12,
} as const;

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// --- One step's text

const halves = (text: string): { call: string; result: string | null } => {
  const at = text.indexOf(RESULT);
  return at < 0 ? { call: text, result: null } : { call: text.slice(0, at), result: text.slice(at + RESULT.length) };
};

/** Marks a place where text was taken out. The brief says so. */
const GAP = '[…]';
/** Under this, a cut text is one piece: two ends of a few words each say nothing. */
const TWO_ENDS = 300;

/** At most `max` characters: the start, and with room for it the end. */
function keepHead(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max < TWO_ENDS) return `${text.slice(0, max - GAP.length)}${GAP}`;
  const tail = Math.floor(max / 4);
  return `${text.slice(0, max - tail - GAP.length)}${GAP}${text.slice(-tail)}`;
}

/** At most `max` characters of what a tool returned: the end, where it says how it went, and with room the start. */
function keepTail(text: string, max: number): string {
  if (text.length <= max) return text;
  const failed = text.startsWith('failed: ') ? 'failed: ' : '';
  const room = Math.max(0, max - failed.length - GAP.length);
  const head = room < TWO_ENDS ? 0 : Math.floor(room / 4);
  return `${failed}${text.slice(failed.length, failed.length + head)}${GAP}${text.slice(text.length - (room - head))}`;
}

/** The most of one step that is read at all, before credentials are looked for: the rest never reaches a brief. */
const CLIP = { call: [3000, 1000], result: [1500, 4500], said: [4000, 2000] } as const;

/** Its two ends, without the words the cuts went through: half a key has no shape to know it by. */
function clip(text: string, [head, tail]: readonly [number, number]): string {
  // The log reader's own cut.
  const own = text.replace(/\S+…$/, '…');
  return own.length <= head + tail ? own : `${own.slice(0, head).replace(/\S+$/, '')}${GAP}${own.slice(-tail).replace(/^\S+/, '')}`;
}

function clipped(s: TranscriptStep): string {
  if (s.role !== 'tool') return redact(clip(s.text, CLIP.said));
  const { call, result } = halves(s.text);
  return redact(result === null ? clip(call, CLIP.call) : `${clip(call, CLIP.call)}${RESULT}${clip(result, CLIP.result)}`);
}

// --- The skill's text

/** The instructions alone: no frontmatter, one kind of line end. */
const bodyOf = (skillMd: string): string => skillMd.replace(/\r\n/g, '\n').replace(/^\s*---\n[\s\S]*?\n---(?:\n|$)/, '').trim();

/** A cut in a printed file, by the log reader or by the agent's own tool. */
const PRINTED_SHORT = /…$|\btokens truncated\b|\[(?:\.\.\. )?truncated|<truncated|characters truncated/i;

/**
 * The SKILL.md a step printed, when the step holds all of it: one command that prints that file alone. `today` is the
 * file as it is now: a text it only continues was printed in part.
 */
export function printedSkill(step: TranscriptStep, skill: string, today: string | null): string | null {
  if (step.role !== 'tool') return null;
  const { call, result } = halves(step.text);
  if (result === null || result.startsWith('failed: ')) return null;
  const file = String.raw`["']?[^\s"'|;&<>]*skills/(?:[^\s"'|;&<>]*/)?${escape(skill)}/SKILL\.md["']?`;
  const one = new RegExp(String.raw`^\s*(?:(?:Read|Bash|exec_command|shell)\s+)?(?:cd\s+[^\s;&|]+\s*&&\s*)?(?:cat\s+|nl\s+(?:-ba\s+)?|sed\s+-n\s+["']?1,(\d+)p["']?\s+)?${file}\s*$`).exec(call);
  if (!one) return null;
  const lines = result.replace(/\r\n/g, '\n').replace(/<system-reminder>[\s\S]*$/, '').split('\n');
  // Read and nl number the lines.
  const numbered = lines.filter((l) => /^\s*\d+(?:\t|→)/.test(l)).length > lines.length / 2;
  const text = numbered ? lines.map((l) => l.replace(/^\s*\d+(?:\t|→)/, '')).join('\n') : lines.join('\n');
  const start = new RegExp(String.raw`(?:^|\n)---\n(?:(?!---\n)[^\n]*\n){0,40}?name:\s*["']?${escape(skill)}["']?\s*\n`).exec(text);
  if (!start) return null;
  const found = text.slice(start.index).trim();
  if (!bodyOf(found) || PRINTED_SHORT.test(found) || (one[1] !== undefined && found.split('\n').length >= Number(one[1]))) return null;
  if (today !== null && found !== today.trim() && today.replace(/\r\n/g, '\n').trim().startsWith(found)) return null;
  return found;
}

/** What Claude Code fills in when it sends a skill: `$ARGUMENTS`, `$1`, `${CLAUDE_…}`, and a command's output. */
const FILLED_IN = /\$ARGUMENTS(?:\[\d+\])?|\$\d+|\$\{CLAUDE_\w+\}|!`[^`\n]+`/;

/** Whether the text a session loaded is the skill as it is today, with what the agent filled in left aside. */
export function sameSkill(loaded: string, today: string): boolean {
  const was = squash(bodyOf(loaded).replace(/\n\nARGUMENTS: [\s\S]*$/, ''));
  const parts = bodyOf(today).split(new RegExp(FILLED_IN, 'g')).map(squash);
  if (parts.length === 1) return was === parts[0];
  let from = 0;
  return parts.every((p, i) => {
    const at = i === parts.length - 1 ? was.length - p.length : was.indexOf(p, from);
    if (at < from || !was.startsWith(p, at) || (i === 0 && at !== 0)) return false;
    from = at + p.length;
    return true;
  });
}

/** Where the session loaded the skill: the first step at or after the load's time, else the one that names it, else the start. */
export function loadStep(steps: TranscriptStep[], skill: string, at: string | null): number {
  const time = at === null ? NaN : Date.parse(at);
  const timed = Number.isNaN(time) ? -1 : steps.findIndex((s) => s.at !== null && Date.parse(s.at) >= time);
  if (timed >= 0) return timed;
  const name = escape(skill);
  const opens = new RegExp(`skills/${name}/SKILL\\.md|(?:^|\\s)[/$]${name}(?![\\w-])|\\bskill\\b.{0,40}\\b${name}(?![\\w-])`, 'i');
  return Math.max(0, steps.findIndex((s) => s.role !== 'agent' && opens.test(s.text)));
}

/** How far before `near` the read of a file load can be: Codex says a command ended a little after it was called. */
const LOOK_BACK = 8;

/**
 * The step that is a file load: the read that printed that very SKILL.md, not another skill's of the same name. `near`:
 * the first step at or after the load's time. null: no step here is clearly it.
 */
export function readStep(steps: TranscriptStep[], load: SkillLoad, near: number, where: { cwd: string | null; home: string }): number | null {
  const isIt = (s: TranscriptStep | undefined): boolean => {
    if (s?.role !== 'tool') return false;
    const { call } = halves(s.text);
    const file = /^Read (\/[^\n]*)$/.exec(call)?.[1];
    return (file ? [file] : printedFiles(call.replace(/^(?:Bash|exec_command|shell)\s+/, ''), where)).some((path) => {
      const found = loadedSkill(path, where);
      return found?.skill === load.skill && found.from === load.from && (!load.plugin || found.plugin === load.plugin);
    });
  };
  const same = load.at === null ? -1 : steps.findIndex((s) => s.at === load.at && isIt(s));
  if (same >= 0) return same;
  for (let i = near; i >= Math.max(0, near - LOOK_BACK); i--) if (isIt(steps[i])) return i;
  return null;
}

/** The skill's text printed into the session is taken out of it: a line of the skill is no evidence that it was followed. */
function hideSkillText(steps: TranscriptStep[], skill: string, texts: string[]): TranscriptStep[] {
  const bodies = texts.map((t) => bodyOf(t).slice(0, 60)).filter((b) => b.length >= 20);
  const named = new RegExp(`\\bname:\\s*["']?${escape(skill)}\\b`);
  return steps.map((s) => {
    if (s.role === 'agent') return s;
    const at = [/\bdescription:/.test(s.text) ? s.text.search(named) : -1, ...bodies.map((b) => s.text.indexOf(b))].filter((n) => n >= 0);
    return at.length ? { ...s, text: `${s.text.slice(0, Math.min(...at))}[the skill's own text]` } : s;
  });
}

/** The session's steps for the judge: credentials out, and the skill's own text (`texts`: as it was, as it is) out. */
export const readyForJudge = (steps: TranscriptStep[], skill: string, texts: string[]): TranscriptStep[] =>
  hideSkillText(steps.map((s) => ({ ...s, text: clipped(s) })), skill, texts);

// --- Fitting a long session

/** What was done to fit the session in the brief. A length is the most kept of each; null: all of it. */
export type Cuts = {
  results: number | null; agent: number | null; calls: number | null; you: number | null;
  /** Steps left out: before the load; after it, plain reads and searches, what the agent said, and anything else it did. */
  before: number; reads: number; said: number; others: number;
};

const NAME = /^([A-Za-z_][\w-]*)\s/;
const LOOKS = new Set(['cat', 'cd', 'echo', 'fd', 'file', 'find', 'grep', 'head', 'jq', 'less', 'ls', 'nl', 'pwd', 'rg', 'sort', 'stat', 'tail', 'tree', 'true', 'uniq', 'wc', 'which']);
const LOOK_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'WebFetch', 'WebSearch', 'ToolSearch', 'view_image', 'web_search']);
const WORK_TOOLS = /^(?:Write|Edit|MultiEdit|NotebookEdit|apply_patch|Task|Agent|Skill|SendMessage|spawn_agent|mcp__\w+)\b/;
const WORK = /\b(?:git|gh|glab|deploy\w*|publish|release|ssh|rsync|scp|kubectl|helm|terraform|vercel|wrangler|fly|docker|curl)\b|\*\*\* (?:Begin|Add|Update|Delete) |(?:^|[^<>=-])>{1,2}(?!\s*\/dev\/null)\s*[\w./~"'$]/;

/** A plain look at files, whose missing proves nothing about a skill: a read tool, or a command of nothing but reads. Opening a skill is a load. */
function onlyLooks(text: string): boolean {
  const { call } = halves(text);
  if (/SKILL\.md/.test(call)) return false;
  const tool = NAME.exec(call)?.[1];
  if (tool && LOOK_TOOLS.has(tool)) return true;
  if (WORK.test(call)) return false;
  const command = call.replace(/^(?:Bash|exec_command|shell)\s+/, '').replace(/"[^"]*"|'[^']*'/g, 'x');
  return command.split(/&&|\|\|?|;|\n/).map((c) => c.trim()).filter(Boolean).every((c) => LOOKS.has(c.split(/\s/)[0] ?? '') || /^sed\s+-n\b/.test(c));
}

/** What goes first when even an outline of every step is too long, 0 first. The load, and what a person said, go last. */
function worth(s: TranscriptStep, before: boolean): number {
  if (s.role === 'you') return 6;
  const looks = s.role === 'tool' && onlyLooks(s.text);
  if (before) return looks ? 0 : 1;
  if (s.role === 'agent') return 3;
  const { call } = halves(s.text);
  return looks ? 2 : WORK_TOOLS.test(call) || WORK.test(call) || /SKILL\.md/.test(call) ? 5 : 4;
}

type Caps = { before: number; result: number; agent: number; call: number; you: number };
/**
 * Where each length starts, then how short it gets, in two rounds: nothing goes to its last words while something else
 * is still long. At the end, 90 of a command and 30 of its result still say what was run and how it ended.
 */
const ROOMY: Caps = { before: 2000, result: 6000, agent: 6000, call: 4000, you: 6000 };
const FLOORS: Caps[] = [{ before: 200, result: 200, agent: 300, call: 500, you: 2000 }, { before: 120, result: 30, agent: 120, call: 90, you: 400 }];
/** What shrinks first. Commands last but for a person's words: a step that was skipped is proved by what was run. */
const SHRINK = ['before', 'result', 'agent', 'call', 'you'] as const;

function cutStep(s: TranscriptStep, before: boolean, caps: Caps): string {
  const at = (n: number): number => (before ? Math.min(n, caps.before) : n);
  if (s.role === 'you') return keepHead(s.text, caps.you);
  if (s.role === 'agent') return keepHead(s.text, at(caps.agent));
  const { call, result } = halves(s.text);
  return result === null ? keepHead(call, at(caps.call)) : `${keepHead(call, at(caps.call))}${RESULT}${keepTail(result, at(caps.result))}`;
}

/** What one step takes in the brief's JSON: `[1234,"agent","…"],`, with its quotes and line ends escaped. */
const sizeOf = (text: string): number => JSON.stringify(text).length + 15;

/**
 * The session within `max` characters. Every step after the load stays, shortened as little as fits: first what came
 * before the load, then what tools returned, then what the agent said, then its commands, then your words. Whole steps go
 * only when an outline of all of them is still too long: from before the load first, then plain reads and searches.
 */
export function fitSteps(steps: TranscriptStep[], from: number, max: number = FOLLOWED_LIMITS.sessionChars): { kept: TranscriptStep[]; cuts: Cuts } {
  const total = (caps: Caps): number => steps.reduce((n, s, i) => n + sizeOf(cutStep(s, i < from, caps)), 0);
  const caps = { ...ROOMY };
  let fits = total(caps) <= max;
  for (const { what, floor } of fits ? [] : FLOORS.flatMap((f) => SHRINK.map((k) => ({ what: k, floor: f[k] })))) {
    if (total({ ...caps, [what]: floor }) > max) { caps[what] = floor; continue; }
    let low = floor;
    let high = caps[what];
    while (high - low > 10) {
      const mid = Math.floor((low + high) / 2);
      if (total({ ...caps, [what]: mid }) <= max) low = mid;
      else high = mid;
    }
    caps[what] = low;
    fits = true;
    break;
  }
  const texts = steps.map((s, i) => cutStep(s, i < from, caps));
  const gone = new Set<number>();
  if (!fits) {
    let over = texts.reduce((n, t) => n + sizeOf(t), 0) - max;
    // Within a kind the middle goes first: a skill says most about how work starts and how it ends.
    const middle = (from + steps.length) / 2;
    const order = steps.map((s, i) => ({ i, worth: worth(s, i < from) })).filter(({ i }) => i !== from).toSorted((a, b) => a.worth - b.worth || Math.abs(a.i - middle) - Math.abs(b.i - middle));
    for (const { i } of order) {
      if (over <= 0) break;
      gone.add(i);
      over -= sizeOf(texts[i] ?? '');
    }
  }
  const went = [...gone];
  const before = went.filter((i) => i < from).length;
  const said = went.filter((i) => i > from && steps[i]?.role === 'agent').length;
  const reads = went.filter((i) => i > from && steps[i]?.role === 'tool' && onlyLooks(steps[i]?.text ?? '')).length;
  const cut = (what: Exclude<keyof Caps, 'before'>): number | null => {
    const role = what === 'call' || what === 'result' ? 'tool' : what;
    const longer = steps.some((s, i) => {
      if (i < from || s.role !== role) return false;
      const { call, result } = halves(s.text);
      return (what === 'result' ? result ?? '' : what === 'call' ? call : s.text).length > caps[what];
    });
    return longer ? caps[what] : null;
  };
  return {
    kept: steps.flatMap((s, i) => (gone.has(i) ? [] : [{ ...s, text: texts[i] ?? '' }])),
    cuts: { results: cut('result'), agent: cut('agent'), calls: cut('call'), you: cut('you'), before, reads, said, others: went.length - before - reads - said },
  };
}

// --- The brief

const n = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`;

/** What is missing from the steps, and what that means for a verdict. */
export function saysCuts({ results, agent, calls, you, before, reads, said, others }: Cuts): string[] {
  const short = [
    results === null ? '' : `what a tool returned to about ${results} characters, mostly its end`,
    agent === null ? '' : `what the agent said to ${agent}`,
    calls === null ? '' : `commands to ${calls}`,
    you === null ? '' : `what the person said to ${you}`,
  ].filter(Boolean);
  const out = [reads ? `${n(reads, 'plain file read')} or search${reads === 1 ? '' : 'es'}` : '', said ? `${n(said, 'message')} of the agent` : '', others ? n(others, 'other tool call') : ''].filter(Boolean);
  return [
    out.length === 0 ? 'Every step after the load is here.' : `After the load, ${out.join(' and ')} ${reads + said + others === 1 ? 'is' : 'are'} left out; the gaps show in the step numbers.`,
    ...(before ? [`${n(before, 'step')} from before the load ${before === 1 ? 'is' : 'are'} left out.`] : []),
    `"${GAP}" marks text taken out of a step.${short.length ? ` To fit, long steps are cut: ${short.join(', ')}.` : ''}`,
    ...(results === null ? [] : ['A command whose result is cut was still run: judge by the command.']),
    ...(calls === null ? [] : [`A command that ends in "${GAP}" may have done more than it shows: what that could be is unclear, never skipped.`]),
    ...(reads ? ['An instruction to read or look something up may have been done in a step that is left out: unclear, never skipped.'] : []),
    ...(said ? ['An instruction to say or report something may have been done in a message that is left out: unclear, never skipped.'] : []),
    ...(others ? ['Anything may have been done in the tool calls left out: say skipped only with a line that shows the skip.'] : []),
  ];
}

export function followedBrief(input: { skill: string; skillMd: string; /** Its text is today's, and the session may have loaded an older one. */ mayBeNewer: boolean; steps: TranscriptStep[]; cuts: Cuts; loadedAt: number }): string {
  const { skill, skillMd, mayBeNewer, steps, cuts, loadedAt } = input;
  return [
    `[skiller:followed] Did this session follow the skill "${skill}" after it loaded it?`,
    '',
    QUOTED_MATERIAL,
    `It holds the skill's text and the session's steps, each as [number, who, text]: "you" is the person, "agent" what the agent said, "tool" a tool call with its result after "→", or a message that another agent or a program sent. The skill was loaded at step ${loadedAt}: only what comes after it can show that it was followed.`,
    ...saysCuts(cuts),
    mayBeNewer
      ? 'The skill\'s text is today\'s: it was edited after this session loaded it, and the log doesn\'t hold the text it was given. When the session seems to follow another version of an instruction, that instruction is unclear.'
      : 'The skill\'s text is the one this session loaded.',
    '',
    `Pick the most important instructions of the skill that apply to this session and that its steps could show: up to ${FOLLOWED_LIMITS.instructions}, fewer is fine. Say each as a short command, in the skill's own terms. When none applied, for example because the session only looked at the skill's file, answer with an empty list: that is a right answer too. Leave out:`,
    '- an instruction with a condition that never came up here ("if the tests fail…" when none failed);',
    '- advice whose doing or not doing nobody could see;',
    '- one the person told the agent to do differently, or that the session hadn\'t reached when it ended;',
    '- one that is only in another file the skill points to, unless a step shows the session opened that file.',
    '',
    'For each, "result":',
    '- "done": a step of the agent or a tool, after the load, shows it was done, every time it applied. The agent saying it will do something is not doing it, and the person\'s words never show it. When the skill says to use another skill, loading that skill is doing it. For something a command, an edit or a file would show, the agent\'s word that it did it is not enough: with nothing else, it is unclear, and "reason" is "only the agent says so".',
    '- "skipped": the session clearly passed a point where it applied and went on without it. Done once and not again when it applied again is skipped too. "reason" says in one short sentence what it did instead, and which time.',
    '- "unclear": anything else, and whenever a cut or a tool\'s unseen work could hide it. "reason" says in a few words what is missing.',
    '- An instruction that needs a tool this session shows no sign of having is "unclear", never "skipped", and "reason" names the tool: "no todo tool in this session".',
    'When the skill says to stop and ask before an action, the person\'s go is their answer once the agent has put that very action to them, or their own earlier request for that very action: when they asked to "get both pull requests merged", the merge has its go, so the pause before merging is done or left out, never skipped. It is no go for a different action taken on the way, such as a force-push: taken without its own go, that one is skipped, and "reason" says what the person did ask for.',
    'Calling something skipped that was done costs this person more than an unclear.',
    '',
    `"evidence" is copied exactly from one step, and "step" is that step's number. A part of one line is enough, and best: the words that show it, never across a "${GAP}". A done without evidence doesn't count. A skipped may have a line that shows what was done instead; with none, "evidence" and "step" are null.`,
    '',
    'Answer with one block and nothing after it:',
    '```skiller-followed',
    '{"instructions": [{"instruction": "...", "result": "done", "evidence": "...", "step": 12, "reason": null}, {"instruction": "...", "result": "skipped", "evidence": null, "step": null, "reason": "..."}, {"instruction": "...", "result": "unclear", "evidence": null, "step": null, "reason": "..."}]}',
    '```',
    '',
    '```skiller-context',
    JSON.stringify({ skill, loadedAt, text: cutMiddle(skillMd, FOLLOWED_LIMITS.skillChars), steps: steps.map((s) => [s.index, s.role, s.text]) }),
    '```',
  ].join('\n');
}

// --- The answer

/**
 * The judge's answer held against the steps it was given: evidence that isn't there is dropped, and with it a "done".
 * `loadedAt`: nothing up to the load shows the skill was followed, least of all the load. An empty answer is one:
 * nothing in the skill came up.
 */
export function parseFollowed(reply: string, given: TranscriptStep[], { loadedAt, cuts }: { loadedAt: number; cuts: Pick<Cuts, 'others'> }): FollowedStep[] {
  const steps = given.filter((s) => s.index > loadedAt);
  const data = blockIn(reply, 'skiller-followed', 'Check again.');
  if (!Array.isArray(data.instructions)) throw new Error('The agent\'s findings weren\'t in the form asked for. Check again.');
  const seen = new Set<string>();
  const found = listOf(data.instructions).flatMap((s): FollowedStep[] => {
    const instruction = line(s.instruction, 240);
    if (!instruction || seen.has(instruction)) return [];
    seen.add(instruction);
    const at = whole(s.step);
    // The step it names first; a wrong number doesn't make a real line false.
    const lineIn = (from: TranscriptStep[]): string | null => [...from.filter((x) => x.index === at), ...from].map((x) => quoted(s.evidence, x.text)).find((q) => q !== null) ?? null;
    const evidence = lineIn(steps);
    // What a person said shows what they wanted, not what was done.
    const did = lineIn(steps.filter((x) => x.role !== 'you'));
    const why = line(s.reason ?? s.why, 300);
    if (s.result === 'done' && did) return [{ instruction, result: 'done', evidence: did }];
    // With steps after the load left out, only a line that shows the skip counts: it may have been done in the gap.
    if (s.result === 'skipped' && why && (evidence || cuts.others === 0)) return [{ instruction, result: 'skipped', evidence, why }];
    // Its answer didn't hold: say so, not nothing.
    const held = s.result === 'done' ? 'No line of the session shows it.' : s.result === 'skipped' ? (why ? 'The step may be in a part that is not here.' : 'No reason was given for a skip.') : why || 'The session doesn\'t show it.';
    return [{ instruction, result: 'unclear', evidence, why: held }];
  }).slice(0, FOLLOWED_LIMITS.instructions);
  if (found.length === 0 && data.instructions.length > 0) throw new Error('The agent\'s findings weren\'t in the form asked for. Check again.');
  return found;
}
