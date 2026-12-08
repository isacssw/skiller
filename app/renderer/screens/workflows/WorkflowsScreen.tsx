import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import type { BuiltWorkflow, Call, ScanResult, Workflow, WorkflowEdge, WorkflowEntry, WorkflowNode } from '../../../../src/core/types.ts';
import { bridge } from '../../bridge.ts';
import type { RunCompare, ScoreView, TeamView } from '../../../../src/engine/types.ts';
import { Badge, Button, DraftEvalMenu, LoopStepper, loopSteps, DrawerClose, behindDrawer, cx, drawerClass, errorText, Eyebrow, Input, PageHeader, Segmented, Select, Toast, useDrawerFocus, usePopover, Popover, WORDS } from '../../ui/index.ts';
// Not in ui/index.ts yet (another change owns that file): imported from its own module.
import { arrowHead, edgePath, layout, NODE_H, sectionsOf, sequenceOf, shortLabel, type Placed } from './layout.logic.ts';
import { nextStep } from './compare.logic.ts';
import { ComparePanel } from './ComparePanel.tsx';
import { RunInspector } from './RunInspector.tsx';
import { changedSince, headline, primaryAction, rev } from './scores.logic.ts';
import { ScoreStrip } from './ScoreStrip.tsx';
import { WorkflowBuilder } from './WorkflowBuilder.tsx';
import {
  defaultView, findMatches, focusOn, groupEntries, headerTones, isArrow, moveInList, moveInMap, oneHop, pickDefault, teamScoreTargets, yourSkillNames, type WorkflowScope,
} from './workflows.logic.ts';

// The map draws in the icon's colours (docs/design/style.md). SVG can't read Tailwind classes, so they are here too.
const C = { void: '#09090b', panel: '#0f0f11', ink: '#17171b', line: '#2e2e35', edge: '#52525b', grave: '#8e8e98', fog: '#a1a1aa', bone: '#ececef', blood: '#e01e37', bloodHot: '#ec3a50', bloodText: '#ff8f9c' };

/** How a call was written. Told apart by stroke pattern as well as colour, so the legend works without colour. */
const VIA: Record<Call['via'], { color: string; dash?: string; label: string }> = {
  name: { color: C.bone, label: 'bold name' },
  list: { color: C.bone, dash: '6 4', label: 'listed title' },
  code: { color: C.fog, label: 'code span' },
  path: { color: C.fog, dash: '2 4', label: 'file path' },
  link: { color: C.fog, dash: '6 4', label: 'markdown link' },
};

/** Fill, outline and text per kind: the entry is bone, skills a raised tile, docs an outline; missing is blood. */
const NODE_LOOK = (node: Placed): { fill: string; stroke: string; text: string } => {
  if (node.missing) return { fill: C.void, stroke: C.blood, text: C.bloodHot };
  if (node.group === 'entry') return { fill: C.bone, stroke: C.bone, text: C.void };
  if (node.kind === 'doc') return { fill: C.void, stroke: C.line, text: C.fog };
  return { fill: C.ink, stroke: C.line, text: C.bone };
};

type View = 'map' | 'list';
/** What the detail panel shows: one node, or one edge (every call from one file to another). */
type Selection = { node: string } | { edge: { from: string; to: string } };

