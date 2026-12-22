import { useEffect, useMemo, useRef, useState } from 'react';
import type { FollowedStep, FollowedView, ReceiptDetail, ReceiptRow } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import type { SkillSelect } from '../../shell/nav.logic.ts';
import { Button, ChatIcon, DrawerClose, ProposeDialog, Skeleton, Working, cx, drawerClass, errorText, useDrawerFocus, useExitGhost, usePoll } from '../../ui/index.ts';
import { Blocked, REDACTED } from './Review.tsx';
import { askFix, dayLabel, fixGoal, foldTimeline, followCard, followedCounts, followedOf, isHomeSkill, lasted, loadLine, orderSteps, rowMeta, timeOf, viaWords, whose, type SkillNow, type TimelineItem } from './sessions.logic.ts';

/** One session: whether it followed the skills it loaded, what happened in order, and what the agent was shown. */
export function SessionDrawer({ id, row, reader, skills, onClose, onSkill, onAgentSettings, onChecked }: {
  id: string;
  /** The list's row for it: the header shows at once, before the log is read again. */
  row: ReceiptRow | undefined;
  reader: string | null; skills: ReadonlyMap<string, SkillNow>;
  onClose: () => void; onSkill: (select: SkillSelect) => void; onAgentSettings: () => void;
  /** A check began or ended here: the list's row says so too, also when the drawer was closed meanwhile. */
  onChecked: () => void;
}) {
  const drawer = useDrawerFocus();
  useExitGhost(drawer, ':scope > aside:not(.exit-out)');
  const { value: detail, error, set } = usePoll<ReceiptDetail>(() => bridge().api.receipt(id), (d) => d.followed.some((f) => f.status === 'running'), 700);
  const s = detail ?? row;
  const checks = detail?.followed.map((f) => `${f.skill}:${f.status}`).join();
  const had = useRef<string>(undefined);
  useEffect(() => {
    if (had.current !== undefined && had.current !== checks) onChecked();
    had.current = checks;
  }, [checks, onChecked]);
  const [now] = useState(() => new Date());
  const when = s ? [dayLabel(s.startedAt, now), timeOf(s.startedAt)].filter(Boolean).join(' ') : '';
  return (
    <aside ref={drawer} tabIndex={-1} className={cx(drawerClass('w-[clamp(400px,36%,520px)]'), 'bg-panel outline-none [scrollbar-gutter:stable]')} aria-label="Session detail">
      <div className="drag h-10 shrink-0" />
      <div className="space-y-7 px-6 pb-12">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="selectable line-clamp-2 text-[15px] leading-[22px] font-semibold tracking-tight text-bone" title={s?.title}>{s?.title ?? 'Session'}</h2>
            {s ? <p className="mt-1 text-xs leading-[18px] text-grave tabular-nums" title={s.cwd ?? undefined}>{[rowMeta(s), when, lasted(s.startedAt, s.endedAt)].filter(Boolean).join(' · ')}</p> : null}
          </div>
          <DrawerClose onClose={onClose} />
        </header>
        {error ? <p role="alert" className="text-[13px] text-blood-hot">{error}</p> : null}
        {!detail && !error ? <div role="status" aria-label="Reading the session" className="space-y-6"><Skeleton lines={2} /><Skeleton lines={5} /></div> : null}
        {detail ? (
          <>
            <Skills detail={detail} reader={reader} skills={skills} onDetail={(d) => { set(d); onChecked(); }} onSkill={onSkill} onAgentSettings={onAgentSettings} />
            <Timeline detail={detail} />
            <Shown detail={detail} />
          </>
        ) : null}
      </div>
    </aside>
  );
}

const HEAD = 'text-sm font-semibold text-bone';

