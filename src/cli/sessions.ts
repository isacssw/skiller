// `skiller sessions` and `skiller session`: the receipts, as a list and one in full.
import { sessionIdsFrom } from '../core/sessions.ts';
import type { ReceiptDetail, ReceiptsView, SkillerApi } from '../engine/types.ts';
import { clock, COLUMNS, count, cut, dayOf, lastDays, nameOf, padEnd, plural, shortId, VIA, when, WHY, wrap, type Paint } from './text.ts';

const LIST_SHOWN = 30;

const plusMore = (names: string[], max: number): string => {
  for (let shown = names.length; shown > 1; shown--) {
    const more = names.length - shown;
    const text = `${names.slice(0, shown).join(', ')}${more ? ` +${more}` : ''}`;
    if (text.length <= max) return text;
  }
  const more = names.length > 1 ? ` +${names.length - 1}` : '';
  return `${cut(names[0] ?? '', max - more.length)}${more}`;
};

export function renderSessions(view: ReceiptsView, { paint, run, now }: { paint: Paint; run: string; now: Date }): string {
  const { sessions, totals } = view;
  if (!sessions.length) return `You started no Claude Code or Codex sessions in ${lastDays(view.days)}.${totals.agents ? ` Your agents started ${count(totals.agents)}.` : ''}`;
  const rows = sessions.slice(0, LIST_SHOWN);
  const out = [paint.strong(`${plural(totals.yours, 'session')} of yours in ${lastDays(view.days)}, ${count(totals.withSkill)} with a skill`), ''];
  for (const s of rows) {
    // What needs you wins the room: the skills that never came, with a count of those that did.
    const missed = [...new Set(s.unmet.map((u) => u.skill))];
    const right = missed.length ? `${paint.needs(`missed ${plusMore(missed, 13)}`)}${s.loaded.length ? `, ${s.loaded.length} loaded` : ''}`
      : s.loaded.length ? plusMore(s.loaded.map((l) => l.skill), 24) : paint.quiet('no skill');
    out.push(`${paint.quiet(`${shortId(s.id)}  ${padEnd(when(s.startedAt, now), 12)}  `)}${padEnd(cut(s.title, 30), 32)}${right}`);
  }
  if (sessions.length > rows.length) out.push(paint.quiet(`and ${count(sessions.length - rows.length)} more (--json has them all)`));
  return [...out, '', `One in full  ${paint.strong(`${run} session ${shortId(rows[0]?.id ?? '')}`)}`].join('\n');
}

/** Prompts in a row past this many are cut to the first two and the last. */
const PROMPTS_IN_A_ROW = 5;
const GUTTER = 16;

/** The session's events, one line each: the time, what happened, and a date where a new day starts. */
function timeline(s: ReceiptDetail, paint: Paint): string[] {
  const out: string[] = [];
  let day = dayOf(s.startedAt);
  const row = (at: string | null, kind: string, text: string, tint = (x: string): string => x): void => {
    if (at && dayOf(at) !== day) out.push(paint.quiet(day = dayOf(at)));
    out.push(`${paint.quiet(padEnd(clock(at), 7))}${tint(padEnd(kind, GUTTER - 7))}${text}`);
  };
  const quote = (text: string): string => paint.quiet(cut(text, COLUMNS - GUTTER));
  for (let i = 0; i < s.timeline.length;) {
    const kind = s.timeline[i]?.kind;
    let end = i + 1;
    while (s.timeline[end]?.kind === kind) end++;
    const run = s.timeline.slice(i, end);
    i = end;
    const prompts = run.flatMap((t) => (t.kind === 'prompt' ? [t] : []));
    const left = prompts.length > PROMPTS_IN_A_ROW ? prompts.length - 3 : 0;
    prompts.forEach((p, n) => {
      if (!left || n < 2 || n === prompts.length - 1) row(p.at, 'prompt', quote(p.text));
      else if (n === 2) out.push(paint.quiet(`${' '.repeat(GUTTER)}… ${left} more prompts`));
    });
    // An agent often opens the same skill again straight away: once is enough here, --json has every load.
    const loads = new Set<string>();
    for (const t of run) {
      if (t.kind === 'load' && !loads.has(nameOf(t))) row(t.at, 'loaded', `${paint.strong(nameOf(t))}  ${paint.quiet(VIA[t.via])}`);
      if (t.kind === 'load') loads.add(nameOf(t));
      if (t.kind === 'unmet') {
        row(t.ask.at, 'missed', `${paint.strong(t.ask.skill)}  ${WHY[t.ask.why]}`, paint.needs);
        out.push(`${' '.repeat(GUTTER)}${quote(`"${cut(t.ask.quote, COLUMNS - GUTTER - 2)}"`)}`);
      }
    }
  }
  return out;
}

