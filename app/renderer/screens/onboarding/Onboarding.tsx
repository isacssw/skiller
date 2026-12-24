import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { ScanResult } from '../../../../src/core/types.ts';
import type { AgentSettingsView, CheckView, OnboardingStep, Overview, UsageView } from '../../../../src/engine/types.ts';
import type { SkillSelect } from '../../shell/nav.logic.ts';
import { bridge } from '../../bridge.ts';
import { Button, Count, Icon, cx, errorText, useLanded, WORDS } from '../../ui/index.ts';
import { CHECK_NAME, PROMPT_KIND, Working, askedNames, capLine, groupScore, headline, outcome, progress, splitLine } from '../../ui/index.ts';
import {
  REVEAL_MAX, STEPS, STEP_LABEL, USED_MAX, agentChoices, agentRows, agentsFound, checkPicks, connectInput, defaultPick, skillsOnlyRows, t3TrialAgent, countAt, deniedRows, enterAdvances, listWords, nextStep, prevStep,
  rankByUse, skillReveal, stepAnnouncement, stepIndex, type AgentChoice, type AgentRow, tourStart, type TourStep,
} from './onboarding.logic.ts';

/** Where the tour leaves you: Skills (on the skill it checked, its Test tab), + Add skill, or Settings › Agent. */
export type TourExit = { to: 'skills'; select?: SkillSelect } | { to: 'add' } | { to: 'agent-settings' };

/**
 * The first-launch tour, full window, and it ends on a real result: your skills ranked by use, your agent, then a
 * "Does it fire?" check of one skill run right here. Each step is saved as you reach it, so a quit resumes there; Skip
 * (or Esc) leaves for good, and Settings › General starts it again.
 */
export function Onboarding({ start, scan, overview, error, loading, onRescan, onSkip, onDone }: {
  start: OnboardingStep;
  scan: ScanResult | undefined;
  overview: Overview | undefined;
  error: string | undefined;
  loading: boolean;
  onRescan: () => void;
  onSkip: () => void;
  onDone: (exit: TourExit) => void;
}) {
  const [step, setStep] = useState<TourStep>(() => tourStart(start));
  const [primary, setPrimary] = useState<PrimaryAction>();
  const heading = useRef<HTMLHeadingElement>(null);
  const go = (to: TourStep) => {
    // The next step names its own action once it renders; until then Enter does nothing, so a fast double press never skips a step.
    setPrimary(undefined);
    setStep(to);
    void bridge().api.setOnboarding({ state: 'active', step: to }).catch(() => {});
  };
  const forward = () => { const n = nextStep(step); if (n) go(n); };
  const back = prevStep(step);
  // A new step takes focus at its heading, so a screen reader starts there and Tab starts from the top.
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [step]);
  const primaryRef = useRef(primary);
  primaryRef.current = primary;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onSkip(); return; }
      if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (!enterAdvances(target === document.body ? null : target && { tagName: target.tagName, type: target instanceof HTMLInputElement ? target.type : '', isContentEditable: target.isContentEditable })) return;
      const p = primaryRef.current;
      if (!p || p.disabled) return;
      e.preventDefault();
      p.run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSkip]);

  const body = (): ReactNode => {
    switch (step) {
      case 'skills': return <Skills scan={scan} overview={overview} error={error} loading={loading} onRescan={onRescan} onNext={forward} onDone={onDone} />;
      case 'agents': return <Agents scan={scan} overview={overview} error={error} loading={loading} onRescan={onRescan} onNext={forward} onDone={onDone} />;
      case 'check': return <TourCheck scan={scan} error={error} loading={loading} onRescan={onRescan} onDone={onDone} />;
    }
  };
  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-void text-bone" role="region" aria-label="Tour" data-testid="tour" data-step={step}>
      <div aria-hidden className="tour-vignette pointer-events-none absolute inset-0" />
      <header className="drag relative grid h-12 shrink-0 grid-cols-[1fr_auto_1fr] items-center px-4">
        <span />
        <Rail step={step} onGo={go} />
        <div className="flex justify-end">
          {/* The last step has its own Later beside the action; one way out is enough. */}
          {nextStep(step) ? <Button tone="ghost" size="sm" className="border-transparent" onClick={onSkip} title="Skip the tour (Esc)">Skip</Button> : null}
        </div>
      </header>
      <p className="sr-only" aria-live="polite">{stepAnnouncement(step)}</p>
      {/* The step scrolls on its own; its action sits right under it and stays in view on a short window. */}
      <main className={cx('relative mx-auto flex min-h-0 w-full max-w-[560px] flex-1 flex-col', step === 'skills' ? 'pt-[11vh]' : 'pt-[6vh]')}>
        {/* A long list scrolls inside its own card (the prompts), so the stage stays still; only a very short window scrolls the step. */}
        <div className="-mx-2 flex min-h-0 shrink flex-col overflow-y-auto px-10 pb-1" data-testid="tour-step">
          <div key={step} className="tour-rise flex min-h-0 flex-col">
            <PrimarySlot.Provider value={setPrimary}><HeadingRef.Provider value={heading}>{body()}</HeadingRef.Provider></PrimarySlot.Provider>
          </div>
        </div>
        <footer className={cx('flex shrink-0 items-center px-8 pt-6 pb-8', back || primary?.cancel ? 'justify-between' : 'justify-center')}>
          {primary?.cancel ? <Button tone="ghost" className="-ml-3 border-transparent" onClick={primary.cancel.run} data-testid={primary.cancel.testid}>Cancel</Button>
            : back ? <Button tone="ghost" className="-ml-3 border-transparent" onClick={() => go(back)}>Back</Button> : null}
          {/* While the agent works, Cancel is the one way out: no Later beside it, and no disabled action repeating the progress. */}
          {primary && !(primary.cancel && primary.disabled) ? (
            <div className="flex items-center gap-2">
              {primary.later && !primary.cancel ? <Button tone="ghost" className="border-transparent" onClick={primary.later}>Later</Button> : null}
              <Button tone="primary" className="h-9 px-4" onClick={primary.run} disabled={primary.disabled} data-testid="tour-primary">
                {primary.label}{primary.disabled ? null : <kbd aria-hidden className="ml-1 font-sans text-[11px] text-void/60">↵</kbd>}
              </Button>
            </div>
          ) : null}
        </footer>
      </main>
    </div>
  );
}

