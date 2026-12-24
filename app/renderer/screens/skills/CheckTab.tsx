import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ActionView, CheckCompareView, CheckPick, CheckPrompt, CheckResultView, CheckView, EditProposalView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Button, Count, useLanded, cx, errorText, Input, LiveDot, Popover, ProposalPanel, ProposeDialog, Skeleton, Toggle, ToolRow, Working, timeline } from '../../ui/index.ts';
import { CHECK_NAME, PROMPT_KIND, answerMeta, blankPrompts, canImprove, capLine, compareSetup, delta, groupScore, headline, outcome, pickWord, progress, runMeta, score } from '../../ui/index.ts';

const TONE = { right: 'text-bone', wrong: 'text-blood-hot', quiet: 'text-grave' } as const;

/** The last view of each skill's check: a tab opened again shows it at once, never a "Reading…" flash. */
const seen = new Map<string, CheckView>();
const starting = new Map<string, AbortController>();

export function CheckTab({ name, editable, onApplied, onUndo, onProposal, onAgentSettings, revision, fixRun, onRun, onLive, quiet = false, asked = false }: {
  name: string;
  /** The agent never picks it, you name it: whether it does is no question, so one sentence stands in for the prompts. A fix to review still shows here. */
  asked?: boolean;
  /** The work test below is the job in front of you: an idle quick test folds to its heading and score, one click to open. */
  quiet?: boolean;
  /** Whether an agent is at work here (drafting, a run, a compare): the drawer marks the tab. */
  onLive?: ((live: boolean) => void) | undefined;
  editable: boolean;
  /** Asks for Fix it on a run (a level 2 result, here or from Tests): a new object each time it is asked. */
  fixRun?: { runId: string } | undefined;
  onRun: (id: string) => void;
  onApplied: (a: ActionView, undoHere?: boolean) => void; onUndo: (actionId: string) => void;
  onProposal: (status: EditProposalView['status']) => void;
  /** Settings › Agent, when no agent can run the check here. */
  onAgentSettings: () => void;
  /** The skill's revision: changes after an edit is applied or undone, so the check is read again. */
  revision: string;
}) {
  const api = bridge().api;
  const [view, setShown] = useState<CheckView | undefined>(() => seen.get(name));
  const setView = useCallback((v: CheckView) => { seen.set(v.skill, v); setShown(v); }, []);
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<CheckPrompt[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [fix, setFix] = useState<{ runId?: string } | null>(fixRun ? { runId: fixRun.runId } : null);
  useEffect(() => { if (fixRun) setFix({ runId: fixRun.runId }); }, [fixRun]);
  const fixRunId = fixRun?.runId;
  const [proposal, setProposal] = useState<EditProposalView>();
  const [proposalStatus, setProposalStatus] = useState<EditProposalView['status']>();
  const statusChanged = useCallback((status: EditProposalView['status']) => { setProposalStatus(status); onProposal(status); }, [onProposal]);
  const [busy, setBusy] = useState(false);
  // A new score can offer another fix while the previous edit still offers Undo.
  const [checkedAfter, setCheckedAfter] = useState<number | null>(null);
  // With your other skills installed beside it: off until you tick it, then as the last run had it.
  const [others, setOthers] = useState<boolean | null>(null);
  const [comparing, setComparing] = useState<string | null>(null);
  // Folded by the work test: opened by hand, it stays open.
  const [unfolded, setUnfolded] = useState(false);
  // "Should leave it alone" all right: one row until opened.
  const [aloneOpen, setAloneOpen] = useState(false);

  const live = view?.drafting?.status === 'drafting' || view?.latest?.status === 'running' || (view?.compares.some((c) => c.status === 'running') ?? false);
  useEffect(() => { onLive?.(live); }, [live, onLive]);
  useEffect(() => () => onLive?.(false), [onLive]);
  const read = useCallback(() => { api.check(name).then((v) => { setView(v); setError(undefined); }, (e: unknown) => setError(errorText(e))); }, [api, name, setView]);
  useEffect(read, [read, revision]);
  // A new score, or a run starting: tell the Skills list, so its row matches this tab at once.
  const scoreKey = view ? `${view.last?.id ?? ''}|${view.latest?.status ?? ''}` : undefined;
  const runningNow = view?.latest?.status === 'running';
  const prevScoreKey = useRef(scoreKey);
  useEffect(() => {
    if (scoreKey === undefined) return;
    if (prevScoreKey.current === undefined) {
      prevScoreKey.current = scoreKey;
      if (!runningNow) return;
    } else if (prevScoreKey.current === scoreKey) {
      return;
    }
    prevScoreKey.current = scoreKey;
    window.dispatchEvent(new Event('skiller-check'));
  }, [scoreKey, runningNow]);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(read, 700);
    return () => clearInterval(t);
  }, [live, read]);
  useEffect(() => {
    if (!editable) return;
    let stopped = false;
    api.skillProposals(name).then((list) => {
      const p = list.find((x) => x.status !== 'applied' && (!fixRunId || x.runId === fixRunId));
      if (!stopped && p) setProposal((current) => current ?? p);
    }, () => {});
    return () => { stopped = true; };
  }, [api, name, editable, fixRunId]);

  const act = (p: Promise<CheckView>, after?: () => void) => {
    setBusy(true);
    setError(undefined);
    p.then((v) => { setView(v); after?.(); }, (e: unknown) => setError(errorText(e))).finally(() => setBusy(false));
  };
  const withOthers = others ?? (view?.last?.others ?? 0) > 0;
  const run = async (): Promise<CheckView> => {
    if (starting.has(name)) return api.check(name);
    const controller = new AbortController();
    starting.set(name, controller);
    try {
      let next = await api.check(name);
      if (next.blocked || next.latest?.status === 'running') return next;
      if (!next.prompts.length) {
        if (next.draftBlocked) return next;
        next = await api.draftCheck(name);
        setView(next);
        while (!controller.signal.aborted && next.drafting?.status === 'drafting') {
          await new Promise((resolve) => setTimeout(resolve, 700));
          next = await api.check(name);
        }
      }
      if (controller.signal.aborted || !next.prompts.length || next.blocked) return next;
      return await api.runCheck(name, { others: withOthers });
    } finally {
      starting.delete(name);
    }
  };
  const test = () => act(run());
  const cancel = () => {
    starting.get(name)?.abort();
    act(api.cancelCheck(name));
  };
  const compare = (prompt: string) => { setComparing(prompt); act(api.compareAnswers({ skill: name, prompt, others: withOthers })); };
  const pick = (prompt: string, p: CheckPick) => act(api.pickAnswer({ skill: name, prompt, pick: p }));
  // The cut plays once, when a run you watched here lands its score; reopening the tab shows it still.
  const landedNow = useLanded(view?.latest?.status === 'running' ? view.latest.id : undefined, view?.last?.id);
  if (!view) return error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : <div role="status" aria-label="Reading the check" className="space-y-3"><Skeleton className="w-40" /><Skeleton lines={3} /></div>;

  const shown = view.latest?.status === 'running' ? view.latest : view.last;
  const resultOf = (p: CheckPrompt): CheckResultView | undefined => shown?.results.find((r) => r.prompt === p.id && r.text === p.text);
  const d = delta(view.before, view.last);
  const drafting = view.drafting?.status === 'drafting';
  const running = view.latest?.status === 'running';
  const none = view.prompts.length === 0 && !editing;
  const compareOf = (p: CheckPrompt): CheckCompareView | undefined => view.compares.find((c) => c.prompt === p.id && c.text === p.text);
  const fixPending = !!proposal && (checkedAfter === null || (view.last?.number ?? 0) <= checkedAfter);
  const canFix = canImprove(view, editable) && !view.edited && !fixPending;
  // One primary on the tab: an open edit (Review the edit) or the prompt form (Save prompts) owns it, then Fix it, then the run.
  const runTone = proposal || editing ? 'handle' : 'primary';
  const cap = `≤ $${view.limits.spendUsd}`;
  // What the check does, on the heading's hover: the cap is on Test it's.
  const about = `Each request goes to ${view.agent ?? 'your agent'} in a sandbox with only this skill (or your others too). ✓ when it uses the skill for a request it's for, or leaves it alone for one that isn't. It tests the pick, not the answer.`;
  // An edit on its way or waiting for review: Review the edit is the one next step. Only the misses it answers stay,
  // right under it, every row shut; Re-check and the prompt options wait until it is applied or discarded.
  const editWaits = !!proposal && (proposalStatus === undefined || proposalStatus === 'drafting' || proposalStatus === 'ready');
  const folded = quiet && !unfolded && !live && !proposal && !editing && !fix && !busy;

  const fixDialog = fix && editable ? (
    <ProposeDialog skill={name} fix runId={fix.runId}
      onClose={() => setFix(null)} onStarted={(p) => { setCheckedAfter(null); setProposal(p); }} />
  ) : null;
  const proposalPanel = proposal ? (
    <ProposalPanel
      key={proposal.id}
      initial={proposal}
      revision={revision}
      retest={asked ? undefined : busy || running || drafting ? 'busy' : 'ready'}
      onRun={onRun}
      onStatus={statusChanged}
      onApplied={(a) => {
        onApplied(a, a.failed === 0);
        if (a.failed) return;
        setCheckedAfter(view.last?.number ?? 0);
        if (!asked) test();
      }}
      onUndo={(id) => { setCheckedAfter(null); onUndo(id); }}
      onGone={() => { setProposal(undefined); setProposalStatus(undefined); onProposal('discarded'); }}
    />
  ) : null;

  if (asked) {
    return (
      <div className="space-y-4" data-testid="check-asked" role="region" aria-label="Quick test">
        <p className="text-[13px] leading-5 text-fog">It loads only when you type its name. Here you can test the work it does.</p>
        {fixDialog}
        {proposalPanel}
      </div>
    );
  }

  if (folded) {
    // One line: the question and where it stands. A click opens it whole.
    return (
      <div data-testid="check" role="region" aria-label="Quick test" data-folded>
        <button type="button" className="no-drag group flex min-h-8 w-full items-center gap-2 text-left" aria-expanded={false} onClick={() => setUnfolded(true)} data-testid="check-unfold" title={about}>
          <ChevronMark />
          <h3 className="text-sm font-semibold text-fog group-hover:text-bone">{CHECK_NAME}</h3>
          <span className="ml-auto text-xs text-grave tabular-nums" data-testid="check-folded-score">
            {view.last ? <><span className={cx('font-semibold', headline(view.last).complete ? 'text-fog' : 'text-blood-hot')}>{headline(view.last).text}</span>{headline(view.last).complete ? ' right' : ''}</> : 'Not tested'}
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="check" role="region" aria-label="Quick test">
      <div className="flex items-center gap-1.5">
        {quiet ? (
          <button type="button" className="no-drag group flex min-h-8 items-center gap-2 text-left" aria-expanded onClick={() => setUnfolded(false)} title={about}>
            <ChevronMark open />
            <h3 className="text-sm font-semibold text-bone">{CHECK_NAME}</h3>
          </button>
        ) : <h3 className="text-sm font-semibold text-bone" title={about} data-testid="check-about">{CHECK_NAME}</h3>}
      </div>

      {view.last && !running ? (
        // The score is the hero: the number, its change and Fix it. Each half's count heads its list below; the agent, setup and cost are on hover.
        <div key={view.last.id} className={cx('cut rounded-xl border border-line bg-void/40 px-4 py-4', !landedNow && 'rise-in')} data-cut={landedNow || undefined}
          data-tone={view.last.right < view.last.total || !headline(view.last).complete ? 'miss' : 'pass'} data-testid="check-result" title={runMeta(view.last)}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="cut-part flex items-baseline gap-x-2.5">
              {d && view.before ? <span className="text-2xl leading-none font-semibold tracking-tight tabular-nums text-grave" data-testid="check-before">{score(view.before)} →</span> : null}
              <span className="relative">
                <span className={cx('leading-none font-semibold tracking-tight tabular-nums', headline(view.last).complete ? 'text-[40px] text-bone' : 'text-2xl text-blood-hot')} data-testid="check-score">
                  {headline(view.last).complete ? <><Count value={view.last.right} enter={landedNow} from={d && view.before ? view.before.right : 0} />/{view.last.total}</> : headline(view.last).text}
                </span>
                {headline(view.last).complete && view.last.right < view.last.total ? <span aria-hidden className="nick absolute inset-x-0 -bottom-1.5" /> : null}
              </span>
              {headline(view.last).complete ? <span className="text-[13px] text-fog">right</span> : null}
            </div>
            {d && view.before ? (
              <span style={{ '--d': '90ms' }} className={cx('cut-part rounded-full border px-2 py-0.5 text-xs font-semibold tabular-nums', d.tone === 'up' ? 'border-line-strong text-bone' : d.tone === 'down' ? 'border-blood/40 bg-blood-soft text-blood-hot' : 'border-line text-fog')} data-testid="check-delta" data-tone={d.tone}>vs last run {d.text}</span>
            ) : null}
            {canFix && !drafting ? <Button style={{ '--d': '160ms' }} className="cut-part ml-auto" tone={editing ? 'handle' : 'primary'} disabled={busy} onClick={() => setFix({})} data-testid="check-improve">Fix it</Button> : null}
          </div>
          {view.agentChanged ? <p className="mt-2 text-xs text-fog" data-testid="check-agent-changed">New agent or setup: a fresh baseline.</p> : null}
          {view.edited ? <p className="mt-2 border-l-4 border-blood pl-2 text-xs text-bone" data-testid="check-edited">Edited since. Re-check.</p> : null}
          {view.promptsChanged && !view.edited ? <p className="mt-2 text-xs text-fog" data-testid="check-prompts-changed">Prompts changed since this score.</p> : null}
        </div>
      ) : null}

      {running && view.latest ? (
        <div className="flex min-h-8 items-center gap-2" data-testid="check-running">
          <Working>Testing {name} · {progress(view.latest)}</Working>
          <Button size="sm" tone="ghost" className="ml-auto" onClick={cancel}>Cancel</Button>
        </div>
      ) : null}

      {view.latest?.status === 'cancelled' && !running ? <p className="text-xs text-fog" data-testid="check-cancelled">{view.last ? 'Last run cancelled · score from the one before' : 'Last run cancelled'}</p> : null}

      {none && !drafting ? (
        <div className="space-y-3" data-testid="check-empty">
          {view.drafting?.status === 'failed' ? <p role="alert" className="text-xs font-medium text-blood-hot" data-testid="check-draft-error">{view.drafting.error}</p> : null}
          {view.draftBlocked ?? view.blocked ? <Blocked text={view.draftBlocked ?? view.blocked ?? ''} onAgentSettings={onAgentSettings} /> : null}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button tone={runTone} disabled={busy || view.draftBlocked !== null || view.blocked !== null} onClick={test} title={capLine(view.limits)} data-testid="check-run">Test it · {cap}</Button>
            {view.draftBlocked ? <Button tone="ghost" disabled={busy} onClick={() => setEditing(blankPrompts())}>Write my own</Button> : null}
            <span className="self-center text-xs text-grave tabular-nums" data-testid="check-intro">6 requests · ~1 min</span>
          </div>
        </div>
      ) : null}

      {drafting ? (
        <div className="space-y-3" data-testid="check-drafting">
          <div className="flex min-h-8 items-center gap-2">
            <Working>{view.agent ?? 'Your agent'} is writing test requests…</Working>
            <Button size="sm" tone="ghost" className="ml-auto" onClick={cancel}>Cancel</Button>
          </div>
          {/* The six requests on their way: rows the size of the ones that replace them. */}
          {view.prompts.length === 0 ? (
            <ul aria-hidden className="divide-y divide-line rounded-xl border border-line">
              {[0, 1, 2].map((i) => <li key={i} className="flex items-center gap-3 px-3 py-2.5"><span className="size-5 shrink-0 rounded-full border border-line" /><Skeleton className={i === 1 ? 'w-1/2' : 'w-3/4'} /></li>)}
            </ul>
          ) : null}
        </div>
      ) : null}

      {fixDialog}
      {proposalPanel}

      {editing ? (
        <PromptEditor prompts={editing} onChange={setEditing} onCancel={() => setEditing(null)} busy={busy}
          onSave={(prompts) => act(api.saveCheckPrompts({ skill: name, prompts }), () => setEditing(null))} />
      ) : view.prompts.length > 0 ? (
        <div className="space-y-3">
          {[true, false].map((should) => {
            const list = view.prompts.filter((p) => p.should === should && (!editWaits || resultOf(p)?.right === false));
            if (list.length === 0) return null;
            const count = shown && !running ? groupScore(shown, should) : null;
            // Left alone every time: nothing to read, so one row ("Left it alone 3/3 ✓") that opens to the list.
            const allRight = !should && count !== null && list.every((p) => resultOf(p)?.right === true) && !list.some((p) => compareOf(p));
            const shut = allRight && !aloneOpen;
            const list_ = (
                <ul className={cx('divide-y divide-line overflow-hidden', allRight ? 'border-t border-line' : 'rounded-xl border border-line')} aria-label={should ? 'Should load it' : 'Shouldn\'t load it'}>
                  {list.map((p) => {
                    const r = resultOf(p);
                    const o = r ? outcome(r) : null;
                    const expanded = !editWaits && open === p.id && r !== undefined && r.events.length > 0;
                    const c = compareOf(p);
                    // A judgment of an earlier version says so: it isn't evidence about the skill as it is now.
                    const mark = c?.edited && c.pick ? { word: 'earlier version', tone: 'quiet' as const } : pickWord(c?.pick ?? null);
                    // Compare answers: a prompt that should load it, once the check has run on it.
                    const canCompare = should && r !== undefined && r.state !== 'queued' && r.state !== 'running' && !running && view.blocked === null;
                    return (
                      <li key={p.id} data-prompt={p.id} data-outcome={r?.state ?? 'none'} data-right={r?.right === null || r === undefined ? undefined : String(r.right)}>
                        <div className="flex items-stretch">
                          <button type="button" className="no-drag flex min-w-0 flex-1 items-start gap-3 px-3 py-2.5 text-left text-[13px] leading-5 transition-colors duration-150 hover:bg-ink disabled:cursor-default disabled:hover:bg-transparent" disabled={!r || r.events.length === 0}
                            aria-expanded={r && r.events.length > 0 ? open === p.id : undefined} onClick={() => setOpen(open === p.id ? null : p.id)}>
                            <Mark outcome={o} running={r?.state === 'running'} />
                            <span className="selectable min-w-0 flex-1 text-bone">“{p.text}”</span>
                            {mark ? <span className={cx('shrink-0 text-xs leading-5 font-medium', TONE[mark.tone])} data-testid="prompt-pick">{mark.word} ·</span> : null}
                            {o && o.tone !== 'right' ? <span key={o.word} className={cx('rise-in shrink-0 text-xs leading-5 font-medium', TONE[o.tone])} data-testid="prompt-outcome">{o.word}</span> : null}
                          </button>
                        </div>
                        {expanded ? (
                          <Transcript result={r}>
                            {canCompare ? (
                              <button type="button" className="no-drag ml-auto text-xs text-fog hover:text-bone" aria-expanded={comparing === p.id} data-testid="compare-open"
                                onClick={() => (c && comparing !== p.id ? setComparing(p.id) : comparing === p.id ? setComparing(null) : compare(p.id))}>
                                {c ? (comparing === p.id ? 'Hide answers' : 'Show answers') : 'Compare answers with and without it'}
                              </button>
                            ) : null}
                          </Transcript>
                        ) : null}
                        {c && !editWaits && (comparing === p.id || c.status === 'running') ? (
                          <Compare name={name} compare={c} busy={busy} limits={view.limits} onPick={(x) => pick(p.id, x)} onAgain={() => compare(p.id)} onCancel={cancel} />
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
            );
            if (allRight) {
              return (
                <div key={String(should)} className="overflow-hidden rounded-xl border border-line" data-testid="check-alone">
                  <button type="button" className="no-drag flex w-full items-center gap-3 px-3 py-2.5 text-left text-[13px] leading-5 transition-colors duration-150 hover:bg-ink" aria-expanded={!shut} onClick={() => setAloneOpen(!aloneOpen)}>
                    <Mark outcome={{ glyph: '✓', tone: 'right', word: '' }} running={false} />
                    <span className="flex-1 text-fog" data-testid="check-group">Left it alone <span className="text-fog tabular-nums" data-testid="check-group-score">{count.right}/{count.of}</span></span>
                    <ChevronMark open={!shut} />
                  </button>
                  {shut ? null : <div className="rise-in">{list_}</div>}
                </div>
              );
            }
            return (
              <div key={String(should)}>
                <div className="mb-1.5 flex items-baseline gap-2 text-xs font-medium text-grave" data-testid="check-group">{should ? PROMPT_KIND.should : PROMPT_KIND.shouldNot}{count ? <span className={cx('tabular-nums', count.right < count.of ? 'text-blood-hot' : 'text-fog')} data-testid="check-group-score">{count.right}/{count.of}</span> : null}</div>
                {list_}
              </div>
            );
          })}
        </div>
      ) : null}

      {error ? <p role="alert" className="text-xs font-medium text-blood-hot">{error}</p> : null}

      {view.prompts.length > 0 && !editing && !running && !drafting && !editWaits ? (
        <div className="space-y-2">
          {view.blocked ? <Blocked text={view.blocked} onAgentSettings={onAgentSettings} /> : null}
          <div className="flex flex-wrap items-center gap-2">
            {!view.last ? (
              <Button tone={runTone} disabled={busy || view.blocked !== null} onClick={test} title={capLine(view.limits)} data-testid="check-run">Test it · {cap}</Button>
            ) : (
              <Button tone={(view.edited || view.promptsChanged) && !canFix ? runTone : 'handle'} disabled={busy || view.blocked !== null} onClick={test} title={capLine(view.limits)} data-testid="check-rerun">Re-check</Button>
            )}
            {/* The rarer moves sit behind one named menu (the drawer's ⋯ is the skill's): edit the prompts, six more, and
                your other skills beside it. */}
            <Popover label="Prompt options" summary={<>Prompts<ChevronMark /></>} summaryClassName="h-8 gap-1.5 rounded-lg px-2.5 text-[13px] text-fog hover:bg-ink hover:text-bone" panelClassName="left-0 right-auto! w-60 space-y-1 [--origin:top_left]">
              <MenuButton disabled={busy} onClick={() => setEditing(view.prompts)}>Edit prompts</MenuButton>
              {/* After a score, six new prompts beside these: a re-check then tests more than the examples an edit came from. */}
              {view.last && view.prompts.length <= 6 ? <MenuButton disabled={busy || view.draftBlocked !== null} onClick={() => act(api.draftCheck(name, { fresh: true }))} title="Six new prompts beside these." testid="check-fresh">More prompts</MenuButton> : null}
              {view.othersAvailable > 0 ? (
                <div className="border-t border-line px-1 pt-2" data-testid="check-others">
                  <Toggle on={withOthers} onChange={setOthers}><span className="text-fog" title={`Your ${view.othersAvailable} other skills compete for the pick, as in real use.`}>With my other skills</span></Toggle>
                </div>
              ) : null}
            </Popover>
            {withOthers ? <span className="text-xs text-grave" data-testid="check-others-on">with my other skills</span> : null}
          </div>
          {view.drafting?.status === 'failed' ? <p role="alert" className="text-xs font-medium text-blood-hot" data-testid="check-fresh-error">{view.drafting.error}</p> : null}
        </div>
      ) : null}

    </div>
  );
}

/** One line in a ⋯ menu: closes the menu, then acts. */
function MenuButton({ children, onClick, disabled, title, testid }: { children: ReactNode; onClick: () => void; disabled?: boolean; title?: string; testid?: string }) {
  return (
    <button type="button" disabled={disabled} title={title} data-testid={testid}
      className="no-drag flex min-h-8 w-full items-center rounded-lg px-2 text-left text-[13px] text-fog hover:bg-ink hover:text-bone disabled:opacity-50"
      onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); onClick(); }}>{children}</button>
  );
}

/** A small chevron: right when folded, down when open. */
function ChevronMark({ open = false }: { open?: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={cx('size-3 shrink-0 text-grave transition-transform duration-150', open && 'rotate-90')} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 4l4 4-4 4" /></svg>
  );
}

/** A prompt's mark: a crisp ✓ or ✗ in a small ring, a live dot while it runs, an empty ring before it has run. */
function Mark({ outcome: o, running }: { outcome: ReturnType<typeof outcome> | null; running: boolean }) {
  const ring = 'grid size-5 shrink-0 place-items-center rounded-full border text-[11px] leading-none font-semibold';
  if (running) return <span aria-hidden className={cx(ring, 'border-spirit/40')}><LiveDot /></span>;
  if (!o) return <span aria-hidden className={cx(ring, 'border-line')} />;
  const tone = o.tone === 'right' ? 'border-line-strong bg-ink-hot text-bone' : o.tone === 'wrong' ? 'border-blood/50 bg-blood-soft text-blood-hot' : 'border-line text-grave';
  return <span aria-hidden key={o.glyph} className={cx(ring, tone, 'rise-in')}>{o.glyph}</span>;
}

function Blocked({ text, onAgentSettings }: { text: string; onAgentSettings: () => void }) {
  return (
    <div className="flex items-start gap-2 border-l-4 border-blood pl-2 text-xs text-bone" data-testid="check-blocked">
      <span className="flex-1">{text}</span>
      <Button size="sm" onClick={onAgentSettings}>Agent settings</Button>
    </div>
  );
}

/** One prompt answered with the skill and without, side by side, and which is better. */
function Compare({ name, compare: c, busy, limits, onPick, onAgain, onCancel }: {
  name: string; compare: CheckCompareView; busy: boolean; limits: CheckView['limits']; onPick: (p: CheckPick) => void; onAgain: () => void; onCancel: () => void;
}) {
  // Only two finished answers can be judged: an error or a cancel on either side is nothing to compare.
  const answered = c.with.state === 'done' && c.without.state === 'done';
  // Loaded on the with side, or there is no "with" to judge: both answers ran without it.
  const judgeable = answered && c.with.loaded;
  const sides = [{ key: 'with', label: `With ${name}`, a: c.with }, { key: 'without', label: 'Without', a: c.without }] as const;
  return (
    <div className="space-y-2 border-t border-line bg-void px-3 py-3 text-xs" data-testid="check-compare" role="region" aria-label="Compare answers">
      <div className="flex items-center gap-2 text-[11px] text-grave">
        <span data-testid="compare-setup" title={`Up to ${limits.secondsEach / 60} min and $${limits.spendUsd} each`}>{compareSetup(c.others)}</span>
        {c.status === 'running' ? <Button size="sm" tone="ghost" className="ml-auto" onClick={onCancel} data-testid="compare-cancel">Cancel</Button> : null}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {sides.map(({ key, label, a }) => (
          <div key={key} className="min-w-0 rounded-lg border border-line p-2" data-answer={key}>
            <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-grave">{a.state === 'running' ? <LiveDot /> : null}{label}</div>
            <p className="selectable max-h-48 overflow-auto whitespace-pre-wrap break-words text-bone" data-testid="answer-text">{a.text}</p>
            <p className={cx('mt-1 text-[11px]', a.state === 'error' ? 'text-blood-hot' : 'text-grave')} data-testid="answer-meta">{answerMeta(a, key === 'with')}</p>
          </div>
        ))}
      </div>
      {c.status === 'done' && !judgeable ? (
        <div className="flex items-center gap-2" data-testid="compare-unjudgeable">
          <span className="text-fog">{answered ? `It didn't load ${name}, so both answers are without it.` : 'One side has no answer.'}</span>
          <Button size="sm" tone="ghost" className="ml-auto" disabled={busy} onClick={onAgain}>Again</Button>
        </div>
      ) : null}
      {c.status === 'done' && judgeable ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="compare-pick">
          <span className="text-fog">Which is better?</span>
          {(['with', 'without', 'same'] as const).map((p) => (
            <Button key={p} size="sm" tone={c.pick === p ? 'primary' : 'ghost'} aria-pressed={c.pick === p} disabled={busy} onClick={() => onPick(p)}>{p === 'with' ? 'With' : p === 'without' ? 'Without' : 'Same'}</Button>
          ))}
          {c.edited ? <span className="text-fog" data-testid="compare-edited">Edited since.</span> : null}
          <Button size="sm" tone="ghost" className="ml-auto" disabled={busy} onClick={onAgain}>Again</Button>
        </div>
      ) : null}
    </div>
  );
}

/** One prompt's trial, in order: what the agent did as tool rows, whether it loaded the skill, its answer, then a quiet footer. */
function Transcript({ result, children }: { result: CheckResultView; children?: ReactNode }) {
  const { rows } = timeline(result.events, null, result.state === 'error' ? 'errored' : 'pass');
  const meta = [result.seconds !== null ? `${result.seconds}s` : null, result.costUsd !== null ? `$${result.costUsd.toFixed(2)}` : null].filter(Boolean).join(' · ');
  return (
    <div className="border-t border-line bg-void px-3 pt-2 pb-2.5">
      <ol className="chat-tools" aria-label="Transcript" data-testid="check-transcript">
        {rows.map((e, i) => <ToolRow key={i} icon={e.icon} title={e.text} tone={e.tone} event={e.kind} failed={e.tone === 'blood'} prose={e.kind === 'agent'} />)}
      </ol>
      {/* One quiet footer row: why (if it says), time · cost, and Compare on the right. */}
      {result.reason || meta || children ? (
        <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1 pl-[30px] text-xs text-grave tabular-nums">
          <p className="flex flex-wrap gap-x-2" data-testid="check-transcript-meta">
            {result.reason ? <span className={result.state === 'error' ? 'text-blood-hot' : undefined}>{result.reason}</span> : null}
            {meta ? <span>{meta}</span> : null}
          </p>
          {children}
        </div>
      ) : null}
    </div>
  );
}

function PromptEditor({ prompts, onChange, onSave, onCancel, busy }: {
  prompts: CheckPrompt[]; onChange: (p: CheckPrompt[]) => void; onSave: (p: CheckPrompt[]) => void; onCancel: () => void; busy: boolean;
}) {
  const set = (id: string, text: string) => onChange(prompts.map((p) => (p.id === id ? { ...p, text } : p)));
  const filled = prompts.filter((p) => p.text.trim());
  return (
    <form className="space-y-3" aria-label="Edit prompts" onSubmit={(e) => { e.preventDefault(); onSave(filled); }}>
      {[true, false].map((should) => (
        <div key={String(should)} className="space-y-1.5">
          <div className="text-xs font-medium text-grave">{should ? PROMPT_KIND.should : PROMPT_KIND.shouldNot}</div>
          {prompts.filter((p) => p.should === should).map((p, i) => (
            <Input key={p.id} aria-label={`${should ? 'Should load it' : 'Shouldn\'t'} ${i + 1}`} className="w-full" value={p.text} placeholder={should ? 'A request you typed that this skill is for' : 'A request that isn\'t its job'} onChange={(e) => set(p.id, e.target.value)} />
          ))}
        </div>
      ))}
      <div className="flex justify-end gap-2">
        <Button size="sm" tone="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="sm" tone="primary" type="submit" disabled={busy || !filled.some((p) => p.should) || !filled.some((p) => !p.should)}>Save prompts</Button>
      </div>
    </form>
  );
}
