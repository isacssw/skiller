// `skiller` and `skiller week`: what your skills did in the last days, from the logs alone. `weekView` gathers it from
// the engine and is what --json prints; `renderWeek` is the same thing in a screenful.
import type { ReceiptRow, SkillerApi, UnmetAsk } from '../engine/types.ts';
import { LOOK_BACK_DAYS } from './sessions.ts';
import { COLUMNS, count, cut, dayOf, lastDays, nameList, nameOf, padEnd, plural, shortId, WHY, wrap, type Paint } from './text.ts';

type WeekSkill = { skill: string; /** Sessions that loaded it, by who started them. */ you: number; agents: number; /** Yours, not one an agent ships with. */ yours: boolean; /** A project's or a plugin's, not the one of that name in your home. */ from?: 'project' | 'plugin' };
type WeekAsk = UnmetAsk & { session: string; project: string | null; /** Sessions this skill was asked for and never loaded in. */ sessions: number };

export type WeekView = {
  days: number;
  /** The agents whose logs were read. None: no logs. */
  read: string[];
  sessions: { yours: number; agents: number; withSkill: number };
  /** Every skill a session loaded, most used first. */
  loaded: WeekSkill[];
  /** Skills you named that the session never loaded, newest first, each skill once. */
  unmet: WeekAsk[];
  /** Your skills. `asked` load only when you name them, so they are never in `quiet`. */
  skills: { total: number; asked: number };
  /** Your automatic skills that no session loaded. */
  quiet: string[];
  /** When a skill nothing loaded in these days last did, as far as Skiller remembers. */
  older: Record<string, string>;
  /** What the newest skill list costs every session, and the part that is yours. About: characters / 4. */
  listing: { skills: number; chars: number; aboutTokens: number; yours: number; yourChars: number; yourAboutTokens: number } | null;
  /** One thing worth doing next. */
  next: { command: string; why: string };
};

/** The usual rule of thumb for English text; the report says "about". */
const aboutTokens = (chars: number): number => Math.round(chars / 4);

export async function weekView(engine: Pick<SkillerApi, 'receipts' | 'usage' | 'library'>, days: number): Promise<WeekView> {
  const [{ sessions, totals }, usage, library] = await Promise.all([engine.receipts({ days }), engine.usage({ days }), engine.library()]);
  // Yours come from the receipts, which also know a project's own skills; your agents' only from the counts, which hold
  // the skills in your home and the ones your agents ship.
  const rows = new Map<string, WeekSkill>();
  const mine = new Set(library.map((s) => s.name));
  for (const s of sessions) {
    for (const { skill, yours, from } of s.loaded) {
      const apart = from === 'project' || (from === 'plugin' && mine.has(skill)) ? from : undefined;
      const key = `${apart ?? ''}:${skill}`;
      const row = rows.get(key) ?? { skill, you: 0, agents: 0, yours, ...(apart ? { from: apart } : {}) };
      rows.set(key, { ...row, you: row.you + 1 });
    }
  }
  for (const [skill, u] of Object.entries(usage.skills)) {
    const agents = u.uses - u.byYou;
    if (agents > 0) rows.set(`:${skill}`, { ...rows.get(`:${skill}`) ?? { skill, you: 0, yours: mine.has(skill) }, agents });
  }
  const loaded = [...rows.values()].toSorted((a, b) => b.you - a.you || b.agents - a.agents || a.skill.localeCompare(b.skill));

  const unmet = new Map<string, WeekAsk>();
  for (const s of sessions) {
    for (const skill of new Set(s.unmet.map((u) => u.skill))) {
      const known = unmet.get(skill);
      const ask = s.unmet.find((u) => u.skill === skill);
      if (known) known.sessions++;
      else if (ask) unmet.set(skill, { ...ask, session: s.id, project: s.project, sessions: 1 });
    }
  }
  const used = new Set(loaded.filter((s) => !s.from).map((s) => s.skill));
  const { listing } = totals;
  const view: Omit<WeekView, 'next'> = {
    days,
    read: usage.sources.filter((s) => s.sessions > 0).map((s) => s.label),
    sessions: { yours: totals.yours, agents: totals.agents, withSkill: totals.withSkill },
    loaded,
    unmet: [...unmet.values()],
    skills: { total: totals.skills, asked: library.filter((s) => s.loading === 'asked').length },
    quiet: library.filter((s) => s.loading === 'automatic' && !used.has(s.name) && !unmet.has(s.name)).map((s) => s.name),
    older: usage.older,
    listing: listing && { ...listing, aboutTokens: aboutTokens(listing.chars), yourAboutTokens: aboutTokens(listing.yourChars) },
  };
  return { ...view, next: nextStep(view, sessions) };
}