/** `later`: a quiet way out beside it (the last step's Later), which ends the tour as done. `cancel`: stops what the agent is doing, in Back's place. */
type PrimaryAction = { label: string; run: () => void; disabled?: boolean; later?: () => void; cancel?: { run: () => void; testid: string } };
const PrimarySlot = createContext<(p: PrimaryAction | undefined) => void>(() => {});

/** A step names the footer's one action; Enter presses it too. Renders nothing itself. */
function Primary({ label, run, disabled = false, later, cancel }: PrimaryAction) {
  const set = useContext(PrimarySlot);
  const latest = useRef(run);
  // Layout effects: the action is in place in the same commit that shows the step, so an Enter right away is never lost.
  useLayoutEffect(() => { latest.current = run; });
  const laterRef = useRef(later);
  useLayoutEffect(() => { laterRef.current = later; });
  const hasLater = later !== undefined;
  const cancelRef = useRef(cancel);
  useLayoutEffect(() => { cancelRef.current = cancel; });
  const cancelId = cancel?.testid;
  useLayoutEffect(() => {
    set({
      label, disabled, run: () => latest.current(),
      ...(hasLater ? { later: () => laterRef.current?.() } : {}),
      ...(cancelId ? { cancel: { testid: cancelId, run: () => cancelRef.current?.run() } } : {}),
    });
  }, [set, label, disabled, hasLater, cancelId]);
  return null;
}

const HeadingRef = createContext<RefObject<HTMLHeadingElement | null> | null>(null);

/** A step's title: it takes focus when the step opens. */
function H({ children, className }: { children: ReactNode; className?: string }) {
  return <h1 ref={useContext(HeadingRef)} tabIndex={-1} className={cx('text-[24px] leading-8 font-semibold tracking-[-0.02em] text-balance text-bone outline-none', className)}>{children}</h1>;
}

/** The steps as short bars: done ones lit and clickable, this one bone, later ones a hairline. */
function Rail({ step, onGo }: { step: TourStep; onGo: (s: TourStep) => void }) {
  const at = stepIndex(step);
  return (
    <ol aria-label="Tour steps" className="no-drag flex items-center gap-1.5">
      {STEPS.map((s, i) => (
        <li key={s} aria-current={i === at ? 'step' : undefined}>
          <button type="button" disabled={i >= at} onClick={() => onGo(s)} title={STEP_LABEL[s]} aria-label={`${STEP_LABEL[s]}${i < at ? ' (done)' : i === at ? ' (now)' : ''}`}
            className="group grid h-5 place-items-center px-0.5 disabled:cursor-default">
            <span className={cx('block h-[3px] rounded-full transition-all duration-300', i === at ? 'w-7 bg-bone' : i < at ? 'w-4 bg-fog/60 group-hover:bg-bone' : 'w-4 bg-line-strong')} />
          </button>
        </li>
      ))}
    </ol>
  );
}

