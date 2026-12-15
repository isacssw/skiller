import { useEffect, useMemo, useState } from 'react';
import type { ActionView, EditProposalView, Plan } from '../../../src/engine/types.ts';
import { bridge } from '../bridge.ts';
import { Button } from './Button.tsx';
import { Dialog } from './Dialog.tsx';
import { errorText } from './error.ts';
import { FileDiffs } from './FileDiffs.tsx';
import { diffCount, diffLines } from './diff.logic.ts';
import { Eyebrow, Tile } from './Tile.tsx';
import { approveBlock, canApprove, latestStep, proposalBusy, proposalLine, workingSince, BACK_TO_RESULT } from './edit-proposal.logic.ts';
import { ChatLog, ChatRows } from './chat/ChatLog.tsx';
import { Composer } from './chat/Composer.tsx';
import { ChatIcon } from './chat/ChatIcon.tsx';
import { Clock, CLOCK_AFTER, ToolList, WorkingLine } from './chat/WorkLog.tsx';
import { chatRows, withoutFences, workedLine, type ChatRow } from './chat/chat.logic.ts';
import { cx } from './cx.ts';
import { SkillsTouch, StateMark } from './StateMark.tsx';
import { IMPROVE_GOAL } from './check.logic.ts';

/**
 * Ask the agent to improve a skill: say the goal. The agent starts read-only on a copy; `onStarted` gets the proposal
 * while it works.
 */