const edgeKey = (e: { from: string; to: string }) => `${e.from}>${e.to}`;
/** A call's file as people know it: from the skill folder on (`bald-mode/playbooks/bug-fix.md`). */
const shortFile = (file: string) => file.replace(/^.*\/skills\//, '');

type Props = {
  scan: ScanResult;
  initialEntry?: string | undefined;
  /** Two runs to open Before / after on, expanded (from a run's Compare before / after). */
  initialCompare?: { before: string; after: string } | undefined;
  /** `tasks`: a quick draft's task count; null leaves it to the agent. */
  onDraftEval: (entry: string, tasks: number | null) => void;
  onOpenSuite: (suiteId: string) => void;
  onOpenRun: (runId: string, trial?: { task: string; attempt: number }) => void;
  /** Opens a skill's drawer on Content, where the agent's proposal shows. */
  onSkill?: (name: string) => void;
  /** Opens a skill's drawer on History: what changed in it between two runs. */
  onSkillHistory?: (name: string) => void;
  /** The team, when this Mac is paired: the Team scope shows its workflows and scores, read-only. */
  team?: TeamView | undefined;
};

/**
 * `initialEntry` opens a given workflow (from ⌘K); otherwise the first listed, bald-mode's bug-fix playbook. The Team
 * scope reads the team's workflows and their score strip from its server: read-only, for every member.
 */
export function WorkflowsScreen({ scan, initialEntry, initialCompare, onDraftEval, onOpenSuite, onOpenRun, onSkill, onSkillHistory, team }: Props) {
  const teamName = team && team.status.state !== 'unpaired' ? team.status.team : undefined;
  const [scope, setScope] = useState<WorkflowScope>('private');
  const onTeam = scope === 'team' && teamName !== undefined;
  /** The team as last synced, while the Team scope shows: a sync re-reads its scores. */
  const teamNow = onTeam ? team : undefined;
  const [entries, setEntries] = useState<WorkflowEntry[]>();
  const [entry, setEntry] = useState('');
  const [workflow, setWorkflow] = useState<Workflow>();
  const [error, setError] = useState<string>();
  const [view, setView] = useState<View>('map');
  /** You picked Map or List: a workflow you open next keeps it instead of its default (List for a big map). */
  const viewPicked = useRef(false);
  const pickView = (v: View) => { viewPicked.current = true; setView(v); };
  const [selection, setSelection] = useState<Selection>();
  const [cursor, setCursor] = useState<string>();
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const [focusing, setFocusing] = useState(false);
  const [fit, setFit] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const findButton = useRef<HTMLButtonElement>(null);
  const [scores, setScores] = useState<ScoreView>();
  /** Why the scores couldn't be read (the team server offline, say), so the strip doesn't claim there are no runs. */
  const [scoresError, setScoresError] = useState<string>();
  /** The scope and workflow the last score read was for. */
  const errorFor = useRef<string>(undefined);
  /** The workflow `scores` were read for: until it is the one showing, the header's actions wait. */
  const [scoresFor, setScoresFor] = useState<string>();
  const [viewing, setViewing] = useState<string>();
  const [starting, setStarting] = useState(false);
  const [runError, setRunError] = useState<string>();
  /** The builder, open for a new workflow or for the one you built that is showing. */
  const [building, setBuilding] = useState<'new' | 'edit'>();
  /** A workflow you just deleted, for the Undo toast. */
  const [deleted, setDeleted] = useState<BuiltWorkflow>();
  /** Bumped after a workflow is saved, deleted or put back, so the list is read again. */
  const [listed, setListed] = useState(0);
  const yours = useMemo(() => yourSkillNames(scan.skills), [scan]);

  useEffect(() => {
    if (!entry) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const teamRead = async (): Promise<ScoreView | undefined> => {
      let last: ScoreView | undefined;
      for (const target of teamScoreTargets(entries?.find((e) => e.id === entry))) {
        last = await bridge().api.teamScores(target);
        if (last.suite) return last;
      }
      return last;
    };
    const read = () => {
      (onTeam ? teamRead() : bridge().api.scores({ kind: 'workflow', id: entry })).then((v) => {
        if (stopped) return;
        setScores(v);
        setScoresError(undefined);
        setScoresFor(entry);
        if (v?.running) timer = setTimeout(read, 1500);
      }, (e: unknown) => { if (!stopped) { setScores(undefined); setScoresError(errorText(e)); setScoresFor(entry); } });
    };
    setViewing(undefined);
    // Another workflow or scope: the last one's read error is not this one's. A re-read of the same one keeps it
    // until the read answers, so an offline team never flashes "No eval runs yet".
    const key = `${onTeam ? 'team' : 'mac'}:${entry}`;
    if (errorFor.current !== key) setScoresError(undefined);
    errorFor.current = key;
    read();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [entry, scan, onTeam, entries, teamNow]);
  // Before / after: this Mac's runs of the suite. Picks reset when the suite changes; a baseline or threshold
  // change reads it again.
  const [compare, setCompare] = useState<RunCompare>();
  const [picks, setPicks] = useState<{ before?: string; after?: string }>(initialCompare ?? {});
  /** The suite the picks were made for: a change of suite clears them, the first load doesn't. */
  const pickedFor = useRef<string | undefined>(undefined);
  const [compareAgain, setCompareAgain] = useState(0);
  const compareSuite = onTeam ? undefined : scores?.suite?.id;
  const finishedRuns = scores?.points.length ?? 0;
  useEffect(() => {
    const keep = pickedFor.current === undefined && initialCompare !== undefined;
    if (compareSuite) pickedFor.current = compareSuite;
    if (!keep) setPicks({});
  }, [compareSuite, initialCompare]);
  useEffect(() => {
    if (!compareSuite || scores?.running) { if (!compareSuite) setCompare(undefined); return; }
    let stopped = false;
    bridge().api.compareRuns({ suiteId: compareSuite, ...picks }).then((c) => { if (!stopped) setCompare(c); }, () => { if (!stopped) setCompare(undefined); });
    return () => { stopped = true; };
  }, [compareSuite, picks, compareAgain, finishedRuns, scores?.running]);
  const markBaseline = (runId: string) => {
    if (!compareSuite) return;
    bridge().api.markBaseline({ suiteId: compareSuite, runId }).then(() => { setPicks({}); setCompareAgain((n) => n + 1); }, (e: unknown) => setRunError(e instanceof Error ? e.message : String(e)));
  };
  const viewed = scores?.points.find((p) => p.run === viewing);
  const changed = useMemo(() => (viewed && scores ? new Set(changedSince(viewed.revisions, scores.current)) : undefined), [viewed, scores]);
  const action = primaryAction(scores);
  const runEval = () => {
    const suite = scores?.suite;
    if (!suite || suite.approved === null) return;
    setStarting(true);
    setRunError(undefined);
    bridge().api.startRun({ suiteId: suite.id, version: suite.approved, scope: 'all' })
      .then((r) => onOpenRun(r.manifest.id), (e: unknown) => setRunError(e instanceof Error ? e.message : String(e)))
      .finally(() => setStarting(false));
  };

  useEffect(() => {
    setError(undefined);
    (onTeam ? bridge().api.teamWorkflows() : bridge().api.workflows())
      .then((list) => { setEntries(list); setEntry((e) => (e && list.some((x) => x.id === e) ? e : pickDefault(list, initialEntry))); })
      .catch((e: unknown) => { setEntries(undefined); setWorkflow(undefined); setError(e instanceof Error ? e.message : String(e)); });
  }, [scan, initialEntry, onTeam, listed]);

  /** After Save or Undo: show that workflow, from a list read again. */
  const show = (w: Workflow) => { setBuilding(undefined); setEntry(w.id); setListed((n) => n + 1); };
  const remove = () => {
    if (workflow?.kind !== 'built' || !workflow.built) return;
    setRunError(undefined);
    bridge().api.deleteWorkflow(workflow.built.id)
      .then((gone) => { setDeleted(gone); setEntry(''); setListed((n) => n + 1); }, (e: unknown) => setRunError(errorText(e)));
  };
  const undoDelete = () => {
    const gone = deleted;
    setDeleted(undefined);
    if (gone) bridge().api.restoreWorkflow(gone).then(show, (e: unknown) => setRunError(errorText(e)));
  };

  useEffect(() => {
    if (!entry || !entries?.some((e) => e.id === entry)) return;
    setWorkflow(undefined);
    (onTeam ? bridge().api.teamWorkflow(entry) : bridge().api.workflow(entry))
      .then((w) => {
        // Nothing is selected on load: the verdict, the scores and the map lead. The entry holds the keyboard cursor,
        // and its detail is one click (or Enter) away.
        setWorkflow(w); setSelection(undefined); setCursor(w.entry); setError(undefined);
        if (!viewPicked.current) setView(defaultView(w.nodes.length));
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [entry, entries, scan, onTeam, initialEntry]);

  const selectedNode = selection && 'node' in selection ? selection.node : selection?.edge.from;
  const focusTarget = selectedNode ?? cursor;
  const shown = useMemo(() => (workflow && focusing && focusTarget ? focusOn(workflow, focusTarget) : workflow), [workflow, focusing, focusTarget]);
  /** The map pane's width, so nodes widen to fit their names when there is room. */
  const [room, setRoom] = useState<number>();
  const hasMap = shown !== undefined;
  useEffect(() => {
    if (!hasMap) return;
    const el = body.current;
    if (!el) return;
    // The map sits 22 px in and keeps 2.75 rem clear on the right (see WorkflowMap); measured in 40 px steps so a
    // drag of the window doesn't lay the map out on every pixel.
    const ro = new ResizeObserver(() => setRoom(Math.floor((el.clientWidth - 66) / 40) * 40));
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasMap]);
  const placed = useMemo(() => (shown ? layout(shown, room) : undefined), [shown, room]);
  const sections = useMemo(() => (shown ? sectionsOf(shown) : []), [shown]);
  const listOrder = useMemo(() => sections.flatMap((s) => s.nodes.map((n) => n.id)), [sections]);
  const matches = useMemo(() => (shown ? findMatches(shown, query, listOrder) : []), [shown, query, listOrder]);
  const here = cursor && listOrder.includes(cursor) ? cursor : (focusTarget && listOrder.includes(focusTarget) ? focusTarget : listOrder[0]);

  /** Moves the keyboard cursor and focus to a node in whichever view is showing. */
  const moveTo = (id: string | undefined) => {
    if (!id) return;
    setCursor(id);
    requestAnimationFrame(() => body.current?.querySelector<HTMLElement | SVGElement>(`[data-node="${CSS.escape(id)}"], [data-row="${CSS.escape(id)}"]`)?.focus());
  };
  const selectNode = (id: string) => { setSelection({ node: id }); setCursor(id); };

  const onNodesKey = (e: ReactKeyboardEvent) => {
    if (!isArrow(e.key)) return;
    e.preventDefault();
    moveTo(view === 'map' && placed ? moveInMap(placed.nodes, here, e.key) : moveInList(listOrder, here, e.key));
  };
  // ⌘F opens Find from anywhere while this screen shows.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); setFinding(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Closing Find hands focus back to its button, once the button is back on screen.
  const refocusFind = useRef(false);
  useEffect(() => {
    if (!finding && refocusFind.current) { refocusFind.current = false; findButton.current?.focus(); }
  }, [finding]);

  const onScreenKey = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if (query || finding) { setQuery(''); setFinding(false); return; }
    if (e.defaultPrevented) return;
    const back = here;
    setSelection(undefined);
    // Focus goes back to the node or row the detail was for (in a narrow window the detail hid them).
    if (back && document.activeElement?.closest('aside')) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-node="${CSS.escape(back)}"], [data-row="${CSS.escape(back)}"]`)?.focus());
  };

  const scopeSwitch = teamName ? (
    <Segmented<WorkflowScope> label="Scope" value={scope} options={[{ value: 'private', label: WORDS.Here }, { value: 'team', label: 'Team' }]} onChange={(s) => { setScope(s); setEntry(''); setEntries(undefined); }} />
  ) : null;
  if (entries && entries.length === 0) {
    return (
      <div className="space-y-4 p-10">
        {scopeSwitch}
        <p className="text-[13px] text-grave" data-testid="workflows-none">{onTeam ? `${teamName} shares no skills yet, so it has no workflows.` : 'No skills to start a workflow from.'}</p>
      </div>
    );
  }

  const { yours: built, playbooks, maps: skills } = groupEntries(entries ?? []);
  const comparing = compare && compareSuite === compare.suiteId && compare.runs.length > 0 ? compare : undefined;
  /** One bone button on the screen (see headerTones). */
  // Still reading the list, this workflow's scores, or (for Run eval) its Before / after: no bone button yet, so
  // none flashes and fades as the reads land.
  const reading = scoresFor !== entry || (action === 'run' && !!compareSuite && compare?.suiteId !== compareSuite);
  // A skill changed since the latest run: running again is the next step. Otherwise a failing threshold asks for a
  // change to a skill first (Before / after's Ask the agent leads).
  const latest = scores ? headline(scores.points) : null;
  const skillChanged = !!latest && !!scores && changedSince(latest.revisions, scores.current).length > 0;
  const next = onSkill ? nextStep(comparing, skillChanged) : null;
  const { newWorkflow: newTone, evalAction: evalTone } = headerTones(entries, reading ? null : action, next);
  // Opened from a run's Compare before / after: Before / after comes first, under the header, with the map below.
  const compareFirst = initialCompare !== undefined && entry === initialEntry;
  const comparePanel = comparing ? (
    <ComparePanel
      compare={comparing}
      entry={workflow?.skill}
      workflow={workflow}
      passAt={scores?.suite?.passPolicy.completionAtLeast}
      initialOpen={compareFirst}
      onPick={setPicks}
      onChanged={() => setCompareAgain((n) => n + 1)}
      onOpenRun={(id) => onOpenRun(id)}
      onSkill={onSkill}
      onSkillHistory={onTeam ? undefined : onSkillHistory}
      next={next}
    />
  ) : null;

  return (
    <div className="flex h-full" onKeyDown={onScreenKey}>
      {/* Scrolls as a whole when a short window can't hold the controls, the score strip and the map. */}
      <section className={cx('flex min-w-0 flex-1 flex-col overflow-y-auto', (viewing || (workflow && selection)) && behindDrawer)} aria-label="Workflow map">
        <PageHeader
          title={workflow?.title ?? 'Workflows'}
          summary={
            <>
              <p className="mt-1 text-[13px] text-grave" data-testid="workflow-summary">
                {workflow ? <WorkflowSummary workflow={workflow} /> : error ? <span className="text-blood-hot">{error}</span> : 'Reading…'}
              </p>
            </>
          }
        >
          {onTeam ? <Badge tone="outline">{`${teamName} · read-only`}</Badge> : (
            <>
              <Button tone={newTone} onClick={() => setBuilding('new')} disabled={yours.length === 0}>New workflow</Button>
              {action === 'draft' && scoresFor === entry ? <DraftEvalMenu tone={evalTone} disabled={!workflow} onDraft={(tasks) => onDraftEval(entry, tasks)} /> : null}
              {action === 'review' && scores?.suite ? <Button tone={evalTone} onClick={() => onOpenSuite(scores.suite?.id ?? '')}>Review draft</Button> : null}
              {action === 'run' ? <Button tone={evalTone} className="whitespace-nowrap" disabled={starting} onClick={runEval}>{starting ? 'Starting…' : 'Run eval'}</Button> : null}
              {action === 'view' && scores?.running ? <Button tone={evalTone} onClick={() => onOpenRun(scores.running ?? '')}>View run</Button> : null}
            </>
          )}
        </PageHeader>
        {workflow && scores && !onTeam ? <LoopStepper steps={loopSteps({ approved: scores.suite?.approved != null, runs: scores.points.filter((p) => p.status === 'complete').length, changed: skillChanged, answer: comparing?.verdict ?? null })} className="px-8 pb-3" /> : null}
        <div className="no-drag flex flex-wrap items-center gap-2 px-8 pb-3" aria-label="Workflow controls" role="toolbar">
          {scopeSwitch}
          <label className="flex items-center">
            <Select aria-label="Workflow" className="max-w-72" value={entry} onChange={(e) => setEntry(e.target.value)}>
              {built.length ? (
                <optgroup label="Yours">
                  {built.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
                </optgroup>
              ) : null}
              {playbooks.length ? (
                <optgroup label="Playbooks · from files">
                  {playbooks.map((e) => <option key={e.id} value={e.id}>{e.title} · {e.skill}</option>)}
                </optgroup>
              ) : null}
              <optgroup label="Whole skill maps · from files">
                {skills.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
              </optgroup>
            </Select>
          </label>
          <Segmented<View> label="View" value={view} options={[{ value: 'map', label: 'Map' }, { value: 'list', label: 'List' }]} onChange={pickView} />
          {finding ? (
            <span className="flex items-center gap-2">
              <Input
                autoFocus
                aria-label="Find in workflow"
                placeholder="Find a skill or playbook"
                value={query}
                className="w-56"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && matches[0]) { e.preventDefault(); selectNode(matches[0]); }
                  if (e.key === 'Escape') { e.stopPropagation(); refocusFind.current = true; setQuery(''); setFinding(false); }
                }}
              />
              <span className="text-xs font-medium text-fog" aria-live="polite" data-testid="find-count">{query.trim() ? `${matches.length} found` : ''}</span>
            </span>
          ) : null}
          {/* The map's own tools, as one quiet group: fewer edges in the row above the map. */}
          <div role="group" aria-label="Map tools" className="inline-flex h-8 items-center gap-0.5 rounded-lg border border-line p-0.5">
            {finding ? null : <button ref={findButton} type="button" className={tool(false)} onClick={() => setFinding(true)} title={`Find (${WORDS.mod}F)`}>Find</button>}
            <button type="button" className={tool(focusing)} aria-pressed={focusing} onClick={() => setFocusing((f) => !f)}>Focus</button>
            {view === 'map' ? <button type="button" className={tool(fit)} aria-pressed={fit} onClick={() => setFit((f) => !f)}>Fit</button> : null}
            {view === 'map' ? <Legend /> : null}
          </div>
          {focusing && focusTarget ? <span className="text-xs text-grave" data-testid="focus-note">One hop around {workflow?.nodes.find((n) => n.id === focusTarget)?.label}</span> : null}
          {/* A workflow you built: Edit and Delete wait behind More, so the row stays one row and Delete is never a click away by accident. */}
          {workflow?.kind === 'built' && !onTeam ? (
            <Popover summary="More" label="Workflow actions" summaryClassName="h-8 rounded-lg border border-line px-3 text-[13px] text-fog hover:text-bone" panelClassName="w-44 space-y-1 p-1.5">
              <button type="button" className={menuItem} onClick={() => setBuilding('edit')}>Edit workflow</button>
              <button type="button" className={cx(menuItem, 'text-blood-hot')} onClick={remove}>Delete workflow</button>
            </Popover>
          ) : null}
        </div>
        {runError ? <p role="alert" className="mx-8 mb-2 text-sm font-medium text-blood-hot">{runError}</p> : null}
        {onTeam ? <p className="mx-8 mb-2 text-xs text-grave" data-testid="team-scope-note">{teamName}'s shared skills and its server's runs. Read-only.</p> : null}
        {/* The verdict first: is this workflow getting better? Then the scores over time, then the map. */}
        {comparePanel}
        <ScoreStrip view={scores} selected={viewing} onSelect={setViewing} {...(onTeam ? { noSuite: `${teamName} has no team suite for this workflow yet.` } : {})}
          unread={scoresError ? { whose: onTeam ? `${teamName}'s` : 'this workflow\'s', why: scoresError } : undefined} />
        {viewed && changed ? (
          <div className="mx-8 mb-2 flex flex-wrap items-center gap-3 rounded-xl border border-line-strong bg-panel px-3 py-1.5 text-xs" role="status" data-testid="viewing-run">
            <span className="font-medium text-bone">Viewing run #{viewed.number}</span>
            <span className="text-fog">
              {changed.size === 0 ? 'The map shows this run\'s revisions: the same as today.' : <>The map shows this run's revisions. Changed since: {[...changed].map((n) => `${n} ${rev(viewed.revisions[n] ?? null)} → ${rev(scores?.current[n] ?? null)}`).join(' · ')}</>}
            </span>
            <Button size="sm" tone="ghost" className="ml-auto" onClick={() => setViewing(undefined)}>Back to current</Button>
          </div>
        ) : null}
        <div ref={body} className={cx('min-h-[300px] flex-1', fit && view === 'map' ? 'overflow-hidden' : 'overflow-auto')} onKeyDown={onNodesKey}>
          {shown && placed ? (
            view === 'map'
              ? <WorkflowMap workflow={shown} placed={placed} selection={selection} cursor={here} matches={query.trim() ? new Set(matches) : undefined} changed={changed} fit={fit} onSelect={setSelection} onCursor={setCursor} />
              : <WorkflowList workflow={shown} sections={sections} selected={selectedNode} cursor={here} matches={query.trim() ? new Set(matches) : undefined} changed={changed} onSelect={selectNode} onCursor={setCursor} />
          ) : null}
        </div>
      </section>
      {viewing ? <RunInspector runId={viewing} team={onTeam ? teamName : undefined} onClose={() => setViewing(undefined)} onOpenRun={onTeam ? undefined : onOpenRun} onSkill={onTeam ? undefined : onSkill} onSkillHistory={onTeam ? undefined : onSkillHistory} {...(onTeam || !compare ? {} : { baseline: compare.baseline, onBaseline: markBaseline })} /> : null}
      {building ? (
        <WorkflowBuilder
          editing={building === 'edit' ? workflow?.built : undefined}
          yours={yours}
          taken={built.map((e) => e.id.replace(/^built:/, ''))}
          onSaved={show}
          onClose={() => setBuilding(undefined)}
        />
      ) : null}
      {deleted ? <Toast action={{ label: 'Undo', run: undoDelete }} onClose={() => setDeleted(undefined)}>Deleted {deleted.title}. Its evals stay.</Toast> : null}
      {workflow && selection && !viewing ? <DetailPanel workflow={workflow} selection={selection} onSkill={onTeam ? undefined : onSkill} onSelect={(s) => { setSelection(s); setCursor('node' in s ? s.node : s.edge.from); }} onClose={() => setSelection(undefined)} /> : null}
    </div>
  );
}

function WorkflowSummary({ workflow }: { workflow: Workflow }) {
  const skills = workflow.nodes.filter((n) => n.kind === 'skill' && n.group !== 'entry').length;
  const missing = workflow.nodes.filter((n) => n.missing).length;
  const gone = missing > 0 ? <span className="text-blood-hot"> · {missing} missing</span> : null;
  if (workflow.kind === 'built') {
    // The map right below shows the entry and each step: the line keeps only what it can't, your description and
    // a missing skill.
    const description = workflow.built?.description ?? '';
    return (
      <>
        {description}
        {missing > 0 ? <span className="text-blood-hot">{description ? ' · ' : ''}{missing} missing</span> : null}
      </>
    );
  }
  if (workflow.kind === 'playbook') {
    const stages = workflow.nodes.filter((n) => n.stage !== undefined).sort((a, b) => (a.stage ?? 0) - (b.stage ?? 0)).map((n) => n.label);
    const docs = workflow.nodes.filter((n) => n.kind === 'doc' && n.stage === undefined).length;
    return (
      <>
        {stages.join(' → ')} · {skills} skills · {docs} {docs === 1 ? 'doc' : 'docs'}
        {gone}
      </>
    );
  }
  const docs = workflow.nodes.filter((n) => n.kind === 'doc').length;
  return (
    <>
      {skills} skills · {docs} docs · {workflow.edges.length} calls
      {gone}
    </>
  );
}

/** A choice in a small menu (More). */
const menuItem = 'no-drag block w-full rounded-lg px-2 py-1.5 text-left text-[13px] text-bone hover:bg-ink focus-visible:bg-ink';

/** A button in the map tools group: lit while on. */
const tool = (on: boolean): string => cx('no-drag h-full rounded-md px-2.5 text-xs font-medium', on ? 'bg-ink-hot text-bone' : 'text-fog hover:bg-ink hover:text-bone');

/** What each line pattern means: a disclosure, so the map leads. */
function Legend() {
  const popover = usePopover();
  return (
    <details ref={popover} className="relative">
      <summary className={cx(tool(false), 'flex h-7 cursor-pointer list-none items-center [&::-webkit-details-marker]:hidden')}>Legend</summary>
      <div className="absolute top-9 right-0 z-20 w-64 space-y-2 rounded-xl border border-line-strong bg-panel p-3 text-xs text-fog shadow-2xl shadow-black" aria-label="Legend">
        <p className="text-grave">How each call is written in the file:</p>
        {Object.entries(VIA).map(([k, v]) => (
          <span key={k} className="flex items-center gap-2">
            <svg width="22" height="6" aria-hidden><line x1="1" y1="3" x2="21" y2="3" stroke={v.color} strokeWidth="2" strokeDasharray={v.dash} strokeLinecap="round" /></svg>
            {v.label}
          </span>
        ))}
        <span className="flex items-center gap-2"><Badge tone="blood">MISSING</Badge> referenced, not on disk</span>
        <p className="border-t border-line pt-2 text-grave">On the score plots:</p>
        <span className="block" data-testid="score-key">○ a partial run · ◇ rubric incomplete</span>
      </div>
    </details>
  );
}

function WorkflowMap({ workflow, placed, selection, cursor, matches, changed, fit, onSelect, onCursor }: {
  workflow: Workflow; placed: ReturnType<typeof layout>; selection?: Selection; cursor?: string; matches?: Set<string>; changed?: Set<string> | undefined; fit: boolean;
  onSelect: (s: Selection) => void; onCursor: (id: string) => void;
}) {
  const [hovered, setHovered] = useState<string>();
  const [ring, setRing] = useState<string>();
  const { nodes, columns, width, height } = placed;
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = selection && 'node' in selection ? selection.node : undefined;
  const selectedEdge = selection && 'edge' in selection ? edgeKey(selection.edge) : undefined;
  const focus = hovered ?? selectedNode;
  const neighbours = useMemo(() => (focus ? oneHop(workflow, focus) : new Set<string>()), [workflow, focus]);
  const live = (e: WorkflowEdge) => e.from === focus || e.to === focus || edgeKey(e) === selectedEdge;
  const ordered = [...workflow.edges].sort((a, b) => Number(live(a)) - Number(live(b)));
  const sequence = useMemo(() => sequenceOf(workflow), [workflow]);
  const dim = (id: string) => (matches ? !matches.has(id) : !!focus && !neighbours.has(id));

  return (
    <svg
      width={fit ? '100%' : width}
      height={fit ? '100%' : height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="xMidYMin meet"
      // A map a little too wide for the pane scales down instead of clipping its last column; never below 72%, where
      // its labels stop being readable: past that the pane scrolls sideways.
      style={fit ? undefined : { maxWidth: 'calc(100% - 2.75rem)', minWidth: Math.round(width * 0.72), height: 'auto' }}
      // With the layout's inset, the first column lines up with the header's text (32 px in).
      className="mt-3 mb-4 ml-[22px]"
      role="group"
      aria-label={`Map of the ${workflow.title} workflow. Arrow keys move between nodes, Enter selects, Escape clears.`}
    >
      {columns.map((c) => (
        <text key={c.title} x={c.x} y={20} fill={C.grave} fontSize={11} fontWeight={500}>{c.title}</text>
      ))}
      {sequence.length ? (
        // A workflow you built reads as steps in order: solid arrows, each standing for the call that is its step.
        <g>
          {sequence.map((s) => {
            const from = byId.get(s.from);
            const to = byId.get(s.to);
            if (!from || !to) return null;
            const key = edgeKey(s.edge);
            const picked = key === selectedEdge;
            const on = picked || s.from === focus || s.to === focus;
            const color = picked || on ? C.bone : C.fog;
            const d = edgePath(from, to);
            return (
              <g key={key} data-edge={key} data-step-arrow={`${s.from}>${s.to}`} onClick={() => onSelect({ edge: s.edge })} style={{ cursor: 'pointer' }}>
                <path d={d} fill="none" stroke="transparent" strokeWidth={12} />
                <path d={d} fill="none" stroke={color} strokeWidth={picked ? 2.5 : 1.5} strokeLinecap="round" />
                <path d={arrowHead(to)} fill={color} />
              </g>
            );
          })}
        </g>
      ) : null}
      <g fill="none">
        {sequence.length ? null : ordered.map((e) => {
          const from = byId.get(e.from);
          const to = byId.get(e.to);
          if (!from || !to) return null;
          const on = live(e);
          const picked = edgeKey(e) === selectedEdge;
          const via = e.calls[0]?.via ?? 'path';
          const d = edgePath(from, to, nodes);
          return (
            <g key={edgeKey(e)} data-edge={edgeKey(e)} onClick={() => onSelect({ edge: { from: e.from, to: e.to } })} style={{ cursor: 'pointer' }}>
              <path d={d} stroke="transparent" strokeWidth={12} />
              <path
                d={d}
                stroke={picked ? C.bone : on ? VIA[via].color : C.edge}
                strokeOpacity={on ? 1 : 0.45}
                strokeWidth={picked ? 2.5 : on ? 1.75 : 1.25}
                strokeDasharray={on && !picked ? VIA[via].dash : undefined}
                strokeLinecap="round"
              />
            </g>
          );
        })}
      </g>
      {nodes.map((n) => (
        <NodeBox
          key={n.id}
          node={n}
          active={n.id === selectedNode}
          ringed={n.id === ring}
          changed={n.kind === 'skill' && !!changed?.has(n.label)}
          tabbable={n.id === cursor}
          dim={dim(n.id)}
          onSelect={(id) => { onSelect({ node: id }); onCursor(id); }}
          onHover={setHovered}
          onFocusNode={(keyboard) => { setRing(keyboard ? n.id : undefined); onCursor(n.id); }}
          onBlurNode={() => setRing(undefined)}
        />
      ))}
    </svg>
  );
}

function NodeBox({ node, active, ringed, changed, tabbable, dim, onSelect, onHover, onFocusNode, onBlurNode }: {
  node: Placed; active: boolean; ringed: boolean; changed: boolean; tabbable: boolean; dim: boolean;
  onSelect: (id: string) => void; onHover: (id?: string) => void;
  /** `keyboard`: focus came from the keyboard (`:focus-visible`), so the node draws its focus ring. */
  onFocusNode: (keyboard: boolean) => void; onBlurNode: () => void;
}) {
  const look = NODE_LOOK(node);
  return (
    <g
      transform={`translate(${node.x},${node.y})`}
      onClick={() => onSelect(node.id)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(node.id); } }}
      onMouseEnter={() => onHover(node.id)}
      onMouseLeave={() => onHover(undefined)}
      onFocus={(e) => onFocusNode(e.currentTarget.matches(':focus-visible'))}
      onBlur={onBlurNode}
      tabIndex={tabbable ? 0 : -1}
      style={{ cursor: 'pointer', outline: 'none' }}
      role="button"
      aria-pressed={active}
      aria-label={`${node.stage !== undefined ? (node.stage === 0 ? 'entry playbook' : `stage ${node.stage + 1} playbook`) : node.kind} ${node.label}${node.missing ? ', missing' : ''}${changed ? ', changed since this run' : ''}`}
      data-node={node.id}
      data-dim={dim || undefined}
      data-changed={changed || undefined}
    >
      <title>{node.label}</title>
      {/* An opaque backing, so edges passing behind a dimmed node don't run over its label. */}
      <rect width={node.w} height={NODE_H} rx={7} fill={C.void} />
      <g opacity={dim && !node.missing ? 0.78 : 1}>
      {ringed ? <rect data-focus-ring x={-6} y={-6} width={node.w + 12} height={NODE_H + 12} rx={11} fill="none" stroke={C.bone} strokeWidth={2} strokeDasharray="4 3" /> : null}
      {active ? <rect x={-3.5} y={-3.5} width={node.w + 7} height={NODE_H + 7} rx={10} fill="none" stroke={C.fog} strokeWidth={1.5} /> : null}
      <rect width={node.w} height={NODE_H} rx={7} fill={look.fill} stroke={look.stroke} strokeWidth={1} strokeDasharray={node.missing ? '4 3' : undefined} />
      <text x={10} y={17} fontSize={12} fontWeight={500} fill={look.text} fontFamily="ui-monospace, SF Mono, Menlo, monospace">
        {shortLabel(node, node.missing ? 8 : 0, node.w)}
      </text>
      {changed ? (
        <g transform={`translate(${node.w - 62},6)`}>
          <rect width={54} height={14} rx={4} fill={C.line} />
          <text x={27} y={10.5} textAnchor="middle" fontSize={10} fontWeight={500} fill={C.bone}>changed</text>
        </g>
      ) : null}
      {node.missing ? (
        <g transform={`translate(${node.w - 62},6)`}>
          <rect width={54} height={14} rx={4} fill={C.blood} fillOpacity={0.18} />
          <text x={27} y={10.5} textAnchor="middle" fontSize={10} fontWeight={500} fill={C.bloodText}>missing</text>
        </g>
      ) : null}
      </g>
    </g>
  );
}

function WorkflowList({ workflow, sections, selected, cursor, matches, changed, onSelect, onCursor }: {
  workflow: Workflow; sections: { title: string; nodes: WorkflowNode[] }[]; selected?: string; cursor?: string; matches?: Set<string>; changed?: Set<string> | undefined;
  onSelect: (id: string) => void; onCursor: (id: string) => void;
}) {
  const count = (id: string, side: 'from' | 'to') => workflow.edges.filter((e) => e[side] === id).length;
  return (
    <div className="space-y-5 px-8 py-4" role="group" aria-label={`List of the ${workflow.title} workflow. Arrow keys move between rows, Enter selects, Escape clears.`}>
      {sections.map((s) => (
        <section key={s.title} aria-label={s.title}>
          <Eyebrow>{s.title} ({s.nodes.length})</Eyebrow>
          <ul className="space-y-1">
            {s.nodes.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  data-row={n.id}
                  tabIndex={n.id === cursor ? 0 : -1}
                  aria-pressed={n.id === selected}
                  onClick={() => onSelect(n.id)}
                  onFocus={() => onCursor(n.id)}
                  className={cx(
                    'flex w-full items-center gap-3 rounded-xl border px-3 py-1.5 text-left text-sm',
                    n.id === selected ? 'border-line-strong bg-ink' : 'border-line hover:bg-ink',
                    matches && !matches.has(n.id) ? 'opacity-30' : '',
                  )}
                >
                  {n.stage !== undefined ? <span className="w-5 text-xs font-semibold text-grave">{n.stage + 1}</span> : null}
                  <span className={cx('font-mono font-medium', n.missing ? 'text-blood-hot' : 'text-bone')}>{n.label}</span>
                  {n.missing ? <Badge tone="blood">MISSING</Badge> : null}
                  {n.kind === 'skill' && changed?.has(n.label) ? <Badge tone="handle">CHANGED</Badge> : null}
                  <span className="ml-auto text-xs font-medium text-grave">
                    {n.kind === 'doc' ? shortFile(n.path) : 'skill'} · called from {count(n.id, 'to')} · calls {count(n.id, 'from')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * Each line that makes a call. `here` is the selected node's own file: its lines show as "line N", not the path again.
 * In a workflow you built, a call is a step: its number, then when and how.
 */
function CallLines({ calls, here, built }: { calls: Call[]; here?: string; built?: boolean }) {
  if (built) {
    return (
      <>
        {calls.map((c, i) => (
          <div key={i} className="mt-2" data-testid="step-call">
            <div className="text-[11px] text-grave">{c.section}</div>
            <div className="selectable mt-0.5 leading-relaxed whitespace-pre-line text-fog">{c.context || 'No when or how yet.'}</div>
          </div>
        ))}
      </>
    );
  }
  return (
    <>
      {calls.map((c, i) => (
        <div key={i} className="mt-2" data-testid="source-line">
          <div className="flex flex-wrap gap-x-1.5 text-[11px] text-grave">
            <span className="selectable font-mono text-fog" title={`${shortFile(c.file)}:${c.line}`}>{c.file === here ? `line ${c.line}` : `${shortFile(c.file)}:${c.line}`}</span>
            <span className="whitespace-nowrap">· {c.section || 'intro'} · {VIA[c.via].label}</span>
          </div>
          <div className="selectable mt-0.5 leading-relaxed text-fog">{c.context}</div>
        </div>
      ))}
    </>
  );
}

function DetailPanel({ workflow, selection, onSkill, onSelect, onClose }: {
  workflow: Workflow; selection: Selection; /** Goes to a skill in Skills. */ onSkill?: ((name: string) => void) | undefined;
  onSelect: (s: Selection) => void; onClose: () => void;
}) {
  const drawer = useDrawerFocus(selection);
  const label = (nid: string) => workflow.nodes.find((n) => n.id === nid)?.label ?? nid;
  const shell = (name: string, children: ReactNode) => (
    <aside ref={drawer} tabIndex={-1} className={cx(drawerClass('w-[340px]'), 'bg-panel outline-none')} aria-label={name}>
      <div className="drag flex h-10 shrink-0 items-end justify-end px-3">
        <DrawerClose onClose={onClose} />
      </div>
      <div className="space-y-5 px-6 pb-8">{children}</div>
    </aside>
  );

  if ('edge' in selection) {
    const edge = workflow.edges.find((e) => edgeKey(e) === edgeKey(selection.edge));
    if (!edge) return null;
    return shell('Call detail', (
      <>
        <div>
          <Eyebrow className="mb-0">Call</Eyebrow>
          <h2 className="mt-1 font-mono text-lg font-medium">{label(edge.from)} → {label(edge.to)}</h2>
          <div className="mt-2 flex gap-2">
            <Button size="sm" tone="ghost" onClick={() => onSelect({ node: edge.from })}>{label(edge.from)}</Button>
            <Button size="sm" tone="ghost" onClick={() => onSelect({ node: edge.to })}>{label(edge.to)}</Button>
          </div>
        </div>
        <div className="rounded-xl border border-line p-3 text-xs">
          <Eyebrow>When and how · {edge.calls.length}</Eyebrow>
          <CallLines calls={edge.calls} built={workflow.kind === 'built'} />
        </div>
      </>
    ));
  }

  const node = workflow.nodes.find((n) => n.id === selection.node);
  if (!node) return null;
  const incoming = workflow.edges.filter((e) => e.to === node.id);
  const outgoing = workflow.edges.filter((e) => e.from === node.id);
  const list = (edges: WorkflowEdge[], other: (e: WorkflowEdge) => string, title: string) => (
    edges.length === 0 ? null : <div>
      <Eyebrow>{title} · {edges.length}</Eyebrow>
      <ul className="space-y-2">
        {edges.map((e) => (
          <li key={edgeKey(e)} className="rounded-xl border border-line p-3 text-xs">
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => onSelect({ node: other(e) })} className="font-mono font-medium text-bone hover:underline">{label(other(e))}</button>
              <button type="button" onClick={() => onSelect({ edge: { from: e.from, to: e.to } })} className="ml-auto text-[11px] font-medium text-grave hover:text-bone" aria-label={`The call ${label(e.from)} → ${label(e.to)}`}>
                Call detail →
              </button>
            </div>
            <CallLines calls={e.calls} here={node.path} built={workflow.kind === 'built'} />
          </li>
        ))}
      </ul>
    </div>
  );
  return shell('Node detail', (
    <>
      <div>
        <Eyebrow className="mb-0">{workflow.kind === 'built' ? (node.stage === undefined ? 'Entry skill' : `Step ${node.stage + 1} · skill`) : node.stage !== undefined ? (node.stage === 0 ? 'Entry playbook' : `Stage ${node.stage + 1} playbook`) : node.group === node.kind ? node.kind : `${node.kind} · ${node.group}`}</Eyebrow>
        <h2 className="mt-1 font-mono text-base font-medium">{node.label}</h2>
        {node.missing ? <p className="mt-2 flex items-center gap-2 text-xs text-blood-hot"><Badge tone="blood">MISSING</Badge> {workflow.kind === 'built' ? `Not one of your skills on ${WORDS.here}.` : 'Referenced, but not on disk.'}</p> : null}
        <p className="selectable mt-1 text-xs break-all text-grave" title={node.path}>{shortFile(node.path)}</p>
        {onSkill && node.kind === 'skill' && !node.missing ? <Button size="sm" tone="handle" className="mt-3" onClick={() => onSkill(node.label)}>Open skill</Button> : null}
      </div>
      {list(incoming, (e) => e.from, 'Called from')}
      {list(outgoing, (e) => e.to, 'Calls')}
    </>
  ));
}