/** The scan failed: said where it shows, with Look again; never shown as an empty library. */
function ScanFailed({ error, loading, onRescan }: { error: string; loading: boolean; onRescan: () => void }) {
  return (
    <>
      <H>Couldn’t read your skills</H>
      <p role="alert" className="selectable mt-2 text-[14px] text-blood-hot" data-testid="tour-error">{error}</p>
      <div className="mt-5"><LookAgain loading={loading} onClick={onRescan} /></div>
    </>
  );
}

// A month of session logs can take a few seconds to read the first time: say what the wait is.
const READING = 'Reading your sessions…';

function Looking({ text = 'Looking…' }: { text?: string }) {
  return <p className="mt-2 flex items-center gap-2.5 text-[13px] text-grave" role="status"><span className="tour-breathe size-1.5 rounded-full bg-fog" />{text}</p>;
}

function LookAgain({ loading, onClick }: { loading: boolean; onClick: () => void }) {
  return <Button onClick={onClick} disabled={loading}><Icon name="rescan" />{loading ? 'Looking…' : 'Look again'}</Button>;
}

/**
 * Your agent: pick the one you use, and Skiller connects to it (Settings › Agent, the same choice). Each row says where
 * its skills come from; the folders of agents Skiller can't connect to follow, then a blocked folder or none at all.
 */
function Agents({ scan, overview, error, loading, onRescan, onNext, onDone }: {
  scan: ScanResult | undefined; overview: Overview | undefined; error: string | undefined; loading: boolean; onRescan: () => void; onNext: () => void; onDone: (exit: TourExit) => void;
}) {
  const agent = useAgentSetup();
  const rows = scan ? agentRows(scan, overview?.reach.agents) : null;
  const choices = agent.view ? agentChoices(agent.view, rows, WORDS) : null;
  const [pick, setPick] = useState<string>();
  // A pick a later Look again found gone falls back to the default, never to a row that can't run.
  const chosen = choices?.some((c) => c.key === pick && c.ready) ? pick ?? null : choices ? defaultPick(choices) : null;
  const picked = choices?.find((c) => c.key === chosen && c.ready);
  const [saving, setSaving] = useState(false);
  // A save that lands after Back or Skip moved on does nothing more.
  const mounted = useRef(true);
  // Set on mount as well as cleared on unmount: React's dev StrictMode unmounts and mounts once more.
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const none = rows !== null && agentsFound(rows) === 0;
  const denied = rows ? deniedRows(rows) : [];
  // Folders that aren't there add nothing to a choice: found and blocked ones show; "No skill folders yet" covers none.
  const others = rows ? skillsOnlyRows(rows).filter((r) => r.state !== 'absent') : [];
  const connect = () => {
    if (!picked || picked.connected) { onNext(); return; }
    setSaving(true);
    void agent.connect(connectInput(picked.key)).then((ok) => { if (!mounted.current) return; setSaving(false); if (ok) onNext(); });
  };
  const runner = agent.view ? t3TrialAgent(agent.view) : null;
  // One Look again reads both your agents and your folders, wherever it shows; it shows once.
  const again = () => { agent.read(); onRescan(); };
  const busy = agent.checking || loading;
  const install = choices !== null && (!choices.some((c) => c.ready) || (picked?.key === 't3' && !runner));
  const stale = choices !== null && agent.error !== undefined;
  // Who runs the picked agent's trials: the agent itself, or with T3 Code the one Skiller sandboxes.
  const trialRunner = !picked ? null : picked.key === 't3' ? runner : picked.name;
  const folders = none || denied.length > 0 || (error !== undefined && !scan);
  const label = !choices ? 'Continue' : !picked ? 'Continue anyway' : picked.connected ? 'Continue' : saving ? 'Connecting…' : `Connect ${picked.name}`;
  return (
    <>
      <Primary label={label} run={connect} disabled={saving || (!choices && !agent.error)} />
      <H>Your agent</H>
      <p className="mt-1.5 text-[14px] leading-6 text-fog">{picked?.key === 't3' ? 'Pick the agent you use. T3 Code drafts the prompts.' : 'Pick the agent you use.'}</p>
      {!choices ? (
        agent.error ? (
          <>
            <p role="alert" className="mt-6 text-[13px] text-blood-hot">Couldn’t check your agents.</p>
            <div className="mt-4"><LookAgain loading={busy} onClick={again} /></div>
          </>
        ) : <div className="mt-6"><Looking /></div>
      ) : (
        <div role="radiogroup" aria-label="Your agent" className="mt-6 divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel" data-testid="tour-agents">
          {choices.map((c, i) => <ChoiceLine key={c.key} choice={c} picked={c.key === chosen} onPick={() => { setPick(c.key); agent.clearUpdateError(); }} delay={Math.min(200, i * 60)} />)}
        </div>
      )}
      {picked?.key === 't3' ? (
        <p className="mt-3 text-[13px] text-fog" data-testid="tour-t3" aria-live="polite">
          {runner ? `T3 Code drafts the prompts. ${runner} runs them.` : `T3 Code drafts the prompts. No agent on ${WORDS.here} can run them yet.`}
        </p>
      ) : null}
      {install ? (
        <div className="mt-4 space-y-3" data-testid="tour-install">
          <p className="text-[13px] text-fog">Install Claude Code and sign in once with <code className="font-mono text-bone">claude</code>.</p>
          <div className="flex flex-wrap gap-2">
            <LookAgain loading={busy} onClick={again} />
            <Button tone="ghost" onClick={() => onDone({ to: 'agent-settings' })}>Open Agent settings</Button>
          </div>
        </div>
      ) : null}
      {stale ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <p role="alert" className="text-[13px] text-blood-hot">Couldn’t check your agents. Showing the last result.</p>
          {install ? null : <LookAgain loading={busy} onClick={again} />}
        </div>
      ) : null}
      {agent.updateError ? (
        <div role="alert" className="mt-3 text-[13px]" data-testid="tour-connect-failed">
          <p className="text-blood-hot">{/EACCES|EPERM|permission/i.test(agent.updateError)
            ? `Couldn’t save your agent choice. Check permissions for ~/.skiller in ${WORDS.permissions}, then connect again.`
            : 'Couldn’t save your agent choice. Try again.'}</p>
          <details className="mt-1 text-[12px] text-grave">
            <summary className="cursor-pointer select-none hover:text-fog">Error details</summary>
            <p className="selectable mt-1 font-mono text-[11px] break-all">{agent.updateError}</p>
          </details>
        </div>
      ) : null}
      {choices && trialRunner ? (
        <p className="mt-4 text-[12px] text-grave" data-testid="tour-agent-note">
          {trialRunner ? <span className="block">Runs in a sandbox, never on your files.</span> : null}
        </p>
      ) : null}
      {error && !scan ? (
        <p role="alert" className="selectable mt-6 text-[13px] text-blood-hot" data-testid="tour-error">Couldn’t read your skills: {error}</p>
      ) : null}
      {others.length > 0 ? (
        <>
          <p className="mt-6 mb-2 text-[12px] text-grave">Also read</p>
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel" aria-label="Other skill folders">
            {others.map((r, i) => <AgentLine key={r.agent} row={r} delay={Math.min(200, 120 + i * 60)} />)}
          </ul>
        </>
      ) : null}
      {none ? <p className="mt-4 text-[13px] text-fog" data-testid="tour-no-folders">No skills yet.</p> : null}
      {denied.length > 0 ? (
        <p role="alert" className="mt-4 text-[13px] text-blood-hot" data-testid="tour-denied">
          Skiller can’t read {listWords(denied.map((r) => r.folder))}. Check folder permissions in {WORDS.permissions}, then look again.
        </p>
      ) : null}
      {folders && !install && !stale ? <div className="mt-5"><LookAgain loading={busy} onClick={again} /></div> : null}
    </>
  );
}

