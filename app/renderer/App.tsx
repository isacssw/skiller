import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ScanResult } from '../../src/core/types.ts';
import type { ActionView, OnboardingView, Overview, TeamView, ToolSkillKind } from '../../src/engine/types.ts';
import { bridge } from './bridge.ts';
import { EvalsScreen } from './screens/evals/EvalsScreen.tsx';
import { InboxScreen } from './screens/inbox/InboxScreen.tsx';
import { Onboarding, type TourExit } from './screens/onboarding/Onboarding.tsx';
import { SettingsScreen, type SettingsTab } from './screens/settings/SettingsScreen.tsx';
import { SkillsScreen } from './screens/skills/SkillsScreen.tsx';
import { EVALS_LIST_LABEL } from './screens/evals/evals.logic.ts';
import { missingLinks } from './screens/skills/skills.logic.ts';
import { WorkflowsScreen } from './screens/workflows/WorkflowsScreen.tsx';
import { AddSheet } from './shell/AddSheet.tsx';
import { ConnectDialog } from './shell/ConnectDialog.tsx';
import { VIEW_LABEL, type CompareOpen, type EvalOpen, type Screen, type SkillSelect, type SkillsFocus, type Target } from './shell/nav.logic.ts';
import { QuickJump } from './shell/QuickJump.tsx';
import { inboxNow, inboxWords } from './shell/inbox.logic.ts';
import { jumpItems } from './shell/quickjump.logic.ts';
import { Sidebar } from './shell/Sidebar.tsx';
import { Icon, PlanDialog, Toast, actionLine, type PlanRequest, WORDS } from './ui/index.ts';

