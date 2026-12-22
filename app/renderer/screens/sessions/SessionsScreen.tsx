import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ScanResult } from '../../../../src/core/types.ts';
import type { ReceiptRow, ReceiptsView, SkillLoading } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import type { SkillSelect } from '../../shell/nav.logic.ts';
import { Button, LiveDot, PageHeader, Segmented, Skeleton, WORDS, arrowFocus, behindDrawer, cx, errorText, escapeClosesDrawer, loadedBy, usePoll } from '../../ui/index.ts';
import { NeedsALook } from './NeedsALook.tsx';
import { FindMissed, ReviewStatus } from './Review.tsx';
import { SessionDrawer } from './SessionDrawer.tsx';
import { agentsLine, answer, byDay, chips, firstToCheck, loadLine, newestOnly, openMisses, openRepeats, readerName, reviewSays, rowCheck, rowMeta, timeOf, unmetLooks, type Days, type SkillNow } from './sessions.logic.ts';

/** The last answer per window: coming back shows it at once, and it is read again behind it. */
const seen = new Map<Days, ReceiptsView>();
/** The window you picked, kept while the app is open. */
let pickedDays: Days = 7;

/** As wide as Skills' list, so the two places line up. */
const WIDTH = 'max-w-[80rem]';
/** Rows shown before "Show more": a month of sessions doesn't draw at once. */
const PAGE = 60;