/** One agent to pick: a radio, its name, where its skills come from, and Connected, the count, or what's missing. */
function ChoiceLine({ choice: c, picked, onPick, delay }: { choice: AgentChoice; picked: boolean; onPick: () => void; delay: number }) {
  return (
    <label className={cx('tour-rise grid grid-cols-[14px_1fr_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-[13px] transition-colors',
      c.ready ? 'cursor-pointer' : 'cursor-default', picked && c.ready ? 'bg-ink' : c.ready && 'hover:bg-ink/60')}
      style={{ animationDelay: `${delay}ms` }} data-agent={c.key} data-ready={c.ready} data-connected={c.connected}>
      <input type="radio" name="tour-agent" value={c.key} checked={picked && c.ready} disabled={!c.ready} onChange={onPick} className="size-3.5 accent-bone disabled:opacity-30" />
      <span className={cx('font-medium', c.ready ? 'text-bone' : 'text-grave')}>{c.name}</span>
      <span className="flex items-center justify-end gap-2 text-right tabular-nums">
        {!c.ready ? <span className="text-grave">{c.status}</span>
          : c.denied ? <span className="text-blood-hot">can’t read</span>
          : c.skills !== null ? <span className="text-fog">{c.skills} {c.skills === 1 ? 'skill' : 'skills'}</span>
          : c.connected ? null : <span className="text-grave">on {WORDS.here}</span>}
        {c.connected ? <span className="inline-flex h-[18px] items-center gap-1.5 rounded-full border border-line-strong px-2 text-[11px] font-medium text-bone" data-testid="agent-connected"><span aria-hidden className="size-1.5 rounded-full bg-up" />Connected</span> : null}
      </span>
      {(c.denied && c.folder) || c.fix ? (
        <span className="selectable col-start-2 col-end-4 text-[12px] leading-5 text-grave">
          {c.denied && c.folder ? <span className="font-mono text-[11px] text-blood-hot">{c.folder}</span> : null}
          {c.fix ? <span className="block text-[11px] text-fog" data-testid="agent-fix">{c.fix}</span> : null}
        </span>
      ) : null}
    </label>
  );
}