/** The one thing to do next: look at a miss, check the skill you lean on most, or ask what should have loaded. */
function nextStep(view: Omit<WeekView, 'next'>, sessions: ReceiptRow[]): WeekView['next'] {
  const ask = view.unmet[0];
  // One of your home: it is there to check against, and `followed` finds the last session of yours that loaded it.
  const top = view.loaded.find((s) => s.yours && s.you > 0 && !s.from);
  if (view.sessions.yours + view.sessions.agents === 0) return view.days < 30 ? { command: 'week --days 30', why: 'look further back' } : { command: 'scan', why: 'the skills on this computer' };
  if (ask) return { command: `session ${shortId(ask.session)}`, why: `where ${ask.skill} was asked for` };
  // Past that month the step has to name the session.
  const last = top && sessions.find((x) => x.loaded.some((l) => l.skill === top.skill && !l.from));
  if (top) return { command: `followed ${top.skill}${last && view.days > LOOK_BACK_DAYS ? ` --session ${shortId(last.id)}` : ''}`, why: 'did it follow the skill? (asks your agent)' };
  return view.sessions.yours ? { command: 'review', why: 'which prompts should have loaded a skill? (asks your agent)' } : { command: 'week --days 30', why: 'look further back' };
}

/** An estimate, said like one: 6,331 is about 6,300. */
const round = (n: number): number => (n < 100 ? n : n < 1000 ? Math.round(n / 10) * 10 : Math.round(n / 100) * 100);

const SKILLS_SHOWN = 6;
const ASKS_SHOWN = 3;

/** `run`: what to type for another command (`skiller`, `npx …`). */
export function renderWeek(view: WeekView, { paint, run, here }: { paint: Paint; run: string; here: string }): string {
  const { sessions, loaded, unmet, quiet, listing, skills } = view;
  const out: string[] = [];
  const next = `Next  ${paint.strong(`${run} ${view.next.command}`)}  ${paint.quiet(view.next.why)}`;

  if (sessions.yours + sessions.agents === 0) {
    out.push(paint.strong(`No Claude Code or Codex sessions on ${here} in ${lastDays(view.days)}.`));
    out.push(...wrap(skills.total
      ? `You have ${plural(skills.total, 'skill')}. Skiller reads the logs those two agents keep, so what they load shows here after your next session.`
      : `No skills of yours yet either. A skill is a folder with a SKILL.md in ~/.claude/skills or ~/.agents/skills.`));
    return [...out, '', next].join('\n');
  }

  out.push(sessions.yours
    ? paint.strong(`${count(sessions.withSkill)} of your ${plural(sessions.yours, 'session')} used a skill in ${lastDays(view.days)}.`)
    : paint.strong(`You started no sessions in ${lastDays(view.days)}.`));
  if (sessions.agents) out.push(paint.quiet(`Your agents started ${count(sessions.agents)} more by themselves.`));

  if (loaded.length) {
    const rows = loaded.slice(0, SKILLS_SHOWN);
    const name = Math.min(44, Math.max(22, ...rows.map((r) => nameOf(r).length + 4)));
    const number = (n: number, wide: number): string => (n ? count(n) : '-').padStart(wide);
    out.push('', `${padEnd('Loaded, in how many sessions', name + 6)}${paint.quiet('  yours   your agents\'')}`);
    for (const r of rows) out.push(`  ${padEnd(cut(nameOf(r), name - 2), name)}${' '.repeat(4)}${number(r.you, 7)}${number(r.agents, 15)}`);
    if (loaded.length > rows.length) out.push(paint.quiet(`  and ${count(loaded.length - rows.length)} more`));
  }

  if (unmet.length) {
    out.push('', paint.needs('You asked for it by name, and it never loaded'));
    for (const u of unmet.slice(0, ASKS_SHOWN)) {
      const times = u.sessions > 1 ? ` (${u.sessions} sessions)` : '';
      out.push(`  ${padEnd(u.skill, 22)}  ${WHY[u.why]}${times}`);
      out.push(`  ${paint.quiet(`"${cut(u.quote, COLUMNS - 6)}"`)}`);
    }
    if (unmet.length > ASKS_SHOWN) out.push(paint.quiet(`  and ${count(unmet.length - ASKS_SHOWN)} more`));
  }

  if (quiet.length) {
    out.push('', `${plural(quiet.length, 'skill')} of yours could load by ${quiet.length === 1 ? 'itself' : 'themselves'} and didn't`, ...nameList(quiet.map((q) => (view.older[q] ? `${q} (last ${dayOf(view.older[q])})` : q)), 2).map(paint.quiet));
  }

  if (listing) {
    const mine = listing.yours ? `, about ${count(round(listing.yourAboutTokens))} of them yours` : '';
    out.push('', ...wrap(`Each session lists ${plural(listing.skills, 'skill')}: about ${count(round(listing.aboutTokens))} tokens${mine}.`));
  }
  return [...out, '', next].join('\n');
}
