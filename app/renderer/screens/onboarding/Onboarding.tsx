import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { ScanResult } from '../../../../src/core/types.ts';
import type { AgentSettingsView, OnboardingStep, Overview } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { BrandMark, Button, Icon, StateMark, cx, errorText, WORDS } from '../../ui/index.ts';
import {
  REVEAL_MAX, STEPS, STEP_LABEL, agentChoices, agentRows, agentsFound, connectInput, defaultPick, skillsOnlyRows, t3TrialAgent, countAt, deniedRows, enterAdvances, firstEvalPicks, goneAgent, listWords, needsLine, nextStep, prevStep,
  skillReveal, stepAnnouncement, stepIndex, trialSetup, type AgentChoice, type AgentRow,
} from './onboarding.logic.ts';

/** Where the tour leaves you: the Overview, Eval Studio drafting a skill's first eval, + Add skill, or Settings › Agent. */
export type TourExit = { to: 'overview' } | { to: 'draft'; skill: string } | { to: 'add' } | { to: 'agent-settings' };

/**
 * The first-launch tour, full window: what Skiller found (agents, then your skills), the promise that it changes
 * nothing unless you say so, who runs trials, and a first eval. Each step is saved as you reach it, so a quit resumes
 * there; Skip (or Esc) leaves for good, and Settings › General starts it again.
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
  const [step, setStep] = useState<OnboardingStep>(start);
  const [primary, setPrimary] = useState<PrimaryAction>();
  const heading = useRef<HTMLHeadingElement>(null);
  const go = (to: OnboardingStep) => {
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
      case 'welcome': return <Welcome onBegin={forward} />;
      case 'agents': return <Agents scan={scan} overview={overview} error={error} loading={loading} onRescan={onRescan} onNext={forward} onDone={onDone} />;
      case 'skills': return <Skills scan={scan} overview={overview} error={error} loading={loading} onRescan={onRescan} onNext={forward} onDone={onDone} />;
      case 'hands-off': return <HandsOff onNext={forward} />;
      case 'trials': return <Trials onNext={forward} onDone={onDone} />;
      case 'first-eval': return <FirstEval scan={scan} error={error} loading={loading} onRescan={onRescan} onDone={onDone} />;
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
      <main className="relative min-h-0 flex-1 overflow-auto">
        <div className={cx('mx-auto w-full max-w-[540px] px-8 pb-12', step === 'welcome' ? 'pt-[18vh]' : step === 'agents' ? 'pt-[7vh]' : 'pt-[11vh]')}>
          <div key={step} className={cx('tour-rise', step === 'welcome' && 'text-center')}>
            <PrimarySlot.Provider value={setPrimary}><HeadingRef.Provider value={heading}>{body()}</HeadingRef.Provider></PrimarySlot.Provider>
          </div>
          {/* The action sits under what it acts on, not at the window's foot. */}
          <footer className={cx('mt-9 flex items-center', back ? 'justify-between' : 'justify-center')}>
            {back ? <Button tone="ghost" className="-ml-3 border-transparent" onClick={() => go(back)}>Back</Button> : null}
            <div className="flex items-center gap-2">
              {primary?.later ? <Button tone="ghost" className="border-transparent" onClick={primary.later}>Later</Button> : null}
              {primary ? (
                <Button tone="primary" className="h-9 px-4" onClick={primary.run} disabled={primary.disabled} data-testid="tour-primary">
                  {primary.label}<kbd aria-hidden className="ml-1 font-sans text-[11px] text-void/50">↵</kbd>
                </Button>
              ) : null}
            </div>
          </footer>
        </div>
      </main>
    </div>
  );
}

/** `later`: a quiet way out beside it (the last step's Later), which ends the tour as done. */
type PrimaryAction = { label: string; run: () => void; disabled?: boolean; later?: () => void };
const PrimarySlot = createContext<(p: PrimaryAction | undefined) => void>(() => {});

/** A step names the footer's one action; Enter presses it too. Renders nothing itself. */
function Primary({ label, run, disabled = false, later }: PrimaryAction) {
  const set = useContext(PrimarySlot);
  const latest = useRef(run);
  // Layout effects: the action is in place in the same commit that shows the step, so an Enter right away is never lost.
  useLayoutEffect(() => { latest.current = run; });
  const laterRef = useRef(later);
  useLayoutEffect(() => { laterRef.current = later; });
  const hasLater = later !== undefined;
  useLayoutEffect(() => {
    set({ label, disabled, run: () => latest.current(), ...(hasLater ? { later: () => laterRef.current?.() } : {}) });
  }, [set, label, disabled, hasLater]);
  return null;
}