/** A folder Skiller reads for an agent it can't connect to: found, blocked or absent, with the skills it holds. */
function AgentLine({ row: r, delay }: { row: AgentRow; delay: number }) {
  return (
    <li className="tour-rise grid grid-cols-[14px_1fr_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-[13px]" style={{ animationDelay: `${delay}ms` }} data-agent={r.agent} data-state={r.state}>
      <span aria-hidden className={cx('mx-auto size-1.5 rounded-full', r.state === 'found' ? 'bg-fog' : r.state === 'denied' ? 'bg-blood' : 'border border-line-strong')} />
      <span className={cx('font-medium', r.state === 'absent' ? 'text-grave' : 'text-bone')}>{r.label}</span>
      <span className={cx('text-right tabular-nums', r.state === 'found' && r.skills > 0 ? 'text-fog' : r.state === 'denied' ? 'text-blood-hot' : 'text-grave')}>
        {r.state === 'found' ? `${r.skills} ${r.skills === 1 ? 'skill' : 'skills'}` : r.state === 'denied' ? 'can’t read' : 'no folder'}
      </span>
      {r.state === 'denied' ? <span className="selectable col-start-2 col-end-4 font-mono text-[11px] leading-5 text-blood-hot">{r.folder}</span> : null}
    </li>
  );
}

function Skills({ scan, overview, error, loading, onRescan, onNext, onDone }: {
  scan: ScanResult | undefined; overview: Overview | undefined; error: string | undefined; loading: boolean; onRescan: () => void; onNext: () => void; onDone: (exit: TourExit) => void;
}) {
  const reveal = scan ? skillReveal(scan) : { yours: [], tools: 0 };
  const n = reveal.yours.length;
  const shown = useCountUp(n, 800);
  const [usage, setUsage] = useState<UsageView>();
  const [usageRead, setUsageRead] = useState(false);
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const api = bridge().api;
    void Promise.all([api.usage().then(setUsage, () => {}), api.library().then((l) => setAsked(askedNames(l)), () => {})]).finally(() => setUsageRead(true));
  }, [scan]);
  const ranked = usage ? rankByUse(reveal.yours, usage, asked) : null;
  const primary = <Primary label="Continue" run={onNext} />;
  if (error && !scan) return <>{primary}<ScanFailed error={error} loading={loading} onRescan={onRescan} /></>;
  // A tour resumed here opens before the first scan lands: it waits, rather than saying "No skills yet" for a moment.
  if (!scan) return <><Primary label="Continue" run={onNext} disabled /><H>Your skills</H><div className="mt-3"><Looking /></div></>;
  const where = agentRows(scan, overview?.reach.agents).filter((r) => r.state === 'found' && r.skills > 0).map((r) => r.label);
  if (n === 0) {
    return (
      <>
        <Primary label="Add a skill" run={() => onDone({ to: 'add' })} />
        <H>No skills yet</H>
        <p className="mt-1.5 text-[14px] leading-6 text-fog">Add one from GitHub, or write your own.</p>
        {reveal.tools > 0 ? <ToolsLine tools={reveal.tools} /> : null}
      </>
    );
  }
  return (
    <>
      {primary}
      <H className="flex items-baseline gap-3">
        <span className="text-[56px] leading-none font-semibold tracking-[-0.04em] tabular-nums" data-testid="tour-count" aria-hidden>{shown}</span>
        <span><span className="sr-only">{n} </span>{n === 1 ? 'skill' : 'skills'} of yours</span>
      </H>
      {ranked && ranked.used.length > 0 ? (
        <p className="mt-3 text-[14px] text-fog" data-testid="tour-used-line">
          <span className="text-bone">{ranked.used.length}</span> used in the last {usage?.days ?? 30} days · <span className="text-bone">{ranked.quiet}</span> not used
        </p>
      ) : !usageRead ? <Looking text={READING} /> : where.length > 0 ? <p className="mt-3 text-[14px] text-fog">Loaded by {listWords(where)}.</p> : null}
      {ranked && ranked.used.length > 0 ? (
        <ul className="mt-6 divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel" aria-label="Most used" data-testid="tour-used">
          {ranked.used.slice(0, USED_MAX).map((u, i) => (
            <li key={u.name} className="tour-rise flex items-center gap-3 px-4 py-2 text-[13px]" style={{ animationDelay: `${Math.min(200, 60 + i * 30)}ms` }}>
              <span className="font-mono text-bone">{u.name}</span>
              <span className="ml-auto text-fog tabular-nums">{u.uses}×</span>
            </li>
          ))}
          {ranked.used.length > USED_MAX ? <li className="px-4 py-2 text-[12px] text-grave">+ {ranked.used.length - USED_MAX} more used</li> : null}
        </ul>
      ) : (
        <ul className="mt-6 flex flex-wrap gap-1.5" aria-label="Your skills">
          {reveal.yours.slice(0, REVEAL_MAX).map((name, i) => (
            <li key={name} className="tour-rise rounded-md border border-line bg-panel px-2 py-1 font-mono text-[12px] text-bone" style={{ animationDelay: `${Math.min(200, 60 + i * 12)}ms` }}>{name}</li>
          ))}
          {n > REVEAL_MAX ? <li className="tour-rise px-2 py-1 text-[12px] text-grave" style={{ animationDelay: '200ms' }}>+ {n - REVEAL_MAX} more</li> : null}
        </ul>
      )}
      {reveal.tools > 0 ? <ToolsLine tools={reveal.tools} /> : null}
    </>
  );
}

