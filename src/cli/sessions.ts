// `skiller sessions` and `skiller session`: the receipts, as a list and one in full.
import { sessionIdsFrom } from '../core/sessions.ts';
import { DEST_FOLDER } from '../engine/agents.ts';
import type { FollowedView, ReceiptDetail, ReceiptsView, SkillerApi } from '../engine/types.ts';
import { clock, COLUMNS, count, cut, dayOf, lastDays, nameOf, padEnd, plural, shortId, VIA, when, whyNot, width, wrap, type Paint } from './text.ts';

const LIST_SHOWN = 30;
/** A row: the id and the time (25 columns), the title and its gap, then the skills. */
const TITLE = 27;
const RIGHT = COLUMNS - 25 - TITLE - 2;

const plusMore = (names: string[], max: number): string => {
  for (let shown = names.length; shown > 1; shown--) {
    const more = names.length - shown;
    const text = `${names.slice(0, shown).join(', ')}${more ? ` +${more}` : ''}`;
    if (width(text) <= max) return text;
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
    const also = s.loaded.length ? `, ${s.loaded.length} loaded` : '';
    const right = missed.length ? `${paint.needs(`missed ${plusMore(missed, RIGHT - 'missed '.length - also.length)}`)}${also}`
      : s.loaded.length ? plusMore(s.loaded.map((l) => l.skill), RIGHT) : paint.quiet('no skill');
    out.push(`${paint.quiet(`${shortId(s.id)}  ${padEnd(when(s.startedAt, now), 13)}  `)}${padEnd(cut(s.title, TITLE), TITLE + 2)}${right}`);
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
      if (t.kind === 'load' && !loads.has(nameOf(t))) row(t.at, 'loaded', `${paint.strong(cut(nameOf(t), COLUMNS - GUTTER - 2 - VIA[t.via].length))}  ${paint.quiet(VIA[t.via])}`);
      if (t.kind === 'load') loads.add(nameOf(t));
      if (t.kind === 'unmet') {
        const [first = '', ...rest] = wrap(whyNot(t.ask, s), 0, COLUMNS - GUTTER);
        row(t.ask.at, 'missed', first, paint.needs);
        for (const l of rest) out.push(`${' '.repeat(GUTTER)}${l}`);
        out.push(`${' '.repeat(GUTTER)}${quote(`"${cut(t.ask.quote, COLUMNS - GUTTER - 2)}"`)}`);
      }
    }
  }
  return out;
}

/** Links a skill where the session's agent looks: only for a path and a name a shell reads as they are. */
function linkCommand(skill: string, agent: ReceiptDetail['agent'], source: string | undefined): string | null {
  const command = `ln -s ${source ?? ''} ~/${DEST_FOLDER[agent]}/${skill}`;
  return source && /^~?\/[\w./@-]+$/.test(source) && /^[\w.-]+$/.test(skill) && command.length <= COLUMNS - 6 ? command : null;
}

/** The one thing to do about what this session shows, or nothing: a miss first, then a skipped step, then a skill nobody checked. */
function nextOf(s: ReceiptDetail, { paint, run, folderOf }: { paint: Paint; run: string; folderOf: (skill: string) => string | undefined }): string[] {
  if (s.unmet.length) {
    const ask = s.unmet.find((u) => u.fix === 'install');
    // The others say it beside the miss: type its command.
    if (!ask) return [];
    const link = linkCommand(ask.skill, s.agent, folderOf(ask.skill));
    return link ? [`Next  ${paint.strong(link)}`] : wrap(`Next  In the app: Skills, ${ask.skill}, Installs, ${s.agentLabel}.`);
  }
  const skipped = s.followed.find((f) => f.steps.some((x) => x.result === 'skipped'));
  if (skipped) return followedNext(skipped, { loaded: s.loaded, id: s.id, paint, run });
  const unchecked = s.loaded.find((l) => l.yours && !s.followed.some((f) => f.skill === l.skill && answered(f)));
  return unchecked ? [`Next  ${paint.strong(`${run} followed ${unchecked.skill} --session ${shortId(s.id)}`)}  ${paint.quiet('(asks your agent)')}`] : [];
}

/** `folderOf`: where a skill of yours is, with `~` for home. */
export function renderSession(s: ReceiptDetail, { paint, run, now, folderOf = () => undefined }: { paint: Paint; run: string; now: Date; folderOf?: (skill: string) => string | undefined }): string {
  const out = [paint.strong(cut(s.title, COLUMNS))];
  out.push(paint.quiet(cut([s.agentLabel, s.project, when(s.startedAt, now), plural(s.prompts, 'prompt'),
    s.startedBy === 'agent' ? 'started by an agent' : '', s.offered === null ? '' : `shown ${plural(s.offered, 'skill')}`].filter(Boolean).join(' · '), COLUMNS)));
  out.push('', ...timeline(s, paint));
  if (!s.loaded.length && !s.unmet.length) out.push('', 'No skill loaded.');
  for (const f of s.followed) if (answered(f)) out.push('', ...followedLines(f, paint));
  const next = nextOf(s, { paint, run, folderOf });
  if (next.length) out.push('', ...next);
  return out.join('\n');
}

/** There is an answer, also one that nothing in the skill came up. */
const answered = (f: FollowedView): boolean => f.status === 'done' || f.steps.length > 0;

/** What to do with an answer: how to fix what was skipped, and the picture of it. Nothing for one with nothing in it. */
export function followedNext(f: FollowedView, { loaded, paint, run, id }: { loaded: ReceiptDetail['loaded']; id: string; paint: Paint; run: string }): string[] {
  const skipped = f.steps.filter((s) => s.result === 'skipped').length;
  if (!skipped && !f.steps.every((s) => s.result === 'done')) return [];
  if (!f.steps.length) return [];
  // The app edits the skills in your home: a project's, a plugin's or one an agent ships is changed where it lives.
  const home = loaded.some((l) => l.skill === f.skill && l.yours && !l.from);
  const fix = f.skillChanged ? 'Its text has changed since: your next session shows if that helped.'
    : `Make ${skipped === 1 ? 'that step' : 'those steps'} harder to miss in its SKILL.md.${home ? ' In the app, this session has "Make the skill clearer": your agent proposes the edit.' : ''}`;
  return [
    ...(skipped ? wrap(`Fix   ${fix}`, 6) : []),
    `${skipped ? 'Share' : 'Next '} ${paint.strong(`${run} card --followed ${f.skill} --session ${shortId(id)}`)}`,
  ];
}

/** What an agent said about one skill: the score, then each instruction, the skipped ones first. */
export function followedLines(f: FollowedView, paint: Paint): string[] {
  const of = (result: string): typeof f.steps => f.steps.filter((s) => s.result === result);
  const [done, skipped, unclear] = [of('done'), of('skipped'), of('unclear')];
  const out = !f.steps.length ? [`${paint.strong(cut(f.skill, 30))}: Nothing in this skill came up in that session.`]
    : [`${paint.strong(`${cut(f.skill, 30)}: ${done.length} of ${plural(f.steps.length, 'instruction')} done`)}${skipped.length ? paint.needs(`, ${skipped.length} skipped`) : ''}${unclear.length ? `, ${unclear.length} unclear` : ''}`];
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
