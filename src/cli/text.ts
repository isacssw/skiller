// How the command line writes: colour, columns and cut lines. Pure: a render function takes a view and a Paint, and
// returns text; src/cli.ts decides whether there is colour and prints it.

/** Colour, or none. `needs` is the blood accent: only for what needs you (docs/design/style.md). */
export type Paint = { strong(s: string): string; quiet(s: string): string; needs(s: string): string };

const plain = (s: string): string => s;
export const NO_PAINT: Paint = { strong: plain, quiet: plain, needs: plain };
const ansi = (open: number, close: number) => (s: string): string => `\u001b[${open}m${s}\u001b[${close}m`;
const COLOUR: Paint = { strong: ansi(1, 22), quiet: ansi(2, 22), needs: ansi(31, 39) };

/** Colour only on a terminal that shows it, and never with NO_COLOR set (no-color.org). */
export const paintFor = (stream: { isTTY?: boolean }, env: NodeJS.ProcessEnv): Paint =>
  stream.isTTY === true && !env.NO_COLOR && env.TERM !== 'dumb' ? COLOUR : NO_PAINT;

/** The width every report fits. */
export const COLUMNS = 80;

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u;
const letters = new Intl.Segmenter();
const chars = (s: string): string[] => Array.from(letters.segment(s), (c) => c.segment);
/** Columns a string takes in a terminal: two for a CJK character or an emoji. */
const width = (s: string): number => chars(s).reduce((n, c) => n + (WIDE.test(c) ? 2 : 1), 0);

/** A prompt or a quote as one safe line: a log can hold escape codes, which must not reach the terminal. */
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

/** Words wrapped to `max` columns, each line after the first indented by `indent`. */
export function wrap(s: string, indent = 0, max = COLUMNS): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of s.split(' ')) {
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

/** Names on as few lines as `lines`, then how many more: `a, b, c and 12 more`. */
export function nameList(names: string[], lines: number, indent = 2): string[] {
  for (let shown = names.length; shown > 0; shown--) {
    const more = names.length - shown;
    const text = `${names.slice(0, shown).join(', ')}${more ? ` and ${count(more)} more` : ''}`;
    const out = wrap(text, 0, COLUMNS - indent);
    if (out.length <= lines || shown === 1) return out.map((l) => ' '.repeat(indent) + l);
  }
  return [];
}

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

/** What the agent was shown, and why an ask was not met, in a few words. */
export const WHY = {
  hidden: 'the agent was not shown it',
  ignored: 'shown to the agent, not loaded',
  unknown: 'not loaded; the log has no skill list',
} as const;

/** How a skill came in, in a few words. */
export const VIA = { command: 'you typed it', tool: 'the agent loaded it', file: 'the agent read its file' } as const;

/** `claude-code:0123abcd-…` → `0123abcd`: enough to name a session here; `findSession` takes it back. */
export const shortId = (id: string): string => id.slice(id.indexOf(':') + 1).slice(0, 8);