function ToolsLine({ tools }: { tools: number }) {
  return (
    <p className="tour-rise mt-5 flex items-center gap-2 text-[12px] text-grave" style={{ animationDelay: '200ms' }} data-testid="tour-tools">
      +{tools} from your tools, hidden
    </p>
  );
}

/**
 * Settings › Agent as the tour reads it: read again on Look again; `use` makes an agent on this Mac the one that drafts
 * and runs trials. A failed read or change is kept apart, so a retry stays on offer.
 */
function useAgentSetup() {
  const [view, setView] = useState<AgentSettingsView>();
  const [error, setError] = useState<string>();
  const [updateError, setUpdateError] = useState<string>();
  const [checking, setChecking] = useState(true);
  const read = () => {
    setChecking(true);
    bridge().api.agentSettings().then((v) => { setView(v); setError(undefined); setUpdateError(undefined); }, (e: unknown) => setError(errorText(e))).finally(() => setChecking(false));
  };
  useEffect(read, []);
  /** Makes `input` Settings › Agent's choice; true once it's saved. */
  const connect = (input: { backend: 't3' } | { backend: 'acp'; agent: string }): Promise<boolean> => {
    setChecking(true);
    return bridge().api.updateAgentSettings(input)
      .then((v) => { setView(v); setError(undefined); setUpdateError(undefined); return true; }, (e: unknown) => { setUpdateError(errorText(e)); return false; })
      .finally(() => setChecking(false));
  };
  return { view, error, updateError, checking, read, connect, clearUpdateError: () => setUpdateError(undefined), use: (agent: string) => { void connect({ backend: 'acp', agent }); } };
}

/**
 * The last step is the product: pick a skill (the most used first), the agent drafts six prompts, one Run checks them,
 * and the tour ends on the score, opening that skill's Check tab.
 */