export function ProposeDialog({ skill, runId, goal: initialGoal, fix, onClose, onStarted }: {
  skill: string; runId?: string | undefined; goal?: string; fix?: boolean; onClose: () => void; onStarted: (p: EditProposalView) => void;
}) {
  const [goal, setGoal] = useState(initialGoal ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const api = bridge().api;
  const start = () => {
    setBusy(true);
    setError(undefined);
    const fromCheck = fix && !runId;
    const fallback = fromCheck ? IMPROVE_GOAL : 'Improve the skill using the failed tasks from this test.';
    api.proposeEdit({ skill, goal: goal.trim() || fallback, ...(runId ? { runId } : {}), ...(fromCheck ? { fromCheck } : {}) })
      .then((p) => { onClose(); onStarted(p); }, (e: unknown) => { setError(errorText(e)); setBusy(false); });
  };
  return (
    <Dialog label={fix ? 'Fix it' : 'Ask the agent'} onClose={onClose}>
      <h2 className="text-lg font-semibold">{fix ? `Fix ${skill}` : `Ask the agent to improve ${skill}`}</h2>
      <p className="mt-1 text-sm text-fog">It reads a copy of the skill{runId ? ' and the run\'s failed tries' : ''} and proposes a new version. You see the diff first.</p>
      <div className="mt-4 text-xs text-fog">
        <p>What should it do better?{fix ? ' (optional)' : null}</p>
        {/* The chat's composer, without its arrow: the dialog's own button sends. Enter sends too. */}
        <Composer label="Goal" value={goal} onChange={setGoal} button={false} allowEmpty={fix} autoFocus className="pt-1 [&_.chat-input]:min-h-[60px]"
          placeholder="Say to write the failing test before the fix." busy={busy || !skill} onSend={start} />
      </div>
      {error ? <p role="alert" className="mt-3 text-xs font-medium text-blood-hot">{error}</p> : null}
      <div className="mt-5 flex justify-end gap-3">
        <Button tone="ghost" onClick={onClose}>Cancel</Button>
        <Button tone="primary" disabled={busy || !skill || (!fix && !goal.trim())} onClick={start}>{busy ? 'Starting…' : fix ? 'Propose a fix' : 'Ask the agent'}</Button>
      </div>
    </Dialog>
  );
}

/**
 * The agent's proposal in the skill's drawer: its progress (a clock and its latest step), why, the files it changes,
 * and Review, which opens the diff in a wide view with Approve and apply. Once applied, Undo sits right here.
 */
export function ProposalPanel({ initial, onApplied, onUndo, onGone, onStatus, onRun, revision, retest }: {
  /** `onApplied` gets the action once it is applied; Undo for it sits in this panel, so no toast repeats it. */
  initial: EditProposalView; onApplied: (a: ActionView) => void; onUndo: (actionId: string) => void; onGone: () => void;
  /** Where the proposal is, each time that changes: the drawer widens while one is open. */
  onStatus?: (status: EditProposalView['status']) => void;
  /** Opens the run the proposal was asked from: "← Back to the result" shows when it is given and the run is there. */
  onRun?: ((runId: string) => void) | undefined;
  /** Changes when the skill changes (after Apply or Undo): the panel reads the proposal again. */
  revision?: string;
  retest?: 'ready' | 'busy' | undefined;
}) {
  const [view, setView] = useState(initial);
  const [error, setError] = useState<string>();
  const [asking, setAsking] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [applied, setApplied] = useState<string>();
  const [message, setMessage] = useState('');
  const [tick, setTick] = useState(0);
  const [whole, setWhole] = useState(false);
  // "Why, in full" shows only when the folded line really cuts the text off, measured at the drawer's width.
  const [whyEl, setWhyEl] = useState<HTMLParagraphElement | null>(null);
  const [clamped, setClamped] = useState(false);
  useEffect(() => {
    if (!whyEl || whole) return;
    const measure = () => setClamped(whyEl.scrollHeight > whyEl.clientHeight + 1);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(whyEl);
    return () => seen.disconnect();
  }, [whyEl, whole, view.why]);
  const [changed, setChanged] = useState(false);
  const api = bridge().api;
  const id = initial.id;
  const status = view.status;
  useEffect(() => { onStatus?.(status); }, [onStatus, status]);
  // Asked from a run: the link back to its result shows once the run is there.
  const runId = initial.runId;
  const [runThere, setRunThere] = useState(false);
  const back = onRun !== undefined;
  useEffect(() => {
    if (!runId || !back) return;
    let stopped = false;
    api.run(runId).then(() => { if (!stopped) setRunThere(true); }, () => {});
    return () => { stopped = true; };
  }, [api, runId, back]);
  // The diff is read against the skill on disk, so it empties once applied: what the agent changed is kept from before.
  const [kept, setKept] = useState(initial.files);
  useEffect(() => { if (view.files.length > 0) setKept(view.files); }, [view.files]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      api.proposal(id).then((v) => {
        if (stopped) return;
        setView(v);
        if (proposalBusy(v)) timer = setTimeout(read, 400);
      }, (e: unknown) => { if (!stopped) setError(errorText(e)); });
    };
    read();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [api, id, tick, revision]);

  const working = proposalBusy(view);
  const work = working ? undefined : lastWork(view.agent);
  const fileCounts = useMemo(
    () => view.files.map((f) => ({ file: f, count: f.binary ? null : diffCount(diffLines(f.before ?? '', f.after ?? '')) })),
    [view.files],
  );

  const act = (p: Promise<EditProposalView>, after?: (v: EditProposalView) => void) => {
    setError(undefined);
    p.then((v) => { setView(v); after?.(v); setTick((t) => t + 1); }, (e: unknown) => setError(errorText(e)));
  };
  const reject = () => act(api.discardProposal(id), onGone);
  const a = view.agent;
  const step = working ? latestStep(a) : null;
  const tone = view.status === 'failed' || view.stale ? 'border-l-4 border-blood pl-2 text-bone' : 'text-fog';
  const undoId = view.status === 'applied' ? applied : undefined;
  // Once applied, the proposal folds away behind one toggle: what stays is that it was applied, and Undo.
  const folded = view.status === 'applied' && !changed;
  return (
    <Tile className="space-y-3 px-4 py-3 text-xs" role="region" aria-label="Agent's proposal" data-testid="edit-proposal" data-status={view.status}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {runId && runThere && onRun ? (
            <button type="button" className="no-drag mb-1 font-medium text-fog hover:text-bone" onClick={() => onRun(runId)} data-testid="proposal-run">{BACK_TO_RESULT}</button>
          ) : null}
          <Eyebrow className="mb-0.5 flex items-center gap-2">
            <span>The agent's edit{view.runId && !runThere ? ' · from a run' : ''}</span>
            {view.status === 'applied' ? <StateMark state="applied" /> : null}
          </Eyebrow>
          {folded ? null : <p className="text-bone">{view.goal}</p>}
        </div>
        {/* Ready, the review's Reject discards it: one way out, one click away. */}
        {view.status === 'applied' ? <Button size="sm" tone="ghost" onClick={onGone}>Close</Button> : !canApprove(view) || working ? <Button size="sm" tone="ghost" onClick={reject}>Discard</Button> : null}
      </div>
      {/* Its tools and reply as it works; once done, they fold under the why (one line: "Worked for 8s · 2 tools"). */}
      {working ? <LiveTurn agent={a} /> : null}
      {undoId ? null : <div className={tone} data-testid="proposal-line" role={view.status === 'failed' ? 'alert' : undefined}>
        {working ? (
          <WorkingLine since={workingSince(view)} testid="proposal-working" title={step ?? undefined}>
            <span data-testid="proposal-clock">Working<Clock since={workingSince(view)} after={CLOCK_AFTER} prefix=" for " /></span>
          </WorkingLine>
        ) : null}
        {proposalLine(view)}
        {a.link ? <> <a href={a.link} target="_blank" rel="noreferrer" className="font-medium text-bone underline underline-offset-2" data-testid="thread-link">Open in T3 Code ↗</a></> : null}
      </div>}
      {view.why && view.status !== 'failed' && !folded ? (
        <div>
          {/* The agent's reasoning reads whole up to three lines; only a longer one folds. */}
          <p ref={setWhyEl} className={cx('selectable whitespace-pre-wrap text-fog', !whole && 'line-clamp-3')} data-testid="proposal-why">{view.why}</p>
          {/* One fold for the rest: the agent's work ("Worked for 8s · 1 tool") opens to its tools and the why in full. */}
          {work ? (
            <button type="button" className="chat-fold-button no-drag mt-1" aria-expanded={whole} onClick={() => setWhole(!whole)} data-testid="proposal-worked">
              <ChatIcon name="chevron" size={12} className="chat-chevron" />
              <span className="tabular-nums">{workedLine(work.tools, work.seconds)}</span>
            </button>
          ) : whole || clamped ? <button type="button" className="no-drag mt-1 inline-flex min-h-6 items-center font-medium text-fog hover:text-bone" aria-expanded={whole} onClick={() => setWhole(!whole)}>{whole ? 'Less' : 'Why, in full'}</button> : null}
          {work && whole ? <div className="chat-fold-list"><ToolList tools={work.tools} /></div> : null}
        </div>
      ) : null}
      {view.status === 'applied' && changed && kept.length > 0 ? <FileDiffs diffs={kept} label="What the agent changed" fold /> : null}
      {fileCounts.length > 0 && view.status !== 'failed' && view.status !== 'applied' ? (
        <ul className="space-y-0.5 text-fog" aria-label="Files it changes">
          {fileCounts.map(({ file: f, count: n }) => (
            <li key={f.path} title={f.change}><span className="text-bone">{f.path}</span>{n ? <span className="tabular-nums"> <span className="text-up">+{n.added}</span> <span className="text-blood-hot">−{n.removed}</span></span> : ` · ${f.change}`}</li>
          ))}
        </ul>
      ) : null}
      {/* The mark above says it is in your skills; this row says what's next, with Undo beside it. */}
      {view.status === 'applied' ? (
        <div className={cx('flex items-center gap-2', retest && 'justify-end')} data-testid="proposal-applied">
          {retest ? null : <span className="mr-auto text-fog" data-testid="proposal-next">Next: Re-check.</span>}
          {undoId ? <Button size="sm" onClick={() => { setApplied(undefined); onUndo(undoId); }}>Undo</Button> : null}
        </div>
      ) : null}
      {view.status === 'applied' ? (
        <button type="button" className="no-drag font-medium text-fog hover:text-bone" aria-expanded={changed} onClick={() => setChanged(!changed)} data-testid="show-changed">
          {changed ? 'Hide what the agent changed' : 'Show what the agent changed'}
        </button>
      ) : null}
      {error ? <p role="alert" className="font-medium text-blood-hot">{error}</p> : null}
      {asking && !working ? (
        <Composer label="Ask again" placeholder="Keep it shorter; don't touch the steps." value={message} onChange={setMessage} autoFocus
          onSend={() => { if (message.trim()) act(api.askProposal({ id, message: message.trim() }), () => { setAsking(false); setMessage(''); }); }}>
          <button type="button" className="no-drag text-grave hover:text-bone" onClick={() => setAsking(false)}>Cancel</button>
        </Composer>
      ) : !working && view.status !== 'applied' && view.status !== 'discarded' ? (
        // Review shows once there is an edit to review: never a greyed-out primary while the agent works.
        <div className="flex justify-end gap-2">
          <Button size="sm" onClick={() => setAsking(true)}>Ask again</Button>
          {canApprove(view) ? <Button size="sm" tone="primary" className="rise-in" onClick={() => setReviewing(true)}>Review the edit</Button> : null}
        </div>
      ) : null}
      {reviewing ? (
        <ProposalReview view={view} retest={retest} onClose={() => setReviewing(false)} onReject={() => { setReviewing(false); reject(); }}
          onApplied={(action) => { setApplied(action.canUndo ? action.id : undefined); onApplied(action); setTick((t) => t + 1); }} />
      ) : null}
    </Tile>
  );
}

