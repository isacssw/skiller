// The Check tab: "Does it fire?" on one skill. Six prompts, one Run that says its cap, a score that reads 4/6, and,
// after an edit, 4/6 → 6/6. Improve asks the agent for an edit from the misses; Re-check runs the same prompts again.
// A run can install your other skills beside it; Compare answers shows one prompt answered with the skill and without.
import { useCallback, useEffect, useState } from 'react';
import type { ActionView, CheckCompareView, CheckPick, CheckPrompt, CheckResultView, CheckView, EditProposalView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Button, Check, cx, errorText, InfoTip, Input, LiveDot, ProposalPanel } from '../../ui/index.ts';
import { answerMeta, blankPrompts, canImprove, capLine, compareSetup, delta, headline, IMPROVE_GOAL, outcome, pickWord, progress, runMeta, score, splitLine } from '../../ui/index.ts';

const TONE = { right: 'text-bone', wrong: 'text-blood-hot', quiet: 'text-grave' } as const;

/** The last view of each skill's check: a tab opened again shows it at once, never a "Reading…" flash. */
const seen = new Map<string, CheckView>();

export function CheckTab({ name, editable, onApplied, onUndo, onProposal, onAgentSettings, revision }: {
  name: string;
  /** Yours to edit: Improve is offered. */
  editable: boolean;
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
  const [proposal, setProposal] = useState<EditProposalView>();
  const [busy, setBusy] = useState(false);
  // An applied edit's panel stays until the check after it has a score: then that score says whether it helped.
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
  // An edit asked from this check that is still open shows again when the tab opens; an applied one is in History.
  useEffect(() => {
    api.skillProposals(name).then((list) => { const p = list.find((x) => x.goal === IMPROVE_GOAL && x.status !== 'applied'); if (p) setProposal(p); }, () => {});
  }, [api, name]);

  const act = (p: Promise<CheckView>, after?: () => void) => {
    setBusy(true);
    setError(undefined);
    p.then((v) => { setView(v); after?.(); }, (e: unknown) => setError(errorText(e))).finally(() => setBusy(false));
  };
  const withOthers = others ?? (view?.last?.others ?? 0) > 0;
  const run = () => act(api.runCheck(name, { others: withOthers }));
  const compare = (prompt: string) => { setComparing(prompt); act(api.compareAnswers({ skill: name, prompt, others: withOthers })); };
  const pick = (prompt: string, p: CheckPick) => act(api.pickAnswer({ skill: name, prompt, pick: p }));
  const improve = () => {
    setBusy(true);
    setError(undefined);
    api.proposeEdit({ skill: name, goal: IMPROVE_GOAL, fromCheck: true }).then(setProposal, (e: unknown) => setError(errorText(e))).finally(() => setBusy(false));
  };

  if (!view) return error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : <p className="text-xs text-grave">Reading the check…</p>;

  const shown = view.latest?.status === 'running' ? view.latest : view.last;
  const resultOf = (p: CheckPrompt): CheckResultView | undefined => shown?.results.find((r) => r.prompt === p.id && r.text === p.text);
  const d = delta(view.before, view.last);
  const drafting = view.drafting?.status === 'drafting';
  const running = view.latest?.status === 'running';
  const none = view.prompts.length === 0 && !editing;
  const compareOf = (p: CheckPrompt): CheckCompareView | undefined => view.compares.find((c) => c.prompt === p.id && c.text === p.text);
  // An applied edit's panel says "See if it helped: Re-check": one Re-check, not a second under the prompts.
  const panel = proposal !== undefined && !(checkedAfter !== null && (view.last?.number ?? 0) > checkedAfter && !view.edited);
  const panelRechecks = panel && checkedAfter !== null;

  return (
    <div className="space-y-4" data-testid="check" role="region" aria-label="Check">
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-semibold text-bone">Does it fire?</h3>
        <InfoTip label="About the check">
          <span data-testid="check-about">Each prompt goes to {view.agent ?? 'your agent'} in an empty folder with only this skill installed (or your others too, when ticked), in a sandbox. ✓ when it loads the skill for a prompt that should, or leaves it for one that shouldn't. It measures whether the agent picks the skill, not how good the answer is.</span>
        </InfoTip>
      </div>

      {view.last && !running ? (
        <div data-testid="check-result">
          <div className="flex items-baseline gap-3">
            {d && view.before ? <span className="text-2xl font-semibold tabular-nums text-grave" data-testid="check-before">{score(view.before)} →</span> : null}
            <span className={cx('font-semibold tabular-nums', headline(view.last).complete ? 'text-4xl text-bone' : 'text-2xl text-blood-hot')} data-testid="check-score">{headline(view.last).text}</span>
            {d && view.before ? (
              <span className={cx('text-sm font-semibold', d.tone === 'up' ? 'text-bone' : d.tone === 'down' ? 'text-blood-hot' : 'text-fog')} data-testid="check-delta" data-tone={d.tone}>{d.text}</span>
            ) : null}
            {headline(view.last).complete ? <span className="text-sm text-fog">right</span> : null}
          </div>
          <p className="mt-1 text-sm text-bone" data-testid="check-split">{splitLine(view.last)}</p>
          <p className="mt-0.5 text-xs text-grave" data-testid="check-run-meta">{runMeta(view.last)}</p>
          {view.agentChanged ? <p className="mt-2 text-xs text-fog" data-testid="check-agent-changed">New agent or setup since the last run: a fresh baseline, so no before → after.</p> : null}
          {view.edited ? <p className="mt-2 border-l-4 border-blood pl-2 text-xs text-bone" data-testid="check-edited">Edited since this score. Re-check to see if it helped.</p> : null}
          {view.promptsChanged && !view.edited ? <p className="mt-2 text-xs text-fog" data-testid="check-prompts-changed">Prompts changed since this score.</p> : null}
        </div>
      ) : null}

      {running && view.latest ? (
        <div className="flex items-center gap-2 text-sm text-bone" role="status" data-testid="check-running">
          <LiveDot /> Checking · {progress(view.latest)}
          <Button size="sm" tone="ghost" className="ml-auto" onClick={() => act(api.cancelCheck(name))}>Cancel</Button>
        </div>
      ) : null}

      {view.latest?.status === 'cancelled' && !running ? <p className="text-xs text-fog" data-testid="check-cancelled">Run #{view.latest.number} was cancelled{view.last ? `; the score is from run #${view.last.number}` : ''}.</p> : null}

      {none && !drafting ? (
        <div className="space-y-3" data-testid="check-empty">
          <p className="text-sm text-fog">Six prompts: three that should load {name}, three that shouldn't. Your agent drafts them; edit them, or paste requests you really typed.</p>
          {view.drafting?.status === 'failed' ? <p role="alert" className="text-xs font-medium text-blood-hot" data-testid="check-draft-error">{view.drafting.error}</p> : null}
          {view.blocked ? <Blocked text={view.blocked} onAgentSettings={onAgentSettings} /> : null}
          <div className="flex flex-wrap gap-2">
            <Button tone="primary" disabled={busy || view.blocked !== null} onClick={() => act(api.draftCheck(name))}>{view.drafting?.status === 'failed' ? 'Draft again' : 'Draft 6 prompts'}</Button>
            <Button tone="ghost" onClick={() => setEditing(blankPrompts())}>Write my own</Button>
          </div>
        </div>
      ) : null}

      {drafting ? (
        <div className="flex items-center gap-2 text-sm text-bone" role="status" data-testid="check-drafting">
          <LiveDot /> Drafting prompts with {view.agent ?? 'your agent'}…
          <Button size="sm" tone="ghost" className="ml-auto" onClick={() => act(api.cancelCheck(name))}>Cancel</Button>
        </div>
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
                <div className="mb-1 text-[11px] font-medium text-grave">{should ? 'Should load it' : 'Shouldn\'t'}</div>
                <ul className="divide-y divide-line rounded-xl border border-line" aria-label={should ? 'Should load it' : 'Shouldn\'t load it'}>
                  {list.map((p) => {
                    const r = resultOf(p);
                    const o = r ? outcome(r) : null;
                    const expanded = open === p.id && r && r.events.length > 0;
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
                          {canCompare ? (
                            <button type="button" className="no-drag shrink-0 border-l border-line px-3 text-[11px] font-medium text-fog hover:bg-ink hover:text-bone" aria-expanded={comparing === p.id}
                              onClick={() => (c && comparing !== p.id ? setComparing(p.id) : comparing === p.id ? setComparing(null) : compare(p.id))} data-testid="compare-open">
                              {c ? (c.edited ? 'Compare again' : 'Answers') : 'Compare answers'}
                            </button>
                          ) : null}
                        </div>
                        {expanded ? <Transcript result={r} /> : null}
                        {c && (comparing === p.id || c.status === 'running') ? (
                          <Compare name={name} compare={c} busy={busy} limits={view.limits} onPick={(x) => pick(p.id, x)} onAgain={() => compare(p.id)} onCancel={() => act(api.cancelCheck(name))} />
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
          {view.draftedBy ? <p className="text-[11px] text-grave">Drafted by {view.draftedBy}.</p> : null}
        </div>
      ) : null}

      {error ? <p role="alert" className="text-xs font-medium text-blood-hot">{error}</p> : null}

      {view.prompts.length > 0 && !editing && !running && !drafting ? (
        <div className="space-y-2">
          {view.blocked ? <Blocked text={view.blocked} onAgentSettings={onAgentSettings} /> : null}
          <div className="flex flex-wrap items-center gap-2">
            {!view.last ? (
              <Button tone="primary" disabled={busy || view.blocked !== null} onClick={run} data-testid="check-run">Run</Button>
            ) : (
              <>
                {canImprove(view, editable) && !view.edited && !proposal ? <Button tone="primary" disabled={busy} onClick={improve} data-testid="check-improve">Improve…</Button> : null}
                {panelRechecks ? null : <Button tone={view.edited || view.promptsChanged ? 'primary' : 'handle'} disabled={busy || view.blocked !== null} onClick={run} data-testid="check-rerun">Re-check</Button>}
              </>
            )}
            <Button tone="ghost" onClick={() => setEditing(view.prompts)}>Edit prompts</Button>
            {/* After a score, six new prompts beside these: a re-check then tests more than the examples an edit came from. */}
            {view.last && view.prompts.length <= 6 ? <Button tone="ghost" disabled={busy || view.blocked !== null} onClick={() => act(api.draftCheck(name, { fresh: true }))} title="Six new prompts the agent hasn't seen, beside these. Re-check then tests both." data-testid="check-fresh">Add fresh prompts</Button> : null}
            <span className="text-[11px] text-grave" data-testid="check-cap">{capLine(view.limits)}</span>
          </div>
          {view.drafting?.status === 'failed' ? <p role="alert" className="text-xs font-medium text-blood-hot" data-testid="check-fresh-error">{view.drafting.error}</p> : null}
          {view.othersAvailable > 0 ? (
            <div data-testid="check-others">
              <Check checked={withOthers} onChange={setOthers} title={`Installs your ${view.othersAvailable} other skills beside ${name}, so it competes for the agent's pick as in real use.`}>With my other skills installed</Check>
            </div>
          ) : null}
        </div>
      ) : null}

      {proposal && panel ? (
        <ProposalPanel
          key={proposal.id}
          initial={proposal}
          revision={revision}
          rerunLabel="Re-check"
          rerun={[{ title: 'the check', start: run }]}
          onStatus={onProposal}
          onApplied={(a) => { setCheckedAfter(view.last?.number ?? 0); onApplied(a, true); read(); }}
          onUndo={(id) => { setCheckedAfter(null); onUndo(id); }}
          onGone={() => { setProposal(undefined); onProposal('discarded'); }}
        />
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
        <span data-testid="compare-setup">{compareSetup(c.others, name)} · ≤ {limits.secondsEach / 60} min each · ≤ ${limits.spendUsd}</span>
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
          <span className="text-fog">{answered ? `It didn't load ${name} on the with side, so both answers are without it.` : 'One side has no answer, so there\'s nothing to judge.'}</span>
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

/** One prompt's trial, in order: what the agent did, and whether it loaded the skill. */
function Transcript({ result }: { result: CheckResultView }) {
  return (
    <ol className="space-y-0.5 border-t border-line bg-void px-3 py-2 font-mono text-[11px] text-fog" aria-label="Transcript" data-testid="check-transcript">
      {result.events.filter((e) => e.kind !== 'setup').map((e, i) => (
        <li key={i} className={cx('break-words', e.kind === 'skill' ? 'text-bone' : e.ok === false ? 'text-blood-hot' : undefined)} data-event={e.kind}>{e.text}</li>
      ))}
      {result.reason ? <li className="text-grave">{result.reason}</li> : null}
      <li className="text-grave">{[result.seconds !== null ? `${result.seconds} s` : null, result.costUsd !== null ? `$${result.costUsd.toFixed(2)}` : null].filter(Boolean).join(' · ')}</li>
    </ol>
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
          <div className="text-[11px] font-medium text-grave">{should ? 'Should load it' : 'Shouldn\'t'}</div>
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