/** The skills it loaded, each with "Did it follow it?", and the ones you asked for and never got. */
function Skills({ detail, reader, skills, onDetail, onSkill, onAgentSettings }: {
  detail: ReceiptDetail; reader: string | null; skills: ReadonlyMap<string, SkillNow>;
  onDetail: (d: ReceiptDetail) => void; onSkill: (select: SkillSelect) => void; onAgentSettings: () => void;
}) {
  const yours = detail.loaded.filter((l) => l.yours || isHomeSkill(l, skills));
  const tools = detail.loaded.filter((l) => !yours.includes(l));
  const unchecked = yours.filter((l) => !followedOf(detail, l.skill)?.steps.length);
  if (detail.loaded.length + detail.unmet.length === 0) return <p className="text-[13px] text-grave" data-testid="session-no-skill">No skill loaded.</p>;
  return (
    <section aria-label="Skills" className="space-y-3">
      {yours.length ? (
        <div>
          <h3 className={HEAD}>{yours.length === 1 ? 'Did it follow the skill?' : 'Did it follow its skills?'}</h3>
          {unchecked.length && !detail.followBlocked ? <p className="mt-1 text-xs leading-[18px] text-grave" data-testid="follow-says">{reader ?? 'Your agent'} reads the session on your own account. {REDACTED}</p> : null}
        </div>
      ) : null}
      {detail.followBlocked && unchecked.length ? <Blocked text={detail.followBlocked} onAgentSettings={onAgentSettings} /> : null}
      {yours.map((l) => <Loaded key={l.skill} detail={detail} load={l} home={isHomeSkill(l, skills)} first={l === unchecked[0] && unchecked.length === yours.length} reader={reader} onDetail={onDetail} onSkill={onSkill} />)}
      {detail.unmet.map((u) => {
        const now = skills.get(u.skill);
        const { why, fix } = now ? askFix(u, detail, now) : { why: 'You no longer have it.', fix: null };
        return (
          <div key={u.skill} className="flex items-center gap-3 rounded-xl border border-line px-4 py-3" data-testid="session-ask">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] leading-5 font-medium text-bone">{u.skill}</span>
              <span className="block text-xs leading-[18px] text-grave"><span className="text-blood-hot">Asked for, not loaded.</span>{why ? ` ${why}` : ''}</span>
            </span>
            {fix ? <Button size="sm" onClick={() => onSkill(fix.select)}>{fix.label}</Button> : null}
          </div>
        );
      })}
      {tools.length ? <p className="text-xs text-grave">Also loaded: {tools.map((t) => t.skill).join(', ')}</p> : null}
    </section>
  );
}

/** One loaded skill: how it got in, Check, the agent at work, then what it did, skipped, or left unclear. */
function Loaded({ detail, load, home, first, reader, onDetail, onSkill }: {
  detail: ReceiptDetail; load: ReceiptRow['loaded'][number];
  /** It is the one in Skills, so its name opens there. A project's own skill, or a plugin's, isn't. */
  home: boolean;
  /** Nothing is checked here yet, and this is the first to check: its button is the drawer's one action. */
  first: boolean;
  reader: string | null; onDetail: (d: ReceiptDetail) => void; onSkill: (select: SkillSelect) => void;
}) {
  const api = bridge().api;
  const [error, setError] = useState<string>();
  const [fixing, setFixing] = useState(false);
  const f = followedOf(detail, load.skill);
  const card = followCard(f, { home, blocked: detail.followBlocked !== null });
  const it = { id: detail.id, skill: load.skill };
  const failed = (e: unknown) => setError(errorText(e));
  const check = () => { setError(undefined); api.checkFollowed(it).then(onDetail, failed); };
  const cancel = () => { void api.cancelSessionReview(it).then(() => api.receipt(detail.id)).then(onDetail, failed); };
  return (
    <div className="overflow-hidden rounded-xl border border-line" data-testid="session-skill" data-skill={load.skill}>
      <div className="flex min-h-14 items-center gap-3 px-4 py-2.5">
        <span className="min-w-0 flex-1">
          {home ? <button type="button" className="no-drag block max-w-full truncate text-left text-[13px] leading-6 font-medium text-bone underline-offset-2 hover:underline" onClick={() => onSkill({ name: load.skill })}>{load.skill}</button>
            : <span className="block truncate text-[13px] leading-6 font-medium text-bone">{load.skill}</span>}
          <span className="block text-xs leading-[18px] text-grave tabular-nums">{f && card.answered ? <><Counts followed={f} />{whose(load) ? ` · ${whose(load) ?? ''}` : null}</> : loadLine(load)}</span>
        </span>
        {card.running ? <Button size="sm" tone="ghost" onClick={cancel}>Cancel</Button>
          : card.action === 'fix' ? <Button size="sm" onClick={() => setFixing(true)}>Fix the skill</Button>
          : card.action === 'check' ? <Button size="sm" tone={first ? 'primary' : 'handle'} onClick={check} aria-label={`Check ${load.skill}`}>Check</Button> : null}
      </div>
      {card.running && f ? <div className="border-t border-line px-4 py-3" data-testid="follow-running"><Working className="text-[13px]" since={Date.parse(f.at)}>{f.judge || reader || 'Your agent'} is reading the session…</Working></div> : null}
      {card.trouble ? <Note tone={card.trouble.failed ? 'blood' : undefined} testid={card.trouble.failed ? 'follow-failed' : 'follow-cancelled'}>{card.trouble.text}</Note> : null}
      {error ? <Note tone="blood" testid="follow-error">{error}</Note> : null}
      {f && card.answered ? (
        <ul className="divide-y divide-line border-t border-line" aria-label={`What it did of ${load.skill}`}>
          {orderSteps(f.steps).map((s, i) => <Step key={i} step={s} />)}
        </ul>
      ) : null}
      {card.note ? (
        <div className="flex min-h-9 items-center gap-3 border-t border-line py-1 pr-2 pl-4">
          <p className="min-w-0 flex-1 text-xs leading-[18px] text-grave" data-testid="follow-note">{card.note}</p>
          {card.again ? <Button size="sm" tone="ghost" onClick={check} aria-label={`Check ${load.skill} again`}>Check again</Button> : null}
        </div>
      ) : null}
      {fixing && f ? <ProposeDialog skill={load.skill} goal={fixGoal(f.steps)} onClose={() => setFixing(false)} onStarted={() => onSkill({ name: load.skill, tab: 'check' })} /> : null}
    </div>
  );
}