const AGENT_SAYS = { you: () => null, agent: (t: string) => withoutFences(t) || null };

/** The latest turn's finished work (its tools and how long), for the fold under the why. */
const lastWork = (a: EditProposalView['agent']): Extract<ChatRow, { kind: 'work' }> | undefined => {
  const turn = a.entries.at(-1)?.runId;
  return chatRows(a.entries.filter((e) => e.runId === turn), null, AGENT_SAYS).find((r): r is Extract<ChatRow, { kind: 'work' }> => r.kind === 'work');
};

/** The agent's turn as it happens: the tools it uses (the open one shining) and its reply as it writes it. */
function LiveTurn({ agent: a }: { agent: EditProposalView['agent'] }) {
  const turn = a.entries.at(-1)?.runId;
  const rows = chatRows(a.entries.filter((e) => e.runId === turn), a.live, AGENT_SAYS);
  if (rows.length === 0) return null;
  return (
    <ChatLog label="What the agent is doing" className="-mx-1 [&_.chat-col]:max-w-none [&_.chat-col]:py-0 [&_.chat-scroll]:max-h-60" testid="proposal-live">
      <ChatRows rows={rows} />
    </ChatLog>
  );
}

/**
 * The proposed edit in most of the window: why, then only the changed lines with a little context (the rest folded),
 * wrapped. A bar that stays in view holds Reject and Approve and apply: that click is the only thing that writes.
 */