export function renderSession(s: ReceiptDetail, { paint, run, now }: { paint: Paint; run: string; now: Date }): string {
  const out = [paint.strong(cut(s.title, COLUMNS))];
  out.push(paint.quiet([s.agentLabel, s.project, when(s.startedAt, now), plural(s.prompts, 'prompt'),
    s.startedBy === 'agent' ? 'started by an agent' : '', s.offered === null ? '' : `shown ${plural(s.offered, 'skill')}`].filter(Boolean).join(' · ')));
  out.push('', ...timeline(s, paint));
  if (!s.loaded.length && !s.unmet.length) out.push('', 'No skill loaded, and you asked for none by name.');
  for (const f of s.followed) if (f.steps.length) out.push('', ...followedLines(f, paint));
  const unchecked = s.loaded.find((l) => l.yours && !s.followed.some((f) => f.skill === l.skill));
  if (unchecked) out.push('', `Next  ${paint.strong(`${run} followed ${unchecked.skill} --session ${shortId(s.id)}`)}  ${paint.quiet('(asks your agent)')}`);
  return out.join('\n');
}

/** What an agent said about one skill: the score, then each instruction, the skipped ones first. */
export function followedLines(f: ReceiptDetail['followed'][number], paint: Paint): string[] {
  const of = (result: string): typeof f.steps => f.steps.filter((s) => s.result === result);
  const [done, skipped, unclear] = [of('done'), of('skipped'), of('unclear')];
  const out = [`${paint.strong(`${f.skill}: ${done.length} of ${plural(f.steps.length, 'instruction')} done`)}${skipped.length ? paint.needs(`, ${skipped.length} skipped`) : ''}${unclear.length ? `, ${unclear.length} unclear` : ''}`];
  for (const s of [...skipped, ...unclear, ...done]) {
    const mark = padEnd(s.result, 9);
    out.push(`  ${s.result === 'skipped' ? paint.needs(mark) : mark}${cut(s.instruction, COLUMNS - 11)}`);
    if (s.why) out.push(...wrap(s.why, 0, COLUMNS - 11).map((l) => `           ${l}`));
    if (s.evidence) out.push(`           ${paint.quiet(`"${cut(s.evidence, COLUMNS - 13)}"`)}`);
  }
  const text = f.judgedOn === 'today' ? ' The skill changed after this session loaded it: it was judged on the newer text.' : f.skillChanged ? ' The skill has changed since.' : '';
  out.push(...wrap(`Judged by ${f.judge}${f.costUsd === null ? '' : `, $${f.costUsd.toFixed(2)}`}.${text}`, 0, COLUMNS - 2).map((l) => paint.quiet(`  ${l}`)));
  return out;
}

/** How far back "the last one" looks. */
export const LOOK_BACK_DAYS = 30;

/** The session you started last; with `skill`, the last one that loaded it. */
export async function lastSession(engine: Pick<SkillerApi, 'receipts'>, skill?: string): Promise<string> {
  const { sessions } = await engine.receipts({ days: LOOK_BACK_DAYS });
  const found = skill === undefined ? sessions[0] : sessions.find((s) => s.loaded.some((l) => l.skill === skill));
  if (!found) throw new Error(skill === undefined ? `You started no sessions in ${lastDays(LOOK_BACK_DAYS)}.` : `No session of yours loaded ${skill} in ${lastDays(LOOK_BACK_DAYS)}. For an older one, add --session <id>.`);
  return found.id;
}

/** A whole id, or the start of one as `sessions` prints it: of your sessions of the last month, else of any on disk. */
export async function findSession(engine: Pick<SkillerApi, 'receipts'>, home: string, id: string): Promise<string> {
  if (id.includes(':')) return id;
  const { sessions } = await engine.receipts({ days: LOOK_BACK_DAYS });
  const recent = sessions.map((s) => s.id).filter((s) => s.slice(s.indexOf(':') + 1).startsWith(id));
  const found = recent.length ? recent : await sessionIdsFrom(home, id);
  if (found.length > 1) throw new Error(`${found.length} sessions start with ${id}. Use more of the id: ${found.slice(0, 4).join(', ')}`);
  if (!found[0]) throw new Error(`No session here starts with ${id}. skiller sessions lists yours.`);
  return found[0];
}