const Note = ({ children, tone, testid }: { children: string; tone?: 'blood' | undefined; testid: string }) => (
  <p role={tone ? 'alert' : undefined} data-testid={testid} className={cx('border-t border-line px-4 py-2.5 text-xs', tone ? 'text-blood-hot' : 'text-grave')}>{children}</p>
);

const Counts = ({ followed }: { followed: FollowedView }) => (
  <span data-testid="follow-counts">
    {followedCounts(followed.steps).map((c, i) => <span key={c.result}>{i ? ' · ' : ''}<span className={c.result === 'skipped' ? 'font-medium text-blood-hot' : c.result === 'done' ? 'text-fog' : undefined}>{c.text}</span></span>)}
    {followed.steps.length === 0 ? 'No steps to check' : null}
  </span>
);

const MARK = {
  done: { glyph: '✓', look: 'border-line-strong bg-ink-hot text-bone', text: 'text-fog' },
  skipped: { glyph: '✗', look: 'border-blood/50 bg-blood-soft text-blood-hot', text: 'text-bone' },
  unclear: { glyph: '?', look: 'border-line text-grave', text: 'text-grave' },
} as const;

/** One instruction and whether the session did it; a click shows why, and the line of the session that says so. */
function Step({ step }: { step: FollowedStep }) {
  const [open, setOpen] = useState(false);
  const more = Boolean(step.evidence ?? step.why);
  const m = MARK[step.result];
  return (
    <li data-testid="follow-step" data-result={step.result}>
      <button type="button" disabled={!more} aria-expanded={more ? open : undefined} onClick={() => setOpen(!open)}
        className="no-drag flex w-full items-start gap-3 px-4 py-2 text-left text-[13px] leading-5 enabled:hover:bg-ink disabled:cursor-default">
        <span aria-hidden className={cx('grid size-5 shrink-0 place-items-center rounded-full border text-[11px] leading-none font-semibold', m.look)}>{m.glyph}</span>
        <span className={cx('min-w-0 flex-1', m.text)}><span className="sr-only">{step.result}: </span>{step.instruction}</span>
        {more ? <ChatIcon name="chevron" size={12} className={cx('mt-1 shrink-0 text-grave transition-transform duration-150', open && 'rotate-90')} /> : null}
      </button>
      {open ? (
        <div className="selectable rise-in mr-4 mb-3 ml-12 space-y-1.5 text-xs leading-[18px] break-words">
          {step.why ? <p className="text-fog">{step.why}</p> : null}
          {step.evidence ? <blockquote className="border-l border-line-strong pl-3 text-grave">“{step.evidence}”</blockquote> : null}
        </div>
      ) : null}
    </li>
  );
}

