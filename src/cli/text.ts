// How the command line writes: colour, columns and cut lines. Pure: a render function takes a view and a Paint, and
// returns text; src/cli.ts decides whether there is colour and prints it.
import type { ReceiptRow, UnmetAsk } from '../engine/types.ts';

/** Colour, or none. `needs` is the blood accent: only for what needs you (docs/design/style.md). */
export type Paint = { strong(s: string): string; quiet(s: string): string; needs(s: string): string };

const plain = (s: string): string => s;
export const NO_PAINT: Paint = { strong: plain, quiet: plain, needs: plain };
/**
 * Colour is marked with characters no text has (Unicode keeps them for this) until `terminal` prints it. So every
 * escape code in a report is one Skiller wrote, and one that came in with a log, a folder name or an answer never is.
 */
const CODES = { '\ufdd0': 1, '\ufdd1': 2, '\ufdd2': 22, '\ufdd3': 31, '\ufdd4': 39 } as const;
type Mark = keyof typeof CODES;
const isMark = (c: string): c is Mark => c in CODES;
const between = (open: Mark, close: Mark) => (s: string): string => `${open}${s}${close}`;
const COLOUR: Paint = { strong: between('\ufdd0', '\ufdd2'), quiet: between('\ufdd1', '\ufdd2'), needs: between('\ufdd3', '\ufdd4') };

/** Control characters but tab and line end, and the ones that turn text around: a terminal acts on them. */
const ACTS = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

/**
 * What a terminal may get of `text`: no control character, and colour only where Skiller painted it. Everything a
 * command prints goes through here (`src/cli.ts`), so no command has to remember to.
 */
export const terminal = (text: string, colour: boolean): string =>
  text.replace(ACTS, (c) => (c === '\n' || c === '\t' ? c : '')).replace(/[\ufdd0-\ufdd4]/g, (c) => (colour && isMark(c) ? `\u001b[${CODES[c]}m` : ''));

/** JSON with the same characters escaped, so a reader gets back every one the data had. */
export const jsonText = (value: unknown): string => (JSON.stringify(value, null, 2) ?? 'null')
  .replace(/[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufdd0-\ufdd4]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** Colour only on a terminal that shows it, and never with NO_COLOR set (no-color.org). */
export const paintFor = (stream: { isTTY?: boolean }, env: NodeJS.ProcessEnv): Paint =>
  stream.isTTY === true && !env.NO_COLOR && env.TERM !== 'dumb' ? COLOUR : NO_PAINT;

/** The width every report fits. */
export const COLUMNS = 80;

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u;
const letters = new Intl.Segmenter();
const chars = (s: string): string[] => Array.from(letters.segment(s), (c) => c.segment);
/** Columns a string takes in a terminal: two for a CJK character or an emoji. */
export const width = (s: string): number => chars(s).reduce((n, c) => n + (WIDE.test(c) ? 2 : 1), 0);

/** A prompt or a quote on one line, with a space for each run of anything that isn't text, so its width is what it shows. */
export const oneLine = (s: string): string => s.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();

/** `s` on one line, at most `max` columns, ending in … when cut. */
export function cut(s: string, max: number): string {
  const line = oneLine(s);
  if (width(line) <= max) return line;
  let out = '';
  let used = 0;
  for (const c of chars(line)) {
    const w = width(c);
    if (used + w > max - 1) break;
    out += c;
    used += w;
  }
  return `${out.trimEnd()}…`;
}

export const padEnd = (s: string, to: number): string => s + ' '.repeat(Math.max(0, to - width(s)));

/** A word in pieces of at most `max` columns: a path or a link has no space to break at. */
function pieces(word: string, max: number): string[] {
  if (width(word) <= max) return [word];
  const out = [''];
  for (const c of chars(word)) { if (width(`${out.at(-1) ?? ''}${c}`) > max) out.push(''); out[out.length - 1] += c; }
  return out;
}

/** Words wrapped to `max` columns, each line after the first indented by `indent`. */
export function wrap(s: string, indent = 0, max = COLUMNS): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of s.split(' ').flatMap((w) => pieces(w, max - indent))) {
    const room = lines.length ? max - indent : max;
    if (line && width(line) + 1 + width(word) > room) { lines.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  lines.push(line);
  return lines.map((l, i) => (i ? ' '.repeat(indent) + l : l));
}

export const count = (n: number): string => n.toLocaleString('en-US');
/** `1 session`, `4 sessions`. */
export const plural = (n: number, one: string, many = `${one}s`): string => `${count(n)} ${n === 1 ? one : many}`;
/** `the last 7 days`, `the last day`. */
export const lastDays = (days: number): string => (days === 1 ? 'the last day' : `the last ${days} days`);

const pad2 = (n: number): string => String(n).padStart(2, '0');
/** The time on this computer's clock: `14:02`. Blank when the log has no time. */
export function clock(at: string | null): string {
  const d = at ? new Date(at) : null;
  return d && !Number.isNaN(d.getTime()) ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}` : '';
}
/** `22 Dec`, on this computer's calendar. Blank when the log has no time. */
export const dayOf = (at: string | null): string => (at ? new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');
/** `today 14:02`, `22 Dec 14:02`. */
export function when(at: string | null, now: Date): string {
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const day = d.toDateString() === now.toDateString() ? 'today' : dayOf(at);
  return `${day} ${clock(at)}`;
}

/** How you name a skill so that agent loads it: `/name`, and `$name` in Codex. */
const typed = (skill: string, agent: string): string => `${agent === 'codex' ? '$' : '/'}${skill}`;
/** Why a skill you asked for never came, and what gets it next time: one or two short sentences. */
export function whyNot({ skill, why, fix }: Pick<UnmetAsk, 'skill' | 'why' | 'fix'>, { agent, agentLabel }: Pick<ReceiptRow, 'agent' | 'agentLabel'>): string {
  if (fix === 'install') return `${agentLabel} couldn't see ${skill}: it isn't installed there.`;
  if (fix === 'asked-only') return `${agentLabel} couldn't see ${skill}. It loads only when you type ${typed(skill, agent)}.`;
  if (fix === 'say-command') return `${agentLabel} saw ${skill} and didn't load it. Type ${typed(skill, agent)} to force it.`;
  return why === 'hidden' ? `${agentLabel} wasn't shown ${skill}, though it is installed there now.` : `${agentLabel} didn't load ${skill}. The log doesn't say if it was shown.`;
}

/** A project's or a plugin's skill says so: it can have the name of one of yours. */
export const nameOf = ({ skill, from }: { skill: string; from?: 'project' | 'plugin' | undefined }): string => (from ? `${skill} (${from})` : skill);

/** How a skill came in, in a few words. */
export const VIA = { command: 'you typed it', tool: 'the agent loaded it', file: 'the agent read its file' } as const;

/** `claude-code:0123abcd-…` → `0123abcd`: enough to name a session here; `findSession` takes it back. */
export const shortId = (id: string): string => id.slice(id.indexOf(':') + 1).slice(0, 8);