function TourCheck({ scan, error, loading, onRescan, onDone }: {
  scan: ScanResult | undefined; error: string | undefined; loading: boolean; onRescan: () => void; onDone: (exit: TourExit) => void;
}) {
  const yours = useMemo(() => (scan ? skillReveal(scan).yours : []), [scan]);
  const [usage, setUsage] = useState<UsageView>();
  const [usageRead, setUsageRead] = useState(false);
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const api = bridge().api;
    void Promise.all([api.usage().then(setUsage, () => {}), api.library().then((l) => setAsked(askedNames(l)), () => {})]).finally(() => setUsageRead(true));
  }, [scan]);
  const picks = useMemo(() => checkPicks(yours, usage, undefined, asked), [yours, usage, asked]);
  const [pick, setPick] = useState<string>();
  // Change skill: back to the list, even with prompts drafted for this one.
  const [choosing, setChoosing] = useState(false);
  const chosen = pick && picks.includes(pick) ? pick : picks[0];
  const [view, setView] = useState<CheckView>();
  const [failed, setFailed] = useState<string>();
  const api = bridge().api;
  const read = useCallback(() => { if (chosen) api.check(chosen).then((v) => { setView(v); setFailed(undefined); }, (e: unknown) => setFailed(errorText(e))); }, [api, chosen]);
  useEffect(() => { setView(undefined); read(); }, [read]);
  const live = view?.drafting?.status === 'drafting' || view?.latest?.status === 'running';
  useEffect(() => {
    if (!live) return;
    const t = setInterval(read, 600);
    return () => clearInterval(t);
  }, [live, read]);
  // Draft or Run ends a choice, however the skill was picked (a click, or the arrow keys and Enter).
  const act = (p: Promise<CheckView>) => { setChoosing(false); setFailed(undefined); p.then(setView, (e: unknown) => setFailed(errorText(e))); };
  const later = () => onDone({ to: 'skills' });
  // The cut plays when the check you ran here lands; a score this skill already had opens still.
  const landedNow = useLanded(view?.latest?.status === 'running' ? view.latest.id : undefined, view?.last?.id);
  if (!scan && error) return <><Primary label="Finish" run={later} /><ScanFailed error={error} loading={loading} onRescan={onRescan} /></>;
  if (!scan || !usageRead) return <><Primary label="Draft 6 prompts" run={() => {}} disabled /><H>{CHECK_NAME}</H><Looking text={READING} /></>;
  if (yours.length === 0) {
    return (
      <>
        <Primary label="Add a skill" run={() => onDone({ to: 'add' })} later={later} />
        <H>Add your first skill</H>
        <p className="mt-1.5 text-[14px] leading-6 text-fog">Then check whether your agent uses it.</p>
      </>
    );
  }
  const running = view?.latest?.status === 'running';
  const drafting = view?.drafting?.status === 'drafting';
  const result = view?.last && !running ? view.last : null;
  const started = !choosing && (drafting || running || (view?.prompts.length ?? 0) > 0);
  // On a result where every "leave it alone" prompt was left alone, they fold into one row, so the six fit at 960.
  const quiet = result ? groupScore(result, false) : null;
  const folded = quiet && quiet.of > 1 && quiet.right === quiet.of && result?.errors === 0 ? quiet : null;
  const primary: PrimaryAction = !view || !chosen ? { label: 'Draft 6 prompts', run: () => {}, disabled: true }
    : view.blocked && !result ? { label: 'Open Agent settings', run: () => onDone({ to: 'agent-settings' }) }
    : result ? { label: `Open ${chosen}`, run: () => onDone({ to: 'skills', select: { name: chosen, tab: 'check' } }) }
    : running ? { label: 'Checking…', run: () => {}, disabled: true }
    : drafting ? { label: 'Drafting…', run: () => {}, disabled: true }
    : view.prompts.length > 0 ? { label: 'Run', run: () => act(api.runCheck(chosen)) }
    : { label: view.drafting?.status === 'failed' ? 'Draft again' : 'Draft 6 prompts', run: () => act(api.draftCheck(chosen)) };
  return (
    <>
      {/* On the result the action is the one way on: no Later beside it. */}
      <Primary label={primary.label} run={primary.run} disabled={primary.disabled ?? false} {...(result ? {} : { later })}
        {...(chosen && (drafting || running) ? { cancel: { run: () => act(api.cancelCheck(chosen)), testid: drafting ? 'tour-cancel-draft' : 'tour-cancel' } } : {})} />
      <H>{CHECK_NAME}</H>
      {result ? null : <p className="mt-1.5 text-pretty text-[14px] leading-6 text-fog" data-testid="tour-check-intro">Test your skill: your agent gets three requests it’s for and three it isn’t. About a minute.</p>}
      {!started ? (
        <div role="radiogroup" aria-label="Skill to check" className="mt-6 space-y-1.5" data-testid="tour-picks">
          {picks.map((name, i) => (
            <label key={name} className={cx('tour-rise flex h-11 cursor-pointer items-center gap-3 rounded-lg border px-3.5 text-[13px] transition-colors',
              chosen === name ? 'border-bone/50 bg-ink text-bone' : 'border-line bg-panel text-fog hover:border-line-strong')} style={{ animationDelay: `${Math.min(80 + i * 50, 200)}ms` }}>
              <input type="radio" name="tour-check" value={name} checked={chosen === name} onChange={() => setPick(name)} onClick={() => setChoosing(false)} className="size-3.5 accent-bone" />
              <span className="font-mono">{name}</span>
              {usage?.skills[name]?.uses ? <span className="ml-auto text-grave tabular-nums">{usage.skills[name].uses}×</span> : null}
            </label>
          ))}
        </div>
      ) : null}
      {view?.blocked && !result ? <p className="mt-4 border-l-4 border-blood pl-2 text-[13px] text-bone" data-testid="tour-check-blocked">{view.blocked}</p> : null}
      {view?.drafting?.status === 'failed' ? <p role="alert" className="mt-4 text-[13px] text-blood-hot">{view.drafting.error}</p> : null}
      {failed ? <p role="alert" className="mt-4 text-[13px] text-blood-hot">{failed}</p> : null}
      {drafting ? <p className="mt-6" data-testid="tour-drafting"><Working className="text-[13px]">{view?.agent ?? 'Your agent'} is writing test requests for {chosen}…</Working></p> : null}
      {running && view?.latest ? <p className="mt-6" data-testid="tour-running"><Working className="text-[13px]">Testing {chosen} · {progress(view.latest)}</Working></p> : null}
      {result ? (
        // The first score you see: it lands with the cut (styles.css) when you watched it run.
        <div className={cx('cut -mx-3 mt-3 rounded-xl px-3 py-3', !landedNow && 'rise-in')} data-cut={landedNow || undefined} data-tone={result.right < result.total || !headline(result).complete ? 'miss' : 'pass'} data-testid="tour-result">
          <div className="cut-part flex items-baseline gap-3">
            <span className={cx('relative leading-none font-semibold tracking-[-0.04em] tabular-nums', headline(result).complete ? 'text-[56px]' : 'text-[32px] text-blood-hot')} data-testid="tour-score">
              {headline(result).complete ? <><Count value={result.right} enter={landedNow} />/{result.total}</> : headline(result).text}
              {headline(result).complete && result.right < result.total ? <span aria-hidden className="nick absolute inset-x-0 -bottom-2" /> : null}
            </span>
            <span className="text-[14px] text-fog">{headline(result).complete ? 'right · ' : ''}{chosen}</span>
          </div>
          <p className="cut-part mt-2 text-[14px] text-bone" style={{ '--d': '100ms' }} data-testid="tour-split">{splitLine(result)}</p>
          {result.errors > 0 ? <p className="mt-3 text-[13px] text-fog">Some got no answer: open it and Re-check.</p> : null}
        </div>
      ) : null}
      {view && view.prompts.length > 0 && !drafting && !choosing ? (
        <ul className="mt-6 min-h-24 shrink divide-y divide-line overflow-y-auto overscroll-contain rounded-xl border border-line bg-panel" aria-label="Prompts" data-testid="tour-prompts">
          {(folded ? view.prompts.filter((p) => p.should) : view.prompts).map((p, i) => {
            const r = (running ? view.latest : view.last)?.results.find((x) => x.prompt === p.id && x.text === p.text);
            const o = r ? outcome(r) : null;
            return (
              <li key={p.id} className="tour-rise grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 px-4 py-2 text-[12px] leading-[18px] sm:grid-cols-[8.5rem_minmax(0,1fr)_auto]" style={{ animationDelay: `${Math.min(200, i * 30)}ms` }} data-prompt={p.id} data-outcome={r?.state ?? 'none'}>
                <span className={cx('col-span-2 text-[11px] sm:col-span-1 sm:text-[12px]', p.should ? 'text-fog' : 'text-grave')}>{p.should ? PROMPT_KIND.should : PROMPT_KIND.shouldNot}</span>
                <span className="min-w-0 text-bone">“{p.text}”</span>
                {o ? <span key={o.word} className={cx('rise-in shrink-0 text-right font-medium whitespace-nowrap', o.tone === 'right' ? 'text-bone' : o.tone === 'wrong' ? 'text-blood-hot' : 'text-grave')}>{o.glyph} {o.word}</span> : <span />}
              </li>
            );
          })}
          {/* Left alone every time: nothing to read, so one row, as the drawer says it. */}
          {folded ? (
            <li className="tour-rise grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 px-4 py-2 text-[12px] leading-[18px] sm:grid-cols-[8.5rem_minmax(0,1fr)_auto]" data-testid="tour-left-alone">
              <span className="hidden text-grave sm:block">{PROMPT_KIND.shouldNot}</span>
              <span className="text-fog">Left it alone <span className="tabular-nums">{folded.right}/{folded.of}</span></span>
              <span className="text-right font-medium text-bone">✓</span>
            </li>
          ) : null}
        </ul>
      ) : null}
      {view && view.prompts.length > 0 && !result && !running && !drafting && !choosing ? <p className="mt-3 text-[12px] text-grave" data-testid="tour-cap">{capLine(view.limits)} · {view.agent ?? 'your agent'}</p> : null}
      {started && !result && !running && !drafting && picks.length > 1 ? <button type="button" className="mt-2 self-start text-[12px] text-fog underline-offset-2 hover:text-bone hover:underline" onClick={() => setChoosing(true)} data-testid="tour-change-skill">Change skill</button> : null}
    </>
  );
}

/** Counts from 0 to `target` over `ms`, once; at once for people who asked for less motion. */
function useCountUp(target: number, ms: number): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setValue(target); return; }
    const t0 = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = (now - t0) / ms;
      setValue(countAt(target, t));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, ms]);
  return value;
}