const HeadingRef = createContext<RefObject<HTMLHeadingElement | null> | null>(null);

/** A step's title: it takes focus when the step opens. */
function H({ children, className }: { children: ReactNode; className?: string }) {
  return <h1 ref={useContext(HeadingRef)} tabIndex={-1} className={cx('text-[26px] font-semibold tracking-[-0.02em] text-bone outline-none', className)}>{children}</h1>;
}

/** The steps as short bars: done ones lit and clickable, this one bone, later ones a hairline. */
function Rail({ step, onGo }: { step: OnboardingStep; onGo: (s: OnboardingStep) => void }) {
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

function Welcome({ onBegin }: { onBegin: () => void }) {
  return (
    <div className="relative flex flex-col items-center">
      <Primary label="Begin" run={onBegin} />
      <div aria-hidden className="tour-glow pointer-events-none absolute -top-40 left-1/2 size-[520px] -translate-x-1/2 rounded-full" />
      <div className="tour-pop relative"><BrandMark size={84} /></div>
      <H className="tour-flicker relative mt-8 text-[40px] tracking-[-0.03em]">Skiller</H>
      <span aria-hidden className="tour-cut relative mt-3 block h-px w-14 bg-blood" />
      <p className="relative mt-5 text-[15px] text-fog">Skills are the instructions your coding agents load.<br />Skiller finds yours and proves they work.</p>
    </div>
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

function Looking() {
  return <p className="mt-2 flex items-center gap-2.5 text-[13px] text-grave" role="status"><span className="tour-breathe size-1.5 rounded-full bg-fog" />Looking…</p>;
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
      <p className="mt-2 text-[14px] text-fog">{picked?.key === 't3' ? 'Pick the agent you use to draft evals.' : 'Pick the agent you use. It drafts your evals and runs their trials.'}</p>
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
          {runner ? `T3 Code drafts evals. ${runner} runs trials.` : `T3 Code drafts evals. No agent on ${WORDS.here} can run trials yet.`}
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
      {choices && (trialRunner || !install) ? (
        <p className="mt-4 text-[12px] text-grave" data-testid="tour-agent-note">
          {trialRunner ? <span className="block">Transcripts come from {trialRunner}’s trials, saved in ~/.skiller.</span> : null}
          {install ? null : <span className="block">Change in Settings › Agent.</span>}
        </p>
      ) : null}
      {error && !scan ? (
        <p role="alert" className="selectable mt-6 text-[13px] text-blood-hot" data-testid="tour-error">Couldn’t read your skills: {error}</p>
      ) : null}
      {others.length > 0 ? (
        <>
          <p className="mt-6 mb-2 text-[12px] text-grave">Skiller reads these folders too</p>
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel" aria-label="Other skill folders">
            {others.map((r, i) => <AgentLine key={r.agent} row={r} delay={Math.min(200, 120 + i * 60)} />)}
          </ul>
        </>
      ) : null}
      {none ? <p className="mt-4 text-[13px] text-fog" data-testid="tour-no-folders">No skill folders yet. Add a skill when the tour ends.</p> : null}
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
      {c.via || c.folder || c.fix ? (
        <span className="selectable col-start-2 col-end-4 text-[12px] leading-5 text-grave">
          {c.via ? <span className="block">Runs {listWords([...c.via, 'more'])}. Your skills are theirs.</span> : null}
          {c.via && picked && c.ready ? <span className="block font-mono text-[11px]" data-testid="t3-folders">~/.claude/skills · ~/.codex/skills · ~/.agents/skills</span> : null}
          {c.folder ? <span className={cx('font-mono text-[11px]', c.denied && 'text-blood-hot')}>{c.folder}</span> : null}
          {c.also.length > 0 ? <span className="text-[11px]"> · also {c.also.join(', ')}</span> : null}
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
      <span className="selectable col-start-2 col-end-4 text-[11px] leading-5 text-grave">
        <span className={cx('font-mono', r.state === 'denied' && 'text-blood-hot')}>{r.folder}</span>
        {r.also.length > 0 ? <span data-testid="agent-also"> · also {r.also.join(', ')}</span> : null}
      </span>
    </li>
  );
}

function Skills({ scan, overview, error, loading, onRescan, onNext, onDone }: {
  scan: ScanResult | undefined; overview: Overview | undefined; error: string | undefined; loading: boolean; onRescan: () => void; onNext: () => void; onDone: (exit: TourExit) => void;
}) {
  const reveal = scan ? skillReveal(scan) : { yours: [], tools: 0 };
  const n = reveal.yours.length;
  const shown = useCountUp(n, 800);
  const primary = <Primary label="Continue" run={onNext} />;
  if (error && !scan) return <>{primary}<ScanFailed error={error} loading={loading} onRescan={onRescan} /></>;
  // A tour resumed here opens before the first scan lands: it waits, rather than saying "No skills yet" for a moment.
  if (!scan) return <><Primary label="Continue" run={onNext} disabled /><H>Your skills</H><div className="mt-3"><Looking /></div></>;
  const where = scan ? agentRows(scan, overview?.reach.agents).filter((r) => r.state === 'found' && r.skills > 0).map((r) => r.label) : [];
  const urgent = overview?.needsYou.urgent ?? 0;
  if (n === 0) {
    return (
      <>
        {primary}
        <H>No skills yet</H>
        <p className="mt-2 text-[14px] text-fog">Add one from GitHub, or write your own.</p>
        <div className="mt-5"><Button onClick={() => onDone({ to: 'add' })}><Icon name="plus" />Add a skill</Button></div>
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
      {where.length > 0 ? <p className="mt-3 text-[14px] text-fog">Loaded by {listWords(where)}.</p> : null}
      <ul className="mt-6 flex flex-wrap gap-1.5" aria-label="Your skills">
        {reveal.yours.slice(0, REVEAL_MAX).map((name, i) => (
          <li key={name} className="tour-rise rounded-md border border-line bg-panel px-2 py-1 font-mono text-[12px] text-bone" style={{ animationDelay: `${Math.min(200, 60 + i * 12)}ms` }}>{name}</li>
        ))}
        {n > REVEAL_MAX ? <li className="tour-rise px-2 py-1 text-[12px] text-grave" style={{ animationDelay: '200ms' }}>+ {n - REVEAL_MAX} more</li> : null}
      </ul>
      {urgent > 0 ? (
        <p className="tour-rise mt-5 flex items-center gap-2 text-[13px] text-blood-hot" style={{ animationDelay: '200ms' }} data-testid="tour-needs">
          <span aria-hidden className="size-1.5 rounded-full bg-blood" />{needsLine(urgent, overview?.needsYou.rows.find((row) => row.kind !== 'untested' && row.kind !== 'inbox'))}
        </p>
      ) : null}
      {reveal.tools > 0 ? <ToolsLine tools={reveal.tools} /> : null}
    </>
  );
}

function ToolsLine({ tools }: { tools: number }) {
  return (
    <p className="tour-rise mt-5 flex items-center gap-2 text-[12px] text-grave" style={{ animationDelay: '200ms' }} data-testid="tour-tools">
      <StateMark state="tool" />{tools} more, hidden · Settings › Folders shows them
    </p>
  );
}

function HandsOff({ onNext }: { onNext: () => void }) {
  return (
    <>
      <Primary label="Continue" run={onNext} />
      <H>Hands off</H>
      <p className="mt-2 text-[14px] text-fog">Your skill files change only when you apply an edit.</p>
      <div className="mt-7 rounded-xl border border-line bg-panel px-5 py-5" role="group" aria-label="Draft and in your skills" data-testid="tour-marks">
        <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-3">
          <Mark delay={80} mark={<StateMark state="draft" />} line="An edit, held by Skiller" />
          <div className="tour-rise flex flex-col items-center pt-0.5 text-grave" style={{ animationDelay: '160ms' }}>
            <Icon name="arrow" className="size-4" />
            <span className="mt-1 text-[11px]">you apply</span>
          </div>
          <Mark delay={200} mark={<StateMark state="applied" />} line="What your agents load" />
        </div>
        <div className="mt-5 grid grid-cols-[1fr_auto_1fr] items-start gap-3 border-t border-line pt-5">
          <Mark delay={200} mark={<StateMark state="tool" />} line="Read-only" />
          <span />
          <Mark delay={200} mark={<span className="inline-flex h-[18px] items-center rounded-full border border-line-strong px-2 text-[11px] font-medium text-bone">Undo</span>} line="Every change can be undone" />
        </div>
      </div>
    </>
  );
}

function Mark({ mark, line, delay }: { mark: ReactNode; line: string; delay: number }) {
  return (
    <div className="tour-rise flex flex-col items-center gap-2 text-center" style={{ animationDelay: `${delay}ms` }}>
      {mark}
      <span className="text-[12px] text-fog">{line}</span>
    </div>
  );
}

function Trials({ onNext, onDone }: { onNext: () => void; onDone: (exit: TourExit) => void }) {
  const agent = useAgentSetup();
  const who = agent.view ? trialSetup(agent.view) : null;
  const gone = agent.view ? goneAgent(agent.view) : null;
  return (
    <>
      <Primary label="Continue" run={onNext} />
      <H>How evals run</H>
      <p className="mt-2 text-[14px] text-fog">An eval tests a skill in trials: an agent does a task in a sandbox, on a test repo. Never on your code.</p>
      <div className="mt-7 rounded-xl border border-line bg-panel px-5 py-4" role="region" aria-label="Trial agent" data-testid="tour-trials">
        {!who ? (
          agent.error ? <p className="text-[13px] text-blood-hot" role="alert">Couldn’t check your agents.</p> : <p className="text-[13px] text-grave" role="status">Checking…</p>
        ) : (
          <dl className="grid grid-cols-[110px_1fr] gap-y-2.5 text-[13px]">
            <dt className="text-grave">Drafts evals</dt>
            <dd data-testid="tour-drafts" className={who.drafts ? 'text-bone' : 'text-blood-hot'}>{who.drafts ?? 'Nobody yet'}</dd>
            <dt className="text-grave">Runs trials</dt>
            <dd data-testid="tour-runs" className={who.runs ? 'text-bone' : 'text-blood-hot'}>{who.runs ?? 'Nobody yet'}</dd>
          </dl>
        )}
      </div>
      <AgentFix agent={agent} who={who} picked={gone} onSettings={() => onDone({ to: 'agent-settings' })} />
    </>
  );
}

/** Under the agents: what to do when nobody drafts or runs, a failed change said with its retry, or where to change them. */
function AgentFix({ agent, who, picked, onSettings }: { agent: AgentSetup; who: ReturnType<typeof trialSetup> | null; picked: string | null; onSettings: () => void }) {
  if (!who) return agent.error ? <div className="mt-4"><LookAgain loading={agent.checking} onClick={agent.read} /></div> : null;
  // A later read or change that failed is said, over the last result still shown.
  const failed = agent.updateError ? <p role="alert" className="mt-3 text-[13px] text-blood-hot">Couldn’t change the agent: {agent.updateError}</p>
    : agent.error ? <p role="alert" className="mt-3 text-[13px] text-blood-hot">Couldn’t check your agents. Showing the last result.</p> : null;
  if (who.offer) {
    const offer = who.offer;
    return (
      <>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-[13px] text-fog">{picked ? `${picked} isn’t on ${WORDS.here}. ${offer.name} is.` : `${offer.name} is on ${WORDS.here}.`}</p>
          <Button onClick={() => agent.use(offer.id)} disabled={agent.checking}>Use {offer.name}</Button>
        </div>
        {failed}
      </>
    );
  }
  // No sandbox here (Linux): trials are off whoever is installed, so there is nothing to install for them.
  if (agent.view && !agent.view.sandbox.available && !who.runs) {
    return (
      <div className="mt-4 space-y-3">
        <p className="text-[13px] text-fog">Skiller has no sandbox for {WORDS.mac ? 'this Mac' : 'Linux'} yet, so it runs no trials here. {who.drafts ? `${who.drafts} still drafts evals.` : 'T3 Code can still draft evals.'}</p>
        {failed}
      </div>
    );
  }
  if (!who.runs || !who.drafts) {
    return (
      <div className="mt-4 space-y-3">
        <p className="text-[13px] text-fog">Install Claude Code and sign in once with <code className="font-mono text-bone">claude</code>.</p>
        <div className="flex flex-wrap gap-2">
          <LookAgain loading={agent.checking} onClick={agent.read} />
          <Button tone="ghost" onClick={onSettings}>Open Agent settings</Button>
        </div>
        {failed}
      </div>
    );
  }
  return <>{failed}<p className="mt-4 text-[12px] text-grave">Change in Settings › Agent.</p></>;
}

type AgentSetup = ReturnType<typeof useAgentSetup>;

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

function FirstEval({ scan, error, loading, onRescan, onDone }: {
  scan: ScanResult | undefined; error: string | undefined; loading: boolean; onRescan: () => void; onDone: (exit: TourExit) => void;
}) {
  const yours = useMemo(() => (scan ? skillReveal(scan).yours : []), [scan]);
  const [picks, setPicks] = useState<string[]>();
  const [pick, setPick] = useState<string>();
  const agent = useAgentSetup();
  const who = agent.view ? trialSetup(agent.view) : undefined;
  // Choices wait for the scan, and a reply for an older scan is dropped, so the picker never shows empty while it loads.
  useEffect(() => {
    setPicks(undefined);
    if (!scan) return;
    let current = true;
    void bridge().api.workflows().catch(() => []).then((entries) => {
      if (!current) return;
      const p = firstEvalPicks(yours, entries);
      setPicks(p);
      setPick((was) => (was && p.includes(was) ? was : p[0]));
    });
    return () => { current = false; };
  }, [scan, yours]);
  const later = () => onDone({ to: 'overview' });
  if (!scan && error) return <><Primary label="Finish" run={later} /><ScanFailed error={error} loading={loading} onRescan={onRescan} /></>;
  if (!who && agent.error) {
    return (
      <>
        <Primary label="Look again" run={agent.read} disabled={agent.checking} later={later} />
        <H>Prove one</H>
        <p role="alert" className="mt-2 text-[14px] text-blood-hot">Couldn’t check your agents.</p>
      </>
    );
  }
  if (!who || picks === undefined || !scan) {
    return <><Primary label="Draft its eval" run={() => {}} disabled /><H>Prove one</H><Looking /></>;
  }
  if (yours.length === 0) {
    return (
      <>
        <Primary label="Add a skill" run={() => onDone({ to: 'add' })} later={later} />
        <H>Add your first skill</H>
        <p className="mt-2 text-[14px] text-fog">Its eval comes next.</p>
      </>
    );
  }
  if (!who.drafts) {
    const offer = who.offer;
    return (
      <>
        {offer
          ? <Primary label={`Use ${offer.name}`} run={() => agent.use(offer.id)} disabled={agent.checking} later={later} />
          : <Primary label="Open Agent settings" run={() => onDone({ to: 'agent-settings' })} later={later} />}
        <H>Set up an agent</H>
        <p className="mt-2 text-[14px] text-fog" data-testid="tour-no-drafter">
          {offer ? `An agent drafts your first eval. ${offer.name} is on ${WORDS.here}.` : 'Choose an agent to draft your first eval.'}
        </p>
        {agent.updateError ? <p role="alert" className="mt-3 text-[13px] text-blood-hot">Couldn’t change the agent: {agent.updateError}</p> : null}
      </>
    );
  }
  return (
    <>
      <Primary label="Draft its eval" run={() => { if (pick) onDone({ to: 'draft', skill: pick }); }} disabled={!pick} later={later} />
      <H>Prove one</H>
      <p className="mt-2 text-pretty text-[14px] text-fog">{who.drafts} drafts the picked skill’s eval. Trials run only after you approve.</p>
      <div role="radiogroup" aria-label="Skill to prove" className="mt-6 space-y-1.5">
        {picks.map((name, i) => (
          <label key={name} className={cx('tour-rise flex h-11 cursor-pointer items-center gap-3 rounded-lg border px-3.5 text-[13px] transition-colors',
            pick === name ? 'border-bone/50 bg-ink text-bone' : 'border-line bg-panel text-fog hover:border-line-strong')} style={{ animationDelay: `${Math.min(80 + i * 50, 200)}ms` }}>
            <input type="radio" name="first-eval" value={name} checked={pick === name} onChange={() => setPick(name)} className="size-3.5 accent-bone" />
            <span className="font-mono">{name}</span>
          </label>
        ))}
      </div>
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
