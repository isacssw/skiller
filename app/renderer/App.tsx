import { Suspense, createElement, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { ScanResult } from '../../src/core/types.ts';
import type { ActionView, OnboardingView, Overview, TeamView, ToolSkillKind } from '../../src/engine/types.ts';
import { bridge } from './bridge.ts';
import type { TourExit } from './screens/onboarding/Onboarding.tsx';
import type { SettingsTab } from './screens/settings/SettingsScreen.tsx';
import { SessionsLoading, SessionsScreen } from './screens/sessions/SessionsScreen.tsx';
import { SkillsLoading, SkillsScreen } from './screens/skills/SkillsScreen.tsx';
import { VIEW_LABEL, placeForKey, type EvalOpen, type NewSkillStart, type Screen, type SkillSelect, type SkillsFocus, type Target } from './shell/nav.logic.ts';
import { QuickJump } from './shell/QuickJump.tsx';
import { inboxBadge } from './shell/inbox.logic.ts';
import { jumpItems } from './shell/quickjump.logic.ts';
import { Sidebar } from './shell/Sidebar.tsx';
import { Icon, PlanDialog, Toast, actionLine, type PlanRequest, WORDS } from './ui/index.ts';
import { usePresence } from './ui/motion.ts';

/** Code-splits a screen via React.lazy, and renders it synchronously once preloaded so switching never hits Suspense throttle. */
function lazyScreen<P extends object>(load: () => Promise<(props: P) => ReactElement>) {
  let resolved: ((props: P) => ReactElement) | undefined;
  const Lazy = lazy(() => load().then((Comp) => { resolved = Comp; return { default: Comp }; }));
  const Screen = (props: P): ReactNode => (resolved ? createElement(resolved, props) : createElement(Lazy, props));
  return { Screen, preload: () => { void load().then((Comp) => { resolved = Comp; }); } };
}

const evalsLazy = lazyScreen(async () => (await import('./screens/evals/EvalsScreen.tsx')).EvalsScreen);
const inboxLazy = lazyScreen(async () => (await import('./screens/inbox/InboxScreen.tsx')).InboxScreen);
const settingsLazy = lazyScreen(async () => (await import('./screens/settings/SettingsScreen.tsx')).SettingsScreen);
const EvalsScreen = evalsLazy.Screen;
const InboxScreen = inboxLazy.Screen;
const SettingsScreen = settingsLazy.Screen;
const Onboarding = lazy(() => import('./screens/onboarding/Onboarding.tsx').then((m) => ({ default: m.Onboarding })));
const AddSheet = lazy(() => import('./shell/AddSheet.tsx').then((m) => ({ default: m.AddSheet })));
const ConnectDialog = lazy(() => import('./shell/ConnectDialog.tsx').then((m) => ({ default: m.ConnectDialog })));

const EMPTY_INBOX = { count: 0, words: '' };

export function App() {
  // Undefined until it is known whether this computer keeps session logs: with some the app opens on Sessions, the
  // daily question; with none, on Skills. Going anywhere first settles it.
  const [destination, setDestination] = useState<Screen>();
  const [logs, setLogs] = useState<boolean>();
  const [back, setBack] = useState<string>();
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [focus, setFocus] = useState<SkillsFocus>();
  const [evalOpen, setEvalOpen] = useState<EvalOpen>();
  const [evalsVisit, setEvalsVisit] = useState(0);
  const [evalsPlace, setEvalsPlace] = useState<'list' | 'one'>('list');
  const [scan, setScan] = useState<ScanResult>();
  const [overview, setOverview] = useState<Overview>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [jumping, setJumping] = useState(false);
  // ⌘K opens it at once; a click on Jump to… lets it pop in.
  const [jumpByKey, setJumpByKey] = useState(false);
  // The Add sheet: closed, open, or open on New skill with a name and line filled in.
  const [adding, setAdding] = useState<boolean | NewSkillStart>(false);
  const [request, setRequest] = useState<PlanRequest>();
  // `on`: the screen a note is about. It goes when you leave it, so it never reads as said of the next one. One with Undo
  // is about your files and may be the only way back, so it stays its time wherever you go. `stay`: Undo doesn't open Skills.
  const [toast, setToast] = useState<{ text: string; undo?: string; stay?: boolean; on?: Screen }>();
  // The last toast stays a moment after it goes, so it can sink away instead of vanishing.
  const toastShow = usePresence(!!toast, 140);
  const lastToast = useRef(toast);
  if (toast) lastToast.current = toast;
  const shownToast = toast ?? lastToast.current;
  // A note with nothing to act on fades after 5 seconds, so it never sits over a control; one with Undo stays 12,
  // long enough to Undo.
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(undefined), toast.undo ? 12_000 : 5_000);
    return () => clearTimeout(timer);
  }, [toast]);
  const [select, setSelect] = useState<SkillSelect & { n: number }>();
  const [team, setTeam] = useState<TeamView>();
  const [connecting, setConnecting] = useState(false);
  // The first-launch tour: read once at start, and again when Settings › General starts it over.
  const [tour, setTour] = useState<OnboardingView>();
  useEffect(() => {
    const read = () => { bridge().api.onboarding().then(setTour, () => setTour({ state: 'done', step: 'skills', show: false })); };
    read();
    window.addEventListener('skiller-tour', read);
    return () => window.removeEventListener('skiller-tour', read);
  }, []);

  /** The team as this Mac sees it (cached when offline), and the counts (Skills' strip, the Inbox) that depend on it. */
  // withOverview 'paired': the counts are read again only when there is a team to count (a rescan reads them itself).
  const loadTeam = useCallback((sync = false, withOverview: boolean | 'paired' = true) => {
    const api = bridge().api;
    void (sync ? api.teamSync() : api.teamView()).then(
      (view) => { setTeam(view); return withOverview === true || (withOverview === 'paired' && view.me !== null); },
      () => withOverview === true,
    ).then((again) => { if (again) void api.overview().then(setOverview, () => {}); });
  }, []);
  const refreshTeam = useCallback(() => loadTeam(false, true), [loadTeam]);
  const inbox = useMemo(() => inboxBadge(team), [team]);
  const inboxProp = inbox ?? EMPTY_INBOX;
  const paired = inbox !== undefined;
  const screen = destination === 'inbox' && !paired ? 'skills' : destination ?? 'sessions';
  const screenNow = useRef(screen);
  screenNow.current = screen;
  useEffect(() => { setToast((t) => (t?.on && t.on !== screen ? undefined : t)); }, [screen]);
  // The main process follows the team server's events and says when anything changed.
  useEffect(() => bridge().team.subscribe(() => loadTeam(false, true)), [loadTeam]);

  /** Scans again; the team rows read your copies too, so they are read again with it (local edits, Suggest change). */
  const rescan = useCallback((withTeam = false) => {
    setLoading(true);
    if (withTeam) loadTeam(false, 'paired');
    const api = bridge().api;
    api.scan()
      .then(async (result) => { const next = await api.overview(); setScan(result); setOverview(next); setError(undefined); })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [loadTeam]);
  useEffect(() => {
    void bridge().api.usage().then((u) => u.sources.length > 0, () => false).then((some) => {
      setLogs(some);
      setDestination((d) => d ?? (some ? 'sessions' : 'skills'));
    });
  }, [scan]);
  // Startup: teamView in parallel with scan; the overview again once a paired team has loaded, so its counts are current.
  useEffect(() => rescan(true), [rescan]);
  // Warm secondary navigation screens after startup settles so switching never hits a Suspense delay.
  const warmed = useRef(false);
  useEffect(() => {
    if (!scan || warmed.current) return;
    warmed.current = true;
    const t = setTimeout(() => { evalsLazy.preload(); settingsLazy.preload(); inboxLazy.preload(); }, 800);
    return () => clearTimeout(t);
  }, [scan]);

  const go = useCallback((target: Target, fromSkill?: string) => {
    setBack(fromSkill);
    setFocus(target.screen === 'skills' && target.focus ? { ...target.focus } : undefined);
    const pick = target.screen === 'skills' ? target.select : undefined;
    // A new target drops the last pick: a jump's focus must not reopen the skill you came back to.
    setSelect((s) => (pick ? { ...pick, n: (s?.n ?? 0) + 1 } : undefined));
    const opening = target.screen === 'evals' ? target.open : undefined;
    setEvalOpen(opening);
    if (target.screen === 'evals') { setEvalsPlace(opening ? 'one' : 'list'); setEvalsVisit((n) => n + 1); }
    setDestination(target.screen);
  }, []);

  /** After any write: scan again, and say what happened, with Undo when it can be undone. */
  const [afterSelect, setAfterSelect] = useState<string>();
  // `undoHere`: the screen says what changed in place, with its own Undo, so no toast repeats it.
  const announce = useCallback((a: ActionView, undoHere = false, stay = false) => {
    rescan(true);
    if (undoHere) return;
    setToast({ text: actionLine(a), ...(a.canUndo ? { undo: a.id, stay } : {}) });
  }, [rescan]);
  // From a dialog: once it closes, Skills selects what it changed.
  const applied = useCallback((a: ActionView) => { announce(a); setAfterSelect(a.select ?? undefined); }, [announce]);
  const undo = useCallback((id: string, stay = false) => {
    setToast({ text: 'Undoing…' });
    bridge().api.undo(id)
      .then((a) => { rescan(true); const leave = a.select && !stay; setToast({ text: actionLine(a), on: leave ? 'skills' : screenNow.current }); if (leave && a.select) go({ screen: 'skills', select: { name: a.select } }); })
      .catch((e: unknown) => setToast({ text: e instanceof Error ? e.message : String(e), on: screenNow.current }));
  }, [rescan, go]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The tour has no ⌘K: it would open behind it, then pop up when the tour ends.
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !document.querySelector('[data-testid="tour"]')) { e.preventDefault(); setJumpByKey(true); setJumping((j) => !j); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // ⌘1, ⌘2, ⌘3 (⌘4 Inbox with a team) and ⌘, open the places in the sidebar, as its tooltips say. Not over the tour or a
  // dialog: a dialog owns the keys while it is open.
  const toPlace = useRef<(s: Screen) => void>(undefined);
  // A screen reached by its key shows at once; from the sidebar it rises in (styles.css, .screen-in).
  const byKey = useRef(false);
  // Read once per visit, so a later click on the same screen doesn't play its rise again.
  const visit = useRef<{ screen?: Screen; instant: boolean }>({ instant: false });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.defaultPrevented) return;
      const place = placeForKey(e.key, paired);
      if (!place || document.querySelector('[data-testid="tour"], [role="dialog"]')) return;
      e.preventDefault();
      byKey.current = true;
      toPlace.current?.(place);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paired]);

  // A click on an update notification opens Settings › General, where About shows the update. `go` only sets state.
  useEffect(() => bridge().appUpdate.onOpen(() => { setSettingsTab('general'); go({ screen: 'settings' }); }), [go]);
  // ⌘K lists your skills, and a tool's only when Settings › Folders shows its kind.
  const [toolKinds, setToolKinds] = useState<ToolSkillKind[]>([]);
  useEffect(() => {
    const load = () => { void bridge().api.settings().then((s) => setToolKinds(s.toolSkills), () => {}); };
    load();
    window.addEventListener('skiller-settings', load);
    return () => window.removeEventListener('skiller-settings', load);
  }, []);
  const items = useMemo(() => jumpItems(scan, toolKinds, paired), [scan, toolKinds, paired]);

  // Stable callbacks for memoized SkillsScreen so App-level overlays (toast, ⌘K, dialogs) don't re-render the list.
  const selectRef = useRef(select);
  selectRef.current = select;
  const clearFocus = useCallback(() => setFocus(undefined), []);
  const openAdd = useCallback(() => setAdding(true), []);
  const onSkillsChanged = useCallback(() => rescan(true), [rescan]);
  const openEvals = useCallback(
    (open: EvalOpen, skill?: string) => go({ screen: 'evals', open }, skill ?? (open.kind === 'draft' && open.target.kind === 'skill' ? open.target.id : selectRef.current?.name)),
    [go],
  );
  const openAgentSettings = useCallback(() => { setSettingsTab('agent'); go({ screen: 'settings' }); }, [go]);
  const openSkill = useCallback((select: SkillSelect) => go({ screen: 'skills', select }), [go]);
  const openSkills = useCallback(() => go({ screen: 'skills' }), [go]);
  const say = useCallback((text: string, on: Screen = screenNow.current) => setToast({ text, on }), []);
  const openInbox = useCallback(() => go({ screen: 'inbox' }), [go]);
  const missing = overview?.reach.agents;

  if (visit.current.screen !== screen) visit.current = { screen, instant: byKey.current };
  const body = () => {
    if (error) return <div role="alert" className="p-10 text-sm text-blood-hot">Something went wrong: {error}</div>;
    if (!scan || !overview) return screen === 'sessions' ? <SessionsLoading /> : screen === 'skills' ? <SkillsLoading /> : <div className="p-10 text-sm text-grave">Reading your skills…</div>;
    return (
      <>
        <div
          className={screen === 'skills' ? 'screen-in h-full' : 'pointer-events-none invisible fixed inset-0 -z-10 overflow-hidden [content-visibility:hidden]'}
          data-instant={(screen === 'skills' && visit.current.instant) || undefined}
          aria-hidden={screen !== 'skills' || undefined}
          inert={screen !== 'skills' || undefined}
        >
          <SkillsScreen
            active={screen === 'skills'}
            scan={scan}
            toolKinds={toolKinds}
            focus={focus}
            select={select}
            onClearFocus={clearFocus}
            onAdd={openAdd}
            onPlan={setRequest}
            onApplied={announce}
            onUndo={undo}
            onChanged={onSkillsChanged}
            onEvals={openEvals}
            onAgentSettings={openAgentSettings}
            inbox={inboxProp}
            onInbox={openInbox}
            missing={missing}
            team={team}
            onTeam={refreshTeam}
          />
        </div>
        {screen === 'skills' ? null : (
        <div key={screen} className="screen-in h-full" data-instant={visit.current.instant || undefined}>
        <Suspense fallback={null}>
          {screen === 'sessions' ? <SessionsScreen scan={scan} logs={logs} onSkill={openSkill} onSkills={openSkills} onNewSkill={setAdding} onPlan={setRequest} onAgentSettings={openAgentSettings} onSay={say} /> : null}
          {screen === 'evals' ? (
            <EvalsScreen key={evalsVisit} {...(evalOpen ? { open: evalOpen } : {})} team={team} onTeam={refreshTeam}
              onSkill={(name: string, options?: Pick<SkillSelect, 'suiteId' | 'fixRun'>) => go({ screen: 'skills', select: { name, tab: 'check', ...options } })} onPlace={setEvalsPlace} />
          ) : null}
          {screen === 'inbox' ? <InboxScreen team={team} onTeam={refreshTeam} onPlan={setRequest} onGo={go} /> : null}
          {screen === 'settings' ? <SettingsScreen key={settingsTab} scan={scan} team={team} onTeam={refreshTeam} onConnect={() => setConnecting(true)} initialTab={settingsTab} /> : null}
        </Suspense>
        </div>
        )}
      </>
    );
  };

  toPlace.current = (s: Screen) => { setSettingsTab('general'); go({ screen: s }); };

  const endTour = (state: 'done' | 'skipped', exit: TourExit = { to: 'skills' }) => {
    setTour((t) => (t ? { ...t, state, show: false } : t));
    void bridge().api.setOnboarding({ state }).catch(() => {});
    if (state === 'skipped') setToast({ text: 'Tour skipped · Settings › General', on: 'skills' });
    if (exit.to === 'agent-settings') { setSettingsTab('agent'); go({ screen: 'settings' }); }
    else go({ screen: 'skills', ...(exit.to === 'skills' && exit.select ? { select: exit.select } : {}) });
    if (exit.to === 'add') setAdding(true);
  };
  // Nothing shows until it is known whether the tour opens, so the app never flashes behind it.
  if (!tour) return <div className="h-full bg-void" />;
  if (tour.show) {
    return (
      <Suspense fallback={<div className="h-full bg-void" />}>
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
      </Suspense>
    );
  }

  return (
    <div className="mood flex h-full text-bone" onPointerDown={() => { byKey.current = false; }}>
      <Sidebar
        screen={screen}
        onScreen={(s) => toPlace.current?.(s)}
        onTeamSettings={() => { setSettingsTab('team'); go({ screen: 'settings' }); }}
        team={team?.status ?? overview?.team}
        onConnect={() => setConnecting(true)}
        onTeamRetry={() => loadTeam(true)}
        scannedAt={scan?.scannedAt}
        home={scan?.home}
        folders={scan?.locations}
        loading={loading}
        onRescan={() => rescan(true)}
        onQuickJump={() => { setJumpByKey(false); setJumping(true); }}
      />
      <main className="flex min-w-0 flex-1 flex-col">
        {(screen === 'evals' && evalsPlace === 'one') || screen === 'inbox' ? (
          <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line px-5 text-[13px]" data-testid="view-bar">
            {/* Real targets: 32 px tall, never under a drag region (the bar has none). */}
            <button type="button" className="no-drag flex h-8 items-center gap-1.5 rounded-md px-2 font-medium text-fog hover:bg-ink hover:text-bone" data-testid="view-back"
              onClick={() => go({ screen: 'skills', ...(back ? { select: { name: back, tab: 'check' } } : {}) })}>
              <Icon name="back" />{back ?? 'Skills'}
            </button>
            <span className="text-grave" aria-hidden>/</span>
            {screen === 'evals' ? (
              <>
                <button type="button" className="no-drag flex h-8 items-center rounded-md px-2 font-medium text-fog hover:bg-ink hover:text-bone" data-testid="view-list" onClick={() => go({ screen: 'evals' })}>{VIEW_LABEL.evals}</button>
                <span className="text-grave" aria-hidden>/</span>
                <span className="px-2 text-bone">Result</span>
              </>
            ) : <span className="px-2 text-bone">{VIEW_LABEL[screen]}</span>}
          </div>
        ) : null}
        {/* Skills stays mounted while hidden, so it rises in from its class instead of a remount. */}
        <div className="min-h-0 flex-1">{body()}</div>
      </main>
      <Suspense fallback={null}>
        {connecting ? <ConnectDialog onClose={() => setConnecting(false)} onPaired={() => { refreshTeam(); say(`Connected. Nothing on ${WORDS.here} was shared.`); }} /> : null}
        {adding && scan ? <AddSheet {...(typeof adding === 'object' ? { start: adding } : {})} home={scan.home} onApplied={applied} onClose={() => setAdding(false)} onDone={(s) => go({ screen: 'skills', select: s })} /> : null}
      </Suspense>
      {jumping ? <QuickJump instant={jumpByKey} items={items} onGo={go} onClose={() => setJumping(false)} /> : null}
      {request && scan ? (
        <PlanDialog
          load={request.load}
          verb={request.verb}
          intro={request.intro}
          home={scan.home}
          onApplied={request.stay ? (a) => announce(a, false, true) : applied}
          onClose={() => { setRequest(undefined); if (afterSelect) go({ screen: 'skills', select: { name: afterSelect } }); setAfterSelect(undefined); }}
        />
      ) : null}
      {shownToast && toastShow.shown ? (
        <Toast key={shownToast.text} leaving={toastShow.leaving} life={shownToast.undo ? 12_000 : undefined} onClose={() => setToast(undefined)}
          {...(shownToast.undo ? { action: { label: 'Undo', run: () => { if (shownToast.undo) undo(shownToast.undo, shownToast.stay); } } } : {})}>{shownToast.text}</Toast>
      ) : null}
    </div>
  );
}