export function App() {
  // Skills is home. A Map, a Deep check or the Inbox opens from a skill (or the strip) and goes back to it.
  const [screen, setScreen] = useState<Screen>('skills');
  const [back, setBack] = useState<string>();
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [focus, setFocus] = useState<SkillsFocus>();
  const [entry, setEntry] = useState<string>();
  const [compareOpen, setCompareOpen] = useState<CompareOpen>();
  const [evalOpen, setEvalOpen] = useState<EvalOpen>();
  // Every visit to Evals opens it afresh: the sidebar's Evals goes back to the list from a suite or a run.
  const [evalsVisit, setEvalsVisit] = useState(0);
  // Whether the deep checks show their list or one of them: the view bar leads back to the list from one.
  const [evalsPlace, setEvalsPlace] = useState<'list' | 'one'>('list');
  /** Back to the list of deep checks, keeping the skill the view bar goes back to. */
  const toEvalsList = () => { setEvalOpen(undefined); setEvalsVisit((n) => n + 1); };
  const [scan, setScan] = useState<ScanResult>();
  const [overview, setOverview] = useState<Overview>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [jumping, setJumping] = useState(false);
  const [adding, setAdding] = useState(false);
  const [request, setRequest] = useState<PlanRequest>();
  const [toast, setToast] = useState<{ text: string; undo?: string }>();
  // A note with nothing to act on fades after a few seconds, so it never sits over a control; one with Undo stays.
  useEffect(() => {
    if (!toast || toast.undo) return;
    const timer = setTimeout(() => setToast(undefined), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  const [select, setSelect] = useState<SkillSelect & { n: number }>();
  const [team, setTeam] = useState<TeamView>();
  const [connecting, setConnecting] = useState(false);
  // The first-launch tour: read once at start, and again when Settings › General starts it over.
  const [tour, setTour] = useState<OnboardingView>();
  useEffect(() => {
    const read = () => { bridge().api.onboarding().then(setTour, () => setTour({ state: 'done', step: 'welcome', show: false })); };
    read();
    window.addEventListener('skiller-tour', read);
    return () => window.removeEventListener('skiller-tour', read);
  }, []);

  /** The team as this Mac sees it (cached when offline), and the counts (Skills' strip, the Inbox) that depend on it. */
  const loadTeam = useCallback((sync = false) => {
    const api = bridge().api;
    (sync ? api.teamSync() : api.teamView()).then(setTeam, () => {}).finally(() => { void api.overview().then(setOverview, () => {}); });
  }, []);
  const refreshTeam = useCallback(() => loadTeam(false), [loadTeam]);
  // The eval draft open in Eval Studio is in front of you, not waiting in the Inbox. Opening, approving or leaving a
  // suite reads the Inbox again, so the badge follows at once.
  const [viewing, setViewing] = useState<string | null>(null);
  const onViewing = useCallback((suite: { id: string; status: string | null } | null) => {
    setViewing(suite?.id ?? null);
    refreshTeam();
  }, [refreshTeam]);
  const inbox = inboxNow(team?.inbox, team?.count ?? overview?.inbox ?? 0, viewing);
  // The main process follows the team server's events and says when anything changed.
  useEffect(() => {
    loadTeam(false);
    return bridge().team.subscribe(() => loadTeam(false));
  }, [loadTeam]);

  /** Scans again; the team rows read your copies too, so they are read again with it (local edits, Suggest change). */
  const rescan = useCallback((withTeam = false) => {
    setLoading(true);
    if (withTeam) refreshTeam();
    const api = bridge().api;
    api.scan()
      .then(async (result) => { const next = await api.overview(); setScan(result); setOverview(next); setError(undefined); })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [refreshTeam]);
  useEffect(() => rescan(), [rescan]);
  // A toast stays 12 seconds, long enough to Undo.
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(undefined), 12_000);
    return () => clearTimeout(timer);
  }, [toast]);

  /** After any write: scan again, and say what happened, with Undo when it can be undone. */
  const [afterSelect, setAfterSelect] = useState<string>();
  // `undoHere`: the screen says what changed in place, with its own Undo, so no toast repeats it.
  const announce = (a: ActionView, undoHere = false) => {
    rescan(true);
    if (undoHere) return;
    setToast({ text: actionLine(a), ...(a.canUndo ? { undo: a.id } : {}) });
  };
  // From a dialog: once it closes, Skills selects what it changed.
  const applied = (a: ActionView) => { announce(a); setAfterSelect(a.select ?? undefined); };
  const undo = (id: string) => {
    setToast({ text: 'Undoing…' });
    bridge().api.undo(id)
      .then((a) => { rescan(true); setToast({ text: actionLine(a) }); if (a.select) go({ screen: 'skills', select: { name: a.select } }); })
      .catch((e: unknown) => setToast({ text: e instanceof Error ? e.message : String(e) }));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The tour has no ⌘K: it would open behind it, then pop up when the tour ends.
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !document.querySelector('[data-testid="tour"]')) { e.preventDefault(); setJumping((j) => !j); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /** Opens a view from a skill (its Map, a Deep check): the bar over it goes back to that skill. */
  const from = (name: string | undefined, target: Target) => { go(target); setBack(name); };
  const go = (target: Target) => {
    setBack(undefined);
    setFocus(target.screen === 'skills' ? target.focus : undefined);
    const pick = target.screen === 'skills' ? target.select : undefined;
    // A new target drops the last pick: a jump's focus must not reopen the skill you came back to.
    setSelect((s) => (pick ? { ...pick, n: (s?.n ?? 0) + 1 } : undefined));
    setEntry(target.screen === 'workflows' ? target.entry : undefined);
    setCompareOpen(target.screen === 'workflows' ? target.compare : undefined);
    const opening = target.screen === 'evals' ? target.open : undefined;
    setEvalOpen(opening);
    if (target.screen === 'evals') setEvalsVisit((n) => n + 1);
    setScreen(target.screen);
  };
  // A click on an update notification opens Settings › General, where About shows the update. `go` only sets state.
  useEffect(() => bridge().appUpdate.onOpen(() => { setSettingsTab('general'); go({ screen: 'settings' }); }), []);
  // ⌘K lists your skills, and a tool's only when Settings › Folders shows its kind.
  const [toolKinds, setToolKinds] = useState<ToolSkillKind[]>([]);
  useEffect(() => {
    const load = () => { void bridge().api.settings().then((s) => setToolKinds(s.toolSkills), () => {}); };
    load();
    window.addEventListener('skiller-settings', load);
    return () => window.removeEventListener('skiller-settings', load);
  }, []);
  const items = useMemo(() => jumpItems(scan, toolKinds), [scan, toolKinds]);

  const body = () => {
    if (error) return <div role="alert" className="p-10 text-sm text-blood-hot">Something went wrong: {error}</div>;
    if (!scan || !overview) return <div className="p-10 text-sm text-grave">Reading your skills…</div>;
    switch (screen) {
      case 'skills': return (
        <SkillsScreen key={focus ? JSON.stringify(focus) : 'all'} scan={scan} focus={focus} select={select} onClearFocus={() => setFocus(undefined)} onAdd={() => setAdding(true)} onPlan={setRequest} onApplied={announce} onUndo={undo} onChanged={() => rescan(true)}
          onEvals={(open, skill) => from(skill ?? (open.kind === 'draft' && open.target.kind === 'skill' ? open.target.id : select?.name), { screen: 'evals', open })}
          onMap={(name) => from(name, { screen: 'workflows', entry: name })}
          onAgentSettings={() => { setSettingsTab('agent'); go({ screen: 'settings' }); }}
          inbox={{ count: inbox.count, words: inboxWords(inbox.items, inbox.count) }} onInbox={() => go({ screen: 'inbox' })}
          missing={missingLinks(overview.reach.agents)} team={team} onTeam={refreshTeam} />
      );
      case 'workflows': return (
        <WorkflowsScreen
          key={`${entry ?? 'default'}:${compareOpen?.after ?? ''}`}
          scan={scan}
          initialEntry={entry}
          initialCompare={compareOpen}
          onDraftEval={(id, tasks) => go({ screen: 'evals', open: { kind: 'draft', target: { kind: 'workflow', id }, ...(tasks ? { tasks } : {}) } })}
          onOpenSuite={(id) => go({ screen: 'evals', open: { kind: 'suite', id } })}
          onOpenRun={(id, trial) => go({ screen: 'evals', open: { kind: 'run', id, ...(trial ? { trial } : {}) } })}
          onSkill={(name) => go({ screen: 'skills', select: { name, tab: 'content' } })}
          onSkillHistory={(name) => go({ screen: 'skills', select: { name, tab: 'history' } })}
          team={team}
        />
      );
      case 'evals': return <EvalsScreen key={evalsVisit} untested={overview.evidence.untested} {...(evalOpen ? { open: evalOpen } : {})} team={team} onTeam={refreshTeam} onSkill={(name) => go({ screen: 'skills', select: { name, tab: 'content' } })} onViewing={onViewing} onPlace={setEvalsPlace}
        onCompare={(c) => go({ screen: 'workflows', entry: c.entry, compare: { before: c.before, after: c.after } })} />;
      case 'inbox': return <InboxScreen team={team} onTeam={refreshTeam} onPlan={setRequest} onGo={go} />;
      case 'settings': return <SettingsScreen key={settingsTab} scan={scan} team={team} onTeam={refreshTeam} onConnect={() => setConnecting(true)} initialTab={settingsTab} />;
    }
  };

  const endTour = (state: 'done' | 'skipped', exit: TourExit = { to: 'skills' }) => {
    setTour((t) => (t ? { ...t, state, show: false } : t));
    void bridge().api.setOnboarding({ state }).catch(() => {});
    if (state === 'skipped') setToast({ text: 'Tour skipped · Settings › General' });
    if (exit.to === 'agent-settings') { setSettingsTab('agent'); go({ screen: 'settings' }); }
    else go({ screen: 'skills', ...(exit.to === 'skills' && exit.select ? { select: exit.select } : {}) });
    if (exit.to === 'add') setAdding(true);
  };
  // Nothing shows until it is known whether the tour opens, so the app never flashes behind it.
  if (!tour) return <div className="h-full bg-void" />;
  if (tour.show) {
    return (
      <Onboarding
        start={tour.step}
        scan={scan}
        overview={overview}
        error={error}
        loading={loading}
        onRescan={() => rescan(true)}
        onSkip={() => endTour('skipped')}
        onDone={(exit) => endTour('done', exit)}
      />
    );
  }

  return (
    <div className="flex h-full bg-void text-bone">
      <Sidebar
        screen={screen}
        onScreen={(s) => { setSettingsTab('general'); go({ screen: s }); }}
        onTeamSettings={() => { setSettingsTab('team'); go({ screen: 'settings' }); }}
        team={team?.status ?? overview?.team}
        onConnect={() => setConnecting(true)}
        onTeamRetry={() => loadTeam(true)}
        scannedAt={scan?.scannedAt}
        home={scan?.home}
        folders={scan?.locations}
        loading={loading}
        onRescan={() => rescan(true)}
        onQuickJump={() => setJumping(true)}
      />
      <main className="flex min-w-0 flex-1 flex-col">
        {screen === 'workflows' || screen === 'evals' || screen === 'inbox' ? (
          <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line px-5 text-[13px]" data-testid="view-bar">
            {/* Real targets: 32 px tall, never under a drag region (the bar has none). */}
            <button type="button" className="no-drag flex h-8 items-center gap-1.5 rounded-md px-2 font-medium text-fog hover:bg-ink hover:text-bone" data-testid="view-back"
              onClick={() => go({ screen: 'skills', ...(back ? { select: { name: back, tab: screen === 'workflows' ? 'map' : 'check' } } : {}) })}>
              <Icon name="back" />{back ?? 'Skills'}
            </button>
            <span className="text-grave" aria-hidden>/</span>
            {screen === 'evals' && evalsPlace === 'one' ? (
              <>
                <button type="button" className="no-drag flex h-8 items-center rounded-md px-2 font-medium text-fog hover:bg-ink hover:text-bone" data-testid="view-list" onClick={toEvalsList}>{EVALS_LIST_LABEL}</button>
                <span className="text-grave" aria-hidden>/</span>
                <span className="px-2 text-bone">Deep check</span>
              </>
            ) : <span className="px-2 text-bone">{VIEW_LABEL[screen]}</span>}
          </div>
        ) : null}
        <div className="min-h-0 flex-1">{body()}</div>
      </main>
      {connecting ? <ConnectDialog onClose={() => setConnecting(false)} onPaired={() => { refreshTeam(); setToast({ text: `Connected. Nothing on ${WORDS.here} was shared.` }); }} /> : null}
      {jumping ? <QuickJump items={items} onGo={go} onClose={() => setJumping(false)} /> : null}
      {adding && scan ? <AddSheet home={scan.home} onApplied={applied} onClose={() => setAdding(false)} onDone={(s) => go({ screen: 'skills', select: s })} /> : null}
      {request && scan ? (
        <PlanDialog
          load={request.load}
          verb={request.verb}
          intro={request.intro}
          home={scan.home}
          onApplied={applied}
          onClose={() => { setRequest(undefined); if (afterSelect) go({ screen: 'skills', select: { name: afterSelect } }); setAfterSelect(undefined); }}
        />
      ) : null}
      {toast ? <Toast onClose={() => setToast(undefined)} {...(toast.undo ? { action: { label: 'Undo', run: () => { if (toast.undo) undo(toast.undo); } } } : {})}>{toast.text}</Toast> : null}
    </div>
  );
}
