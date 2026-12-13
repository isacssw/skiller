import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { ActionView, CheckCompareView, CheckPick, CheckPrompt, CheckResultView, CheckView, EditProposalView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { AgentReply, Button, ChatIcon, cx, errorText, InfoTip, Input, LiveDot, ProposalPanel, ProposeDialog, Skeleton, Toggle, ToolRow, Working, timeline } from '../../ui/index.ts';
import { CHECK_NAME, PROMPT_KIND, answerMeta, blankPrompts, canImprove, capLine, compareSetup, delta, headline, outcome, pickWord, progress, runMeta, score, splitLine } from '../../ui/index.ts';

const TONE = { right: 'text-bone', wrong: 'text-blood-hot', quiet: 'text-grave' } as const;

/** The last view of each skill's check: a tab opened again shows it at once, never a "Reading…" flash. */
const seen = new Map<string, CheckView>();
const starting = new Map<string, AbortController>();

export function CheckTab({ name, editable, onApplied, onUndo, onProposal, onAgentSettings, revision, fixRun, onRun }: {
  name: string;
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
  const [busy, setBusy] = useState(false);
  // A new score can offer another fix while the previous edit still offers Undo.
  const [checkedAfter, setCheckedAfter] = useState<number | null>(null);
  // With your other skills installed beside it: off until you tick it, then as the last run had it.
  const [others, setOthers] = useState<boolean | null>(null);
  const [comparing, setComparing] = useState<string | null>(null);

  const live = view?.drafting?.status === 'drafting' || view?.latest?.status === 'running' || (view?.compares.some((c) => c.status === 'running') ?? false);
  const read = useCallback(() => { api.check(name).then((v) => { setView(v); setError(undefined); }, (e: unknown) => setError(errorText(e))); }, [api, name, setView]);
  useEffect(read, [read, revision]);
  // A new score, or a run starting: tell the Skills list, so its row matches this tab at once.
  const scoreKey = `${view?.last?.id ?? ''}|${view?.latest?.status ?? ''}`;
  useEffect(() => { window.dispatchEvent(new Event('skiller-check')); }, [scoreKey]);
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

  return (
    <div className="space-y-4" data-testid="check" role="region" aria-label="Quick test">
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-semibold text-bone">{CHECK_NAME}</h3>
        <InfoTip label="About the check">
          <span data-testid="check-about">Each request goes to {view.agent ?? 'your agent'} in a sandbox with only this skill (or your others too). ✓ when it uses the skill for a request it's for, or leaves it alone for one that isn't. It tests the pick, not the answer. <span data-testid="check-cap">{capLine(view.limits)}.</span></span>
        </InfoTip>
      </div>

      {view.last && !running ? (
        <div data-testid="check-result" title={runMeta(view.last)}>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            {d && view.before ? <span className="text-2xl font-semibold tabular-nums text-grave" data-testid="check-before">{score(view.before)} →</span> : null}
            <span className={cx('font-semibold tabular-nums', headline(view.last).complete ? 'text-4xl text-bone' : 'text-2xl text-blood-hot')} data-testid="check-score">{headline(view.last).text}</span>
            {headline(view.last).complete ? <span className="text-sm text-fog">right</span> : null}
            {d && view.before ? (
              <span className={cx('text-sm font-semibold', d.tone === 'up' ? 'text-bone' : d.tone === 'down' ? 'text-blood-hot' : 'text-fog')} data-testid="check-delta" data-tone={d.tone}>vs last run {d.text}</span>
            ) : null}
            {canFix && !drafting ? <Button className="ml-auto" tone={editing ? 'handle' : 'primary'} disabled={busy} onClick={() => setFix({})} data-testid="check-improve">Fix it</Button> : null}
          </div>
          <p className="mt-1 text-sm text-fog" data-testid="check-split">{splitLine(view.last)}.</p>
          <p className="mt-1 text-xs text-grave">{runMeta(view.last)}</p>
          {view.agentChanged ? <p className="mt-2 text-xs text-fog" data-testid="check-agent-changed">New agent or setup: a fresh baseline.</p> : null}
          {view.edited ? <p className="mt-2 border-l-4 border-blood pl-2 text-xs text-bone" data-testid="check-edited">Edited since. Re-check.</p> : null}
          {view.promptsChanged && !view.edited ? <p className="mt-2 text-xs text-fog" data-testid="check-prompts-changed">Prompts changed since this score.</p> : null}
        </div>
      ) : null}

      {running && view.latest ? (
        <div className="flex items-center gap-2" data-testid="check-running">
          <Working>Testing {name} · {progress(view.latest)}</Working>
          <Button size="sm" tone="ghost" className="ml-auto" onClick={cancel}>Cancel</Button>
        </div>
      ) : null}

      {view.latest?.status === 'cancelled' && !running ? <p className="text-xs text-fog" data-testid="check-cancelled">{view.last ? 'The last run was cancelled; the score is from the one before.' : 'The last run was cancelled.'}</p> : null}

      {none && !drafting ? (
        <div className="space-y-3" data-testid="check-empty">
          <p className="text-sm text-fog" data-testid="check-intro">Test {name}: your agent gets three requests it's for and three it isn't. About a minute.</p>
          {view.drafting?.status === 'failed' ? <p role="alert" className="text-xs font-medium text-blood-hot" data-testid="check-draft-error">{view.drafting.error}</p> : null}
          {view.draftBlocked ?? view.blocked ? <Blocked text={view.draftBlocked ?? view.blocked ?? ''} onAgentSettings={onAgentSettings} /> : null}
          <div className="flex flex-wrap gap-2">
            <Button tone={runTone} disabled={busy || view.draftBlocked !== null || view.blocked !== null} onClick={test} title={capLine(view.limits)} data-testid="check-run">Test it · {cap}</Button>
            <Button tone="ghost" disabled={busy} onClick={() => setEditing(blankPrompts())}>Write my own</Button>
          </div>
        </div>
      ) : null}

      {drafting ? (
        <div className="flex items-center gap-2" data-testid="check-drafting">
          <Working>{view.agent ?? 'Your agent'} is writing test requests…</Working>
          <Button size="sm" tone="ghost" className="ml-auto" onClick={cancel}>Cancel</Button>
        </div>
      ) : null}

      {fix && editable ? (
        <ProposeDialog skills={[name]} fix runId={fix.runId}
          onClose={() => setFix(null)} onStarted={(p) => { setCheckedAfter(null); setProposal(p); }} />
      ) : null}
      {proposal ? (
        <ProposalPanel
          key={proposal.id}
          initial={proposal}
          revision={revision}
          retest={busy || running || drafting ? 'busy' : 'ready'}
          onRun={onRun}
          onStatus={onProposal}
          onApplied={(a) => {
            onApplied(a, a.failed === 0);
            if (a.failed) return;
            setCheckedAfter(view.last?.number ?? 0);
            test();
          }}
          onUndo={(id) => { setCheckedAfter(null); onUndo(id); }}
          onGone={() => { setProposal(undefined); onProposal('discarded'); }}
        />
      ) : null}

      {editing ? (
        <PromptEditor prompts={editing} onChange={setEditing} onCancel={() => setEditing(null)} busy={busy}
          onSave={(prompts) => act(api.saveCheckPrompts({ skill: name, prompts }), () => setEditing(null))} />
      ) : view.prompts.length > 0 ? (
        <div className="space-y-3">
          {[true, false].map((should) => {
            const list = view.prompts.filter((p) => p.should === should);
            if (list.length === 0) return null;
            return (
              <div key={String(should)}>
                <div className="mb-1 text-[11px] font-medium text-grave">{should ? PROMPT_KIND.should : PROMPT_KIND.shouldNot}</div>
                <ul className="divide-y divide-line rounded-xl border border-line" aria-label={should ? 'Should load it' : 'Shouldn\'t load it'}>
                  {list.map((p) => {
                    const r = resultOf(p);
                    const o = r ? outcome(r) : null;
                    const expanded = open === p.id && r !== undefined && r.events.length > 0;
                    const c = compareOf(p);
                    // A judgment of an earlier version says so: it isn't evidence about the skill as it is now.
                    const mark = c?.edited && c.pick ? { word: 'earlier version', tone: 'quiet' as const } : pickWord(c?.pick ?? null);
                    // Compare answers: a prompt that should load it, once the check has run on it.
                    const canCompare = should && r !== undefined && r.state !== 'queued' && r.state !== 'running' && !running && view.blocked === null;
                    return (
                      <li key={p.id} data-prompt={p.id} data-outcome={r?.state ?? 'none'} data-right={r?.right === null || r === undefined ? undefined : String(r.right)}>
                        <div className="flex items-stretch">
                          <button type="button" className="no-drag flex min-w-0 flex-1 items-start gap-3 px-3 py-2 text-left text-xs hover:bg-ink disabled:cursor-default disabled:hover:bg-transparent" disabled={!r || r.events.length === 0}
                            aria-expanded={r && r.events.length > 0 ? open === p.id : undefined} onClick={() => setOpen(open === p.id ? null : p.id)}>
                            <span className="selectable min-w-0 flex-1 text-bone">“{p.text}”</span>
                            {mark ? <span className={cx('shrink-0 font-medium', TONE[mark.tone])} data-testid="prompt-pick">{mark.word} ·</span> : null}
                            {o ? <span className={cx('shrink-0 font-medium tabular-nums', TONE[o.tone])} data-testid="prompt-outcome"><span aria-hidden className="mr-1">{o.glyph}</span>{o.word}</span> : null}
                          </button>
                        </div>
                        {expanded ? (
                          <Transcript result={r}>
                            {canCompare ? (
                              <button type="button" className="no-drag mt-1.5 ml-[30px] text-xs text-fog underline decoration-line-strong underline-offset-2 hover:text-bone hover:decoration-fog" aria-expanded={comparing === p.id} data-testid="compare-open"
                                onClick={() => (c && comparing !== p.id ? setComparing(p.id) : comparing === p.id ? setComparing(null) : compare(p.id))}>
                                {c ? (comparing === p.id ? 'Hide answers' : 'Show answers') : 'Compare answers with and without it'}
                              </button>
                            ) : null}
                          </Transcript>
                        ) : null}
                        {c && (comparing === p.id || c.status === 'running') ? (
                          <Compare name={name} compare={c} busy={busy} limits={view.limits} onPick={(x) => pick(p.id, x)} onAgain={() => compare(p.id)} onCancel={cancel} />
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      ) : null}

      {error ? <p role="alert" className="text-xs font-medium text-blood-hot">{error}</p> : null}

      {view.prompts.length > 0 && !editing && !running && !drafting ? (
        <div className="space-y-2">
          {view.blocked ? <Blocked text={view.blocked} onAgentSettings={onAgentSettings} /> : null}
          <div className="flex flex-wrap items-center gap-2">
            {!view.last ? (
              <Button tone={runTone} disabled={busy || view.blocked !== null} onClick={test} title={capLine(view.limits)} data-testid="check-run">Test it · {cap}</Button>
            ) : (
              <>
                <Button tone={(view.edited || view.promptsChanged) && !canFix ? runTone : 'handle'} disabled={busy || view.blocked !== null} onClick={test} title={capLine(view.limits)} data-testid="check-rerun">Re-check</Button>
              </>
            )}
            <Button tone="ghost" disabled={busy} onClick={() => setEditing(view.prompts)}>Edit</Button>
            {/* After a score, six new prompts beside these: a re-check then tests more than the examples an edit came from. */}
            {view.last && view.prompts.length <= 6 ? <Button tone="ghost" disabled={busy || view.draftBlocked !== null} onClick={() => act(api.draftCheck(name, { fresh: true }))} title="Six new prompts beside these." data-testid="check-fresh">More prompts</Button> : null}
          </div>
          {view.drafting?.status === 'failed' ? <p role="alert" className="text-xs font-medium text-blood-hot" data-testid="check-fresh-error">{view.drafting.error}</p> : null}
          {view.othersAvailable > 0 ? (
            <div data-testid="check-others">
              <Toggle on={withOthers} onChange={setOthers}><span className="text-fog" title={`Your ${view.othersAvailable} other skills compete for the pick, as in real use.`}>With my other skills</span></Toggle>
            </div>
          ) : null}
        </div>
      ) : null}

    </div>
  );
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
  const meta = [result.seconds !== null ? `${result.seconds} s` : null, result.costUsd !== null ? `$${result.costUsd.toFixed(2)}` : null].filter(Boolean).join(' · ');
  return (
    <div className="border-t border-line bg-void px-3 pt-2 pb-2.5">
      <ol className="chat-tools" aria-label="Transcript" data-testid="check-transcript">
        {rows.map((e, i) => (e.kind === 'agent' ? (
          <li key={i} className="flex gap-1.5 py-1" data-event={e.kind}>
            <span className="chat-tool-icon"><ChatIcon name="agent" /></span>
            <AgentReply text={e.text} className="min-w-0 flex-1 text-[13px] leading-5" />
          </li>
        ) : <ToolRow key={i} icon={e.icon} title={e.text} tone={e.tone} event={e.kind} failed={e.tone === 'blood'} />))}
      </ol>
      {result.reason || meta ? (
        <p className="mt-1.5 flex flex-wrap gap-x-2 pl-[30px] text-xs text-grave tabular-nums" data-testid="check-transcript-meta">
          {result.reason ? <span className={result.state === 'error' ? 'text-blood-hot' : undefined}>{result.reason}</span> : null}
          {meta ? <span>{meta}</span> : null}
        </p>
      ) : null}
      {children}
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
          <div className="text-[11px] font-medium text-grave">{should ? PROMPT_KIND.should : PROMPT_KIND.shouldNot}</div>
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