/** Sessions: whether your agents used your skills, what needs a look, and each session you started. */
export function SessionsScreen({ scan, logs, onSkill, onNewSkill, onAgentSettings, onSay }: {
  scan: ScanResult;
  /** Whether Claude Code or Codex keeps session logs here at all; undefined until it is known. */
  logs: boolean | undefined;
  onSkill: (select: SkillSelect) => void; onNewSkill: (start: { name: string; description: string }) => void;
  onAgentSettings: () => void; onSay: (text: string) => void;
}) {
  const api = bridge().api;
  const [days, setDays] = useState<Days>(pickedDays);
  const [view, setView] = useState<ReceiptsView | undefined>(() => seen.get(pickedDays));
  /** When the list was read: what Today and Yesterday mean in it. */
  const [readAt, setReadAt] = useState(() => new Date());
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState<string>();
  const [shown, setShown] = useState(PAGE);
  const [loading, setLoading] = useState<ReadonlyMap<string, SkillLoading>>(new Map());
  const [reader, setReader] = useState<string | null>(null);
  const review = usePoll(() => api.sessionReview(), (v) => v.status === 'running', 700);
  /** Why the last try didn't start. Read again with it: "one is going" means there is one to show. */
  const [refused, setRefused] = useState<string>();
  const { reload: readReview } = review;
  const onRefused = (why: string | undefined) => { setRefused(why); if (why) readReview(); };
  const reviewing = review.value?.status === 'running';
  useEffect(() => { if (reviewing) setRefused(undefined); }, [reviewing]);

  // Reads overlap (another window picked, back to the app, a check that ended): only the last one asked for is shown,
  // so a slow read of 7 days never lands on the 30 you are looking at.
  const [ticket] = useState(newestOnly);
  const read = useCallback(() => {
    const newest = ticket();
    api.receipts({ days }).then((v) => { seen.set(days, v); if (newest()) { setView(v); setReadAt(new Date()); setError(undefined); } }, (e: unknown) => { if (newest()) setError(errorText(e)); });
  }, [api, days, ticket]);
  useEffect(() => { read(); return () => { ticket(); }; }, [read, scan, ticket]);
  // A session goes on while Skiller is in the background: coming back to the window reads the logs again.
  useEffect(() => {
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, [read]);
  // A check goes on after its drawer is closed: its row says when it is done.
  const checking = view?.sessions.some((r) => r.checked?.some((c) => c.going)) ?? false;
  useEffect(() => {
    if (!checking) return;
    const t = setInterval(read, 2000);
    return () => clearInterval(t);
  }, [checking, read]);
  useEffect(() => { void api.library().then((l) => setLoading(new Map(l.map((s) => [s.name, s.loading]))), () => {}); }, [api, scan]);
  useEffect(() => { void api.agentSettings().then((s) => setReader(readerName(s)), () => {}); }, [api]);

  const pick = (d: Days) => { pickedDays = d; setDays(d); setView(seen.get(d)); setShown(PAGE); };
  const skills = useMemo(() => new Map(scan.skills.filter((s) => !s.builtIn).map((s): [string, SkillNow] => [s.name, { loading: loading.get(s.name) ?? 'automatic', agents: loadedBy(s, scan.locations) }])), [scan, loading]);
  const looks = useMemo(() => (view ? unmetLooks(view.sessions, skills) : []), [view, skills]);
  const misses = review.value ? openMisses(review.value) : [];
  const repeats = review.value ? openRepeats(review.value, skills) : [];
  const groups = useMemo(() => byDay(view?.sessions.slice(0, shown) ?? [], readAt), [view, shown, readAt]);
  const said = view ? answer(view.totals) : null;
  const lead = view ? firstToCheck(view.sessions) : null;

  // The drawer: Escape closes it wherever focus is, and focus goes back to its row.
  const lastOpen = useRef<string>(undefined);
  useEffect(() => {
    const row = lastOpen.current;
    lastOpen.current = open;
    if (!open) {
      const active = document.activeElement;
      if (row && (!active || active === document.body || !active.isConnected)) document.querySelector<HTMLElement>(`[data-session="${CSS.escape(row)}"]`)?.focus();
      return;
    }
    const onKey = (e: KeyboardEvent) => { if (escapeClosesDrawer(e)) setOpen(undefined); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const more = view ? view.sessions.length - shown : 0;
  return (
    <div className="relative flex h-full overflow-hidden">
      <section className={cx('@container flex min-w-0 flex-1 flex-col overflow-auto pb-12', WIDTH, open ? behindDrawer : 'mx-auto')} aria-label="Sessions">
        <PageHeader wrap title="Sessions" summary={null}>
          {view && view.sessions.length > 0 ? <FindMissed review={review.value} reader={reader} onReview={review.set} onAgentSettings={onAgentSettings} onRefused={onRefused} /> : null}
          {logs === false && !said ? null : <Segmented label="Window" value={days === 30 ? '30' : '7'} onChange={(v) => pick(v === '30' ? 30 : 7)} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }]} />}
        </PageHeader>
        <div className="space-y-8 px-8">
          {error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : null}
          {!view && !error ? <ListLoading /> : null}
          {view && said ? (
            <div>
              <p className="text-[22px] leading-7 font-semibold tracking-[-0.015em] text-fog tabular-nums" data-testid="sessions-answer"><span className="text-bone">{said.strong}</span> {said.rest}</p>
              {agentsLine(view.totals.agents) ? <p className="mt-1 text-[13px] text-grave tabular-nums" data-testid="sessions-agents">{agentsLine(view.totals.agents)}</p> : null}
              {lead ? <p className="mt-3 flex items-center gap-3 text-[13px] text-fog" data-testid="sessions-lead">Did your agent follow the skill? <Button size="sm" onClick={() => setOpen(lead)}>Open the latest</Button></p> : null}
            </div>
          ) : null}
          {view && !said ? <Empty days={days} logs={logs} agents={view.totals.agents} onMonth={() => pick(30)} /> : null}
          {view && (looks.length + misses.length + repeats.length > 0 || (said && review.value && (refused || reviewSays(review.value)))) ? (
            <div className="space-y-3">
              {looks.length + misses.length + repeats.length > 0 ? <NeedsALook looks={looks} misses={misses} repeats={repeats} onOpen={setOpen} onSkill={onSkill} onNewSkill={onNewSkill} onReview={review.set} onSay={onSay} /> : null}
              {said && review.value ? <ReviewStatus review={review.value} refused={refused} reader={reader} onReview={review.set} onAgentSettings={onAgentSettings} onRefused={onRefused} /> : null}
            </div>
          ) : null}
          {groups.length ? (
            <div className="space-y-6" role="group" aria-label="Your sessions" onKeyDown={(e) => arrowFocus(e, '[data-session]')}>
              {groups.map((g) => (
                <section key={g.label} aria-label={g.label}>
                  <h2 className="mb-1 text-xs font-medium text-grave">{g.label}</h2>
                  <ul className="-mx-3">{g.rows.map((r) => <Row key={r.id} row={r} on={r.id === open} onOpen={setOpen} />)}</ul>
                </section>
              ))}
              {more > 0 ? <Button tone="ghost" size="sm" onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(more, PAGE)} more</Button> : null}
            </div>
          ) : null}
        </div>
      </section>
      {open ? <SessionDrawer key={open} id={open} row={view?.sessions.find((r) => r.id === open)} reader={reader} skills={skills} onClose={() => setOpen(undefined)} onSkill={onSkill} onAgentSettings={onAgentSettings} onChecked={read} /> : null}
    </div>
  );
}