/** What happened, in order: your prompts cut to a few lines, each load, and each ask that went nowhere. */
function Timeline({ detail }: { detail: ReceiptDetail }) {
  const [unfolded, setUnfolded] = useState<ReadonlySet<number>>(new Set());
  const rows = useMemo(() => foldTimeline(detail.timeline), [detail.timeline]);
  if (rows.length === 0) return null;
  return (
    <section aria-label="Timeline">
      <h3 className={cx(HEAD, 'mb-3')}>What happened</h3>
      <ol>
        {rows.map((r, i) => r.kind === 'item' ? <Moment key={r.index} item={r.item} last={i === rows.length - 1} />
          : unfolded.has(i) ? r.items.map((x, j) => <Moment key={x.index} item={x.item} last={i === rows.length - 1 && j === r.items.length - 1} />)
          : (
            <Line key={`more-${i}`} last={i === rows.length - 1} dot="border border-grave">
              <button type="button" className="no-drag min-h-6 text-xs text-grave hover:text-bone" onClick={() => setUnfolded(new Set([...unfolded, i]))}>{r.items.length} more prompts</button>
            </Line>
          ))}
      </ol>
    </section>
  );
}

function Line({ children, dot, last }: { children: React.ReactNode; dot: string; last: boolean }) {
  return (
    <li className={cx('relative flex gap-3 pb-3 pl-0.5', !last && 'before:absolute before:top-[19px] before:-bottom-1 before:left-[5px] before:w-px before:bg-line-strong')}>
      <span aria-hidden className={cx('relative mt-[9px] size-1.5 shrink-0 rounded-full', dot)} />
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

function Moment({ item, last }: { item: TimelineItem; last: boolean }) {
  const [whole, setWhole] = useState(false);
  if (item.kind === 'prompt') {
    return (
      <Line last={last} dot="bg-grave">
        <button type="button" className={cx('no-drag selectable -my-0.5 py-0.5 text-left text-[13px] leading-5 break-words whitespace-pre-wrap text-fog hover:text-bone', !whole && 'line-clamp-3')} aria-expanded={whole} onClick={() => setWhole(!whole)} data-testid="moment-prompt">{item.text}</button>
      </Line>
    );
  }
  if (item.kind === 'load') {
    return <Line last={last} dot="bg-bone"><p className="text-[13px] leading-6 text-bone" data-testid="moment-load"><span className="font-medium">{item.skill}</span> loaded <span className="text-grave">· {viaWords(item.via)}</span></p></Line>;
  }
  return <Line last={last} dot="bg-blood"><p className="text-[13px] leading-6 text-blood-hot" data-testid="moment-ask"><span className="font-medium">{item.ask.skill}</span> asked for, not loaded</p></Line>;
}

/** The skills the agent was shown, folded: yours first, then the ones that came with a tool. */
function Shown({ detail }: { detail: ReceiptDetail }) {
  if (detail.offeredSkills === null) return <p className="text-xs text-grave" data-testid="session-shown">This log doesn’t say which skills it was shown.</p>;
  const yours = detail.offeredSkills.filter((s) => s.yours);
  const tools = detail.offeredSkills.length - yours.length;
  return (
    <details data-testid="session-shown">
      <summary className="disclose no-drag inline-flex min-h-7 cursor-pointer items-center text-xs font-medium text-fog hover:text-bone">It was shown {detail.offeredSkills.length} {detail.offeredSkills.length === 1 ? 'skill' : 'skills'}</summary>
      <p className="selectable mt-2 text-xs leading-5 text-grave">{yours.map((s) => s.name).join(', ')}{tools ? `${yours.length ? ', and ' : ''}${tools} that came with a tool` : ''}</p>
    </details>
  );
}
