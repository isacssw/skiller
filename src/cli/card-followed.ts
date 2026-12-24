// `skiller card --followed <skill>`: the last answer to "did it follow the skill?" as a picture to share, in the look of
// the other card. It names the skill and one of its rules on purpose, so the command says word for word what the
// picture shows before it writes a file. Never a project or a path: those are taken out of the rule and the quote.
import { isEveryday } from '../engine/asks.ts';
import type { FollowedView, SkillerApi } from '../engine/types.ts';
import { C, EDGE, escape, frame, page, W } from './card.ts';
import { cut, oneLine, shortId, wrap } from './text.ts';

export type FollowedCard = {
  skill: string;
  /** Of `rules`: how many were done and skipped; the rest are unclear. */
  done: number; skipped: number; rules: number;
  /** The first rule it skipped; null when it skipped none. */
  rule: string | null;
  /** With --quote: the line of the session that shows the skip. */
  quote: string | null;
  judge: string;
};

/** How far back an answer is looked for. */
const DAYS = 365;
/** What one line of the picture holds: of a quote, and of a skill's name. */
const QUOTE = 70;
const NAME = 44;

/** Text without what says where you work: a path, and the project's name unless it is an everyday word. */
function clean(text: string, project: string | null): string {
  // From the root or home, up or down from here, or two folders deep: `origin/main` and `and/or` are no paths.
  const paths = oneLine(text).replace(/(?<![\w/])(?:file:\/\/)?(?:~|\.{1,2})?\/[^\s"'`,;:)]+|(?<![\w/:.-])[\w.@-]+(?:\/[\w.@-]+){2,}\/?|(?<![\w/:.-])[\w.@-]+\/[\w@-]*\.[A-Za-z]\w{0,5}\b|\b[A-Za-z]:\\\S+/g, '[path]');
  const name = project?.trim() ?? '';
  if (name.length < 2 || isEveryday(name)) return paths;
  return paths.replace(new RegExp(`(?<![\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'gi'), '[project]');
}

export async function followedCard(engine: Pick<SkillerApi, 'receipts' | 'receipt'>, { skill, session, quote }: { skill: string; session: string | null; quote: boolean }): Promise<FollowedCard> {
  const ids = session ? [session] : (await engine.receipts({ days: DAYS })).sessions.filter((s) => s.checked?.some((c) => c.skill === skill && c.skipped !== null)).map((s) => s.id);
  let last: { f: FollowedView; id: string; project: string | null } | null = null;
  for (const id of ids) {
    const { followed, project } = await engine.receipt(id);
    const f = followed.find((x) => x.skill === skill && (x.steps.length > 0 || x.status === 'done'));
    if (f && (!last || f.at > last.f.at)) last = { f, id, project };
  }
  if (!last) throw new Error(`No answer about ${skill} ${session ? 'in that session ' : ''}yet. Ask for one first: skiller followed ${skill}${session ? ` --session ${shortId(session)}` : ''}`);
  const { f, id, project } = last;
  if (!f.steps.length) throw new Error(`Nothing in ${skill} came up in session ${shortId(id)}, so there is nothing to show.`);
  const missed = f.steps.filter((s) => s.result === 'skipped');
  const shown = quote ? missed.find((s) => s.evidence) ?? missed[0] : missed[0];
  if (quote && !shown?.evidence) throw new Error(missed.length ? 'That answer has no quote for what was skipped. Leave out --quote.' : 'Nothing was skipped, so there is no quote to show. Leave out --quote.');
  return {
    skill, done: f.steps.filter((s) => s.result === 'done').length, skipped: missed.length, rules: f.steps.length,
    rule: shown ? clean(shown.instruction, project) : null, quote: quote && shown?.evidence ? cut(clean(shown.evidence, project), QUOTE) : null, judge: cut(f.judge, 30),
  };
}

const rules = (n: number): string => `${n} rule${n === 1 ? '' : 's'}`;
const headline = (v: FollowedCard): string => (v.skipped ? `My agent skipped ${v.skipped} of ${rules(v.rules)}` : `My agent followed ${v.done} of ${rules(v.rules)}`);
const unclearOf = (v: FollowedCard): number => v.rules - v.done - v.skipped;
const judged = (v: FollowedCard): string => `judged by ${v.judge}${unclearOf(v) ? `, ${unclearOf(v)} unclear` : ''}`;

/** Every word of the picture but Skiller's own name and address. */
export const followedCardSays = (v: FollowedCard): string => [
  'The picture will say:', `  ${headline(v)} in ${cut(v.skill, NAME)}`,
  ...(v.rule ? wrap(v.rule, 0, 76).map((l) => `  ${l}`) : []), ...(v.quote ? wrap(`"${v.quote}"`, 0, 76).map((l) => `  ${l}`) : []), `  ${judged(v)}`, '',
].join('\n');

// --- Fitting words

/** About how wide a letter of the bold face is, in ems: a little too wide, so a line never runs out of the picture. */
const em = (c: string): number => (/[iljtfr.,:;'"|!()[\] `I-]/.test(c) ? 0.36 : /[mwMW@%—…]/.test(c) ? 0.95 : /[A-Z]/.test(c) ? 0.72 : /[\u1100-\uffff]/.test(c) ? 1.05 : 0.59);
const widthOf = (text: string): number => Array.from(text).reduce((n, c) => n + em(c), 0);

/** Lines at most `wide` ems wide; a word longer than a line is broken. */
function lines(text: string, wide: number): string[] {
  const out = [''];
  for (const word of text.split(' ')) {
    const last = out.at(-1) ?? '';
    if (widthOf(last ? `${last} ${word}` : word) <= wide) { out[out.length - 1] = last ? `${last} ${word}` : word; continue; }
    if (last) out.push('');
    let part = '';
    for (const c of word) {
      if (widthOf(part + c) > wide) { out[out.length - 1] = part; out.push(''); part = ''; }
      part += c;
    }
    out[out.length - 1] = part;
  }
  return out;
}

const SIZES = [92, 80, 70, 62, 54, 47, 41, 36, 32];
const LEADING = 1.14;
/** The biggest size at which all of `text` fits the box; at the smallest, what doesn't fit is cut. */
function fit(text: string, width: number, height: number): { size: number; rows: string[] } {
  for (const size of SIZES) {
    const rows = lines(text, width / size);
    if (rows.length * size * LEADING <= height) return { size, rows };
  }
  const size = SIZES.at(-1) ?? 32;
  const rows = lines(text, width / size).slice(0, Math.floor(height / (size * LEADING)));
  return { size, rows: rows.map((r, i) => (i === rows.length - 1 ? `${r.replace(/.{2}$/, '')}…` : r)) };
}

/** One notch a rule: blood for a skipped one, bone for a done one, faint for one nobody could tell. */
function notches(v: FollowedCard, bottom: number, tall: number): string {
  const cut = (i: number): string => { const x = EDGE + i * 34; return `M${(x + tall * 0.16).toFixed(1)} ${bottom - tall}h10L${x} ${bottom}Z`; };
  const range = (from: number, n: number, fill: string): string => (n ? `<path d="${Array.from({ length: n }, (_, i) => cut(from + i)).join('')}" fill="${fill}"/>` : '');
  return range(0, v.skipped, C.blood) + range(v.skipped, v.done, C.fog) + range(v.skipped + v.done, unclearOf(v), C.notch);
}

const MONO = `font-family="ui-monospace, 'SF Mono', Menlo, monospace"`;
const text = (y: number, size: number, fill: string, words: string, extra = ''): string => `<text x="${EDGE}" y="${y.toFixed(0)}" font-size="${size}" fill="${fill}" ${extra}>${escape(words)}</text>`;

function svgOf(v: FollowedCard): string {
  const wide = W - EDGE * 2;
  const top = 206;
  const bottom = v.quote ? 432 : 480;
  const hero = v.rule ? fit(v.rule, wide, bottom - top) : null;
  const block = hero ? hero.rows.length * hero.size * LEADING : 0;
  // A short rule sits in the middle of its room, not under the headline with a hole below.
  const from = top + (bottom - top - block) / 2;
  return frame([
    text(108, 38, C.fog, headline(v), 'font-weight="600"'),
    text(152, 28, C.grave, `in ${cut(v.skill, NAME)}`, MONO),
    ...(hero ? hero.rows.map((r, i) => text(from + hero.size * (0.86 + i * LEADING), hero.size, C.bone, r, 'font-weight="700" letter-spacing="-1"'))
      : [text(400, 220, C.bone, `${v.done} of ${v.rules}`, 'font-weight="700" letter-spacing="-9"')]),
    // Mono letters are 0.6 em each.
    ...(v.quote ? [text(474, 24, C.fog, `"${v.quote}"`, MONO)] : []),
    notches(v, 566, 52),
    text(600, 20, C.grave, judged(v)),
  ].join('\n'), 'translate(1010 124) rotate(34) scale(.3)');
}

export const followedCardPage = (v: FollowedCard): string => page({
  svg: svgOf(v), label: `${headline(v)} in ${v.skill}${v.rule ? `: ${v.rule}` : ''}`,
  note: `The picture names the skill ${v.skill}${v.rule ? ' and one of its rules' : ''}${v.quote ? ', and quotes the session' : ''}. This page sends nothing.`,
});