const CHIP = 'inline-flex h-6 max-w-44 items-center truncate rounded-md border px-2 text-xs';

/** One session: when, what you asked, where, and its skills. One with no skill is just quieter on the right. */
function Row({ row, on, onOpen }: { row: ReceiptRow; on: boolean; onOpen: (id: string) => void }) {
  const c = chips(row.loaded);
  const check = rowCheck(row);
  return (
    <li>
      <button type="button" data-session={row.id} aria-current={on || undefined} onClick={() => onOpen(row.id)}
        className={cx('no-drag relative flex w-full items-center gap-4 rounded-lg px-3 py-2 text-left transition-colors', on ? 'bg-ink before:absolute before:inset-y-2.5 before:left-0 before:w-0.5 before:rounded-full before:bg-bone' : 'hover:bg-ink/70')}>
        <span className="w-16 shrink-0 text-xs text-grave tabular-nums @max-[34rem]:hidden">{timeOf(row.startedAt)}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] leading-5 font-medium text-bone" title={row.title}>{row.title}</span>
          <span className="block truncate text-xs leading-[18px] text-grave">{rowMeta(row)}</span>
        </span>
        <span className="flex max-w-[55%] shrink-0 flex-wrap items-center justify-end gap-1.5" data-testid="session-skills">
          {row.unmet.map((u) => <span key={`ask-${u.skill}`} className={cx(CHIP, 'border-transparent bg-blood-soft text-blood-hot')} title={`You asked for ${u.skill}. It never loaded.`} data-testid="session-unmet">{u.skill} not loaded</span>)}
          {c.shown.map((l) => <span key={l.skill} className={cx(CHIP, 'border-line', l.yours ? 'text-fog' : 'text-grave')} title={loadLine(l)}>{l.skill}</span>)}
          {c.more ? <span className="text-xs text-grave tabular-nums">+{c.more}</span> : null}
          {check?.going ? <span className="inline-flex items-center gap-1.5 text-xs text-grave" data-testid="session-checking"><LiveDot />checking</span>
            : check ? <span className={cx(CHIP, 'border-transparent bg-blood-soft text-blood-hot tabular-nums')} title={check.title} data-testid="session-skipped">{check.text}</span> : null}
        </span>
      </button>
    </li>
  );
}

function Empty({ days, logs, agents, onMonth }: { days: Days; logs: boolean | undefined; agents: number; onMonth: () => void }) {
  return (
    <div className="rise-in" data-testid="sessions-empty">
      <p className="text-[13px] text-fog">{logs === false ? 'No sessions yet.' : `No sessions${agents ? ' of yours' : ''} in the last ${days} days.`}</p>
      {logs === false ? <p className="mt-1 text-[13px] text-grave">Skiller reads the logs Claude Code and Codex keep on {WORDS.here}. They stay here.</p> : null}
      {logs !== false && days === 7 ? <Button className="mt-4" onClick={onMonth}>Show 30 days</Button> : null}
    </div>
  );
}

const ListLoading = () => (
  <div role="status" aria-label="Reading your sessions" data-testid="sessions-loading">
    <Skeleton className="w-72 [&_.skeleton]:h-6" />
    <Skeleton className="mt-10 w-12" />
    {[0, 1, 2, 3, 4].map((i) => <div key={i} className="flex items-center gap-4 py-3"><Skeleton className="w-10" /><span className="flex-1"><Skeleton className={i % 2 ? 'w-1/3' : 'w-1/2'} /><Skeleton className="mt-2 w-32" /></span><Skeleton className="w-16" /></div>)}
  </div>
);

/** Sessions before the first scan lands: the same frame, in skeleton. */
export const SessionsLoading = () => (
  <section className={cx('h-full', WIDTH)} aria-label="Sessions">
    <PageHeader title="Sessions" summary={null} />
    <div className="px-8"><ListLoading /></div>
  </section>
);