function ProposalReview({ view, retest, onClose, onReject, onApplied }: {
  view: EditProposalView; retest?: 'ready' | 'busy' | undefined; onClose: () => void; onReject: () => void; onApplied: (a: ActionView) => void;
}) {
  const [plan, setPlan] = useState<Plan>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const api = bridge().api;
  useEffect(() => { api.planProposal(view.id).then(setPlan, (e: unknown) => setError(errorText(e))); }, [api, view.id]);
  const block = approveBlock({ plan, error, busy });
  const fileCounts = useMemo(
    () => (view.files.length > 1 ? view.files.map((f) => ({ file: f, count: f.binary ? null : diffCount(diffLines(f.before ?? '', f.after ?? '')) })) : []),
    [view.files],
  );
  const apply = () => {
    if (!plan) return;
    setBusy(true);
    setError(undefined);
    api.applyPlan(plan.id).then((a) => { onApplied(a); onClose(); }, (e: unknown) => { setError(errorText(e)); setBusy(false); });
  };
  return (
    <Dialog label="Review the agent's edit" onClose={onClose} full>
      {/* The dialog's own padding leaves 7rem of the window: the body scrolls, the bar under it stays. */}
      <div className="flex max-h-[calc(100vh-7rem)] flex-col" data-testid="proposal-review">
        <div className="-mx-6 -mt-1 flex shrink-0 items-start justify-between gap-4 border-b border-line px-6 pb-4">
          <div className="min-w-0">
            <h2 className="text-[15px] leading-[22px] font-semibold">The agent's edit to {view.skill}</h2>
            <p className="selectable mt-1 max-w-[90ch] text-xs text-grave" data-testid="review-goal">“{view.goal}”</p>
            {/* Several files: each with its count, before the first diff. One file says it on its own diff. */}
            {fileCounts.length > 1 ? <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[12px] text-fog tabular-nums">
              {fileCounts.map(({ file: f, count: n }) => (
                <span key={f.path}>{f.path}{n ? <> <span className="text-up">+{n.added}</span> <span className="text-blood-hot">−{n.removed}</span></> : null}</span>
              ))}
            </p> : null}
          </div>
          <Button size="sm" tone="ghost" onClick={onClose}>Close</Button>
        </div>
        <div className="-mx-6 min-h-0 flex-1 overflow-auto px-6 pt-4 pb-4" data-testid="review-body">
          {view.why ? <p className="selectable max-w-[90ch] whitespace-pre-wrap text-sm text-fog" data-testid="review-why">{view.why}</p> : null}
          <div className="mt-5"><FileDiffs diffs={view.files} label="Proposed changes" fold /></div>
        </div>
        <div className="-mx-6 -mb-6 flex shrink-0 items-center gap-3 rounded-b-2xl border-t border-line bg-void/40 px-6 py-3">
          {error ? <p role="alert" className="mr-auto text-xs font-medium text-blood-hot">{error}</p>
            : block ? <p className="mr-auto text-xs text-grave" data-testid="approve-note">{block}</p> : retest === 'busy' ? <p className="mr-auto text-xs text-grave">Wait for the quick test to finish.</p> : <SkillsTouch writes className="mr-auto" />}
          <Button tone="ghost" disabled={busy} onClick={onReject}>Reject</Button>
          <Button tone="primary" disabled={!plan || busy || retest === 'busy' || block !== null} onClick={apply} data-testid="approve-apply">{busy ? 'Applying…' : retest ? 'Apply & re-test' : 'Approve and apply'}</Button>
        </div>
      </div>
    </Dialog>
  );
}
