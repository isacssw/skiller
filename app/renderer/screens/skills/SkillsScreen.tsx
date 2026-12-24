import { Fragment, memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Agent, ScanResult, Skill } from '../../../../src/core/types.ts';
import type { ActionView, AgentCoverage, CheckSummary, LibrarySkill, SkillEvidence, TeamView, ToolSkillKind, UsageView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import type { SkillSelect, SkillsFocus } from '../../shell/nav.logic.ts';
import { Badge, Button, Count, staggerDelay, Icon, InfoTip, Input, PageHeader, Segmented, Select, Skeleton, StateMark, Toggle, Working, behindDrawer, cx, escapeClosesDrawer, shownSkill, tilde, usePopover, type PlanRequest, WORDS } from '../../ui/index.ts';
import type { EvalOpen } from '../../shell/nav.logic.ts';
import { SkillDrawer } from './SkillDrawer.tsx';
import { syncButton } from './sync.logic.ts';
import { SyncDialog } from './SyncDialog.tsx';
import { askedNames, checkCell, evidenceTasks, hasScore, isQuiet, listingCost, stripCounts, usageSources, usesText, usesTip } from '../../ui/index.ts';
import { AGENT_LABEL, ALL_AGENTS, blurb, agentsCell, DRAWER_LAYOUT, drawerLayout, isDrawerLayout, quietColumns, type DrawerLayout, type Scope } from './skills.logic.ts';
import { teamBadge, teamRowsFor } from './team.logic.ts';
import { TeamDrawer } from './TeamDrawer.tsx';

const AGENTS: Agent[] = ['shared', 'claude-code', 'codex', 'cursor', 'antigravity'];
const isAgent = (value: string): value is Agent => (AGENTS as string[]).includes(value);

const isYours = (s: Skill) => !s.builtIn;
type Kind = 'yours' | 'built-in';
const HARNESS_ORDER: Agent[] = ['claude-code', 'codex', 'cursor', 'antigravity'];

type SkillRowMeta = {
  agents: string;
  agentSet: Set<Agent>;
  blurbText: string;
  nameLower: string;
  descLower: string;
  baseSource: string | null;
  harnessRank: number;
};

/** The strip's filters: every skill, the ones your agents used, the ones they didn't, the tested ones. */
type Show = 'all' | 'used' | 'quiet' | 'checked';

const scrollToRow = (name: string) => {
  document.querySelector(`table[aria-label="Skills"] tr[data-skill="${CSS.escape(name)}"]`)?.scrollIntoView({ block: 'center' });
};

type ScanAuxData = {
  scannedAt: string;
  home: string;
  library: LibrarySkill[];
  evidence: SkillEvidence[];
  usage: UsageView | undefined;
  checks: CheckSummary[];
};

const EMPTY_AUX: ScanAuxData = { scannedAt: '', home: '', library: [], evidence: [], usage: undefined, checks: [] };
let cachedAux: ScanAuxData | undefined;

/**
 * Home: your skills ranked by how often your agents loaded them, with a strip (Used · Not used · Tested) that filters,
 * and each skill's test score. `focus` narrows the list to a few names (from ⌘K) until cleared; `select` opens one.
 */
/** Whether Skills has shown its list since launch (its stagger and counts play once). */
let listArrived = false;

export const SkillsScreen = memo(function SkillsScreen({ active = true, scan, toolKinds, focus, select, onClearFocus, onAdd, onPlan, onApplied, onUndo, onChanged, onEvals, onAgentSettings, inbox, onInbox, missing, team, onTeam }: {
  active?: boolean;
  scan: ScanResult; toolKinds: readonly ToolSkillKind[]; focus?: SkillsFocus; select?: SkillSelect & { n: number }; onClearFocus: () => void;
  onAdd: () => void; onPlan: (request: PlanRequest) => void; onApplied: (a: ActionView, undoHere?: boolean) => void; onUndo: (actionId: string) => void;
  onChanged: () => void; onEvals: (open: EvalOpen, from?: string) => void; onAgentSettings: () => void;
  /** The team's Inbox: a line over the list while something waits on you, and where it goes. */
  inbox: { count: number; words: string }; onInbox: () => void;
  /** Your agents, each with the skills it can't load yet: the button that adds them. */
  missing: readonly AgentCoverage[] | undefined;
  team: TeamView | undefined; onTeam: () => void;
}) {
  // The list arrives once per launch: its first rows one after another and the strip's numbers counting up. Coming back
  // to Skills later, it is simply there.
  const [arriving, setArriving] = useState(() => !listArrived);
  // The app may open on Sessions, with this list waiting behind it: it arrives when you first come to it.
  useEffect(() => {
    if (!active) return;
    listArrived = true;
    const t = setTimeout(() => setArriving(false), 900);
    return () => clearTimeout(t);
  }, [active]);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>('all');
  const [agent, setAgent] = useState<Agent | 'all'>('all');
  const [kind, setKind] = useState<Kind>('yours');
  const [driftOnly, setDriftOnly] = useState(false);
  const [noSourceOnly, setNoSourceOnly] = useState(false);
  const [selected, setSelected] = useState<string | undefined>(select?.name ?? focus?.select);
  const [teamSelected, setTeamSelected] = useState<string>();
  const [show, setShow] = useState<Show>('all');
  // A search or filter during that first arrival shows its rows at once: only the launch list arrives in turn.
  const filterKey = [query, scope, agent, kind, driftOnly, noSourceOnly, show].join('|');
  const firstFilter = useRef(filterKey);
  useEffect(() => { if (filterKey !== firstFilter.current) setArriving(false); }, [filterKey]);
  const [aux, setAux] = useState<ScanAuxData>(() =>
    cachedAux && cachedAux.scannedAt === scan.scannedAt && cachedAux.home === scan.home ? cachedAux : EMPTY_AUX,
  );
  const { library, evidence, usage, checks } = aux;
  const [syncing, setSyncing] = useState(false);
  const [layout] = useState(readLayout);
  const more = usePopover();
  const focusNames = useMemo(() => (focus && focus.names.length > 0 ? new Set(focus.names) : null), [focus]);
  const toolSkills = useMemo(() => scan.skills.filter((s) => s.builtIn && shownSkill(s, toolKinds)), [scan, toolKinds]);

  const checksKeyRef = useRef(JSON.stringify(aux.checks));
  const evidenceKeyRef = useRef(JSON.stringify(aux.evidence));

  // Batch initial/scan fetches into one Promise.all + one state update, cached per scan so remounts skip IPC.
  useEffect(() => {
    if (cachedAux && cachedAux.scannedAt === scan.scannedAt && cachedAux.home === scan.home) {
      const hit = cachedAux;
      checksKeyRef.current = JSON.stringify(hit.checks);
      evidenceKeyRef.current = JSON.stringify(hit.evidence);
      setAux((prev) => (prev === hit ? prev : hit));
      return;
    }
    let cancelled = false;
    const api = bridge().api;
    void Promise.all([
      api.library(),
      api.evidence(),
      api.usage().catch(() => undefined),
      api.checks().catch(() => [] as CheckSummary[]),
    ]).then(([nextLibrary, nextEvidence, nextUsage, nextChecks]) => {
      if (cancelled) return;
      const next: ScanAuxData = { scannedAt: scan.scannedAt, home: scan.home, library: nextLibrary, evidence: nextEvidence, usage: nextUsage, checks: nextChecks };
      cachedAux = next;
      checksKeyRef.current = JSON.stringify(nextChecks);
      evidenceKeyRef.current = JSON.stringify(nextEvidence);
      setAux(next);
    });
    return () => { cancelled = true; };
  }, [scan]);

  const readChecks = useCallback(() => {
    void bridge().api.checks().then((next) => {
      const key = JSON.stringify(next);
      if (key === checksKeyRef.current) return;
      checksKeyRef.current = key;
      setAux((prev) => {
        const updated = { ...prev, checks: next };
        if (cachedAux && cachedAux.scannedAt === prev.scannedAt && cachedAux.home === prev.home) cachedAux = updated;
        return updated;
      });
    }, () => {});
  }, []);
  // Scores change when a check starts or finishes: listen to CheckTab's event.
  useEffect(() => {
    window.addEventListener('skiller-check', readChecks);
    return () => window.removeEventListener('skiller-check', readChecks);
  }, [readChecks]);
  // Poll only while some check is actually running.
  const anyCheckRunning = useMemo(() => checks.some((c) => c.running), [checks]);
  useEffect(() => {
    if (!anyCheckRunning) return;
    const t = setInterval(readChecks, 3000);
    return () => clearInterval(t);
  }, [anyCheckRunning, readChecks]);

  // Sync focus changes without remounting SkillsScreen.
  const prevFocus = useRef(focus);
  useEffect(() => {
    const hadFocus = prevFocus.current !== undefined;
    prevFocus.current = focus;
    if (focus) {
      setQuery('');
      setScope('all');
      setAgent('all');
      setKind('yours');
      setDriftOnly(false);
      setNoSourceOnly(false);
      setShow('all');
      setSelected(focus.select);
      setTeamSelected(undefined);
    } else if (hadFocus) {
      setSelected(undefined);
      setTeamSelected(undefined);
    }
  }, [focus]);

  // While hidden on another screen, close drawers/dialogs; on return, quietly refresh evidence & checks if changed.
  const wasActive = useRef(active);
  useEffect(() => {
    const prev = wasActive.current;
    wasActive.current = active;
    if (!active) {
      setSelected(undefined);
      setTeamSelected(undefined);
      setSyncing(false);
      more.current?.removeAttribute('open');
      return;
    }
    if (prev) return;
    let cancelled = false;
    const api = bridge().api;
    void Promise.all([api.evidence().catch(() => null), api.checks().catch(() => null)]).then(([nextEv, nextCh]) => {
      if (cancelled) return;
      const evKey = nextEv ? JSON.stringify(nextEv) : null;
      const chKey = nextCh ? JSON.stringify(nextCh) : null;
      const evChanged = evKey !== null && evKey !== evidenceKeyRef.current;
      const chChanged = chKey !== null && chKey !== checksKeyRef.current;
      if (!evChanged && !chChanged) return;
      if (evChanged) evidenceKeyRef.current = evKey;
      if (chChanged) checksKeyRef.current = chKey;
      setAux((cur) => {
        const updated = { ...cur, ...(evChanged && nextEv ? { evidence: nextEv } : {}), ...(chChanged && nextCh ? { checks: nextCh } : {}) };
        if (cachedAux && cachedAux.scannedAt === cur.scannedAt && cachedAux.home === cur.home) cachedAux = updated;
        return updated;
      });
    });
    return () => { cancelled = true; };
  }, [active, more]);
  const checkOf = useMemo(() => new Map(checks.map((c) => [c.skill, c])), [checks]);
  const ranked = (usage?.sources.length ?? 0) > 0;
  // Skills with a deep check verdict: counted as checked, as the Check tab shows them.
  const deepChecked = useMemo(() => {
    const set = new Set<string>();
    for (const e of evidence) if (e.state !== 'untested') set.add(e.skill);
    return set;
  }, [evidence]);
  const evidenceOf = useMemo(() => new Map(evidence.map((e) => [e.skill, e])), [evidence]);
  // Opened from another screen: show the row (built-in in its own list, no search hiding it), select it, scroll to it.
  // A rescan keeps what you picked since: only a new request selects.
  const scanNow = useRef(scan);
  scanNow.current = scan;
  useEffect(() => {
    if (!select) return;
    const target = scanNow.current.skills.find((s) => s.id === select.name);
    if (target) {
      setKind(target.builtIn ? 'built-in' : 'yours');
      setQuery('');
      setDriftOnly(false);
      setNoSourceOnly(false);
    }
    setSelected(select.name);
    scrollTo.current = select.name;
    const id = requestAnimationFrame(() => scrollToRow(select.name));
    return () => cancelAnimationFrame(id);
  }, [select]);
  // The rows re-sort by use once the session logs are read: scroll to the requested row again then, once.
  const scrollTo = useRef<string>(undefined);
  useEffect(() => {
    const name = scrollTo.current;
    if (!usage || !name) return;
    scrollTo.current = undefined;
    const id = requestAnimationFrame(() => scrollToRow(name));
    return () => cancelAnimationFrame(id);
  }, [usage]);

  const lib = useMemo(() => new Map(library.map((l) => [l.name, l])), [library]);
  const asked = useMemo(() => askedNames(library), [library]);
  const skillById = useMemo(() => new Map(scan.skills.map((s) => [s.id, s])), [scan]);
  const yourSkills = useMemo(() => scan.skills.filter(isYours), [scan]);
  const yourSkillNames = useMemo(() => new Set(yourSkills.map((s) => s.name)), [yourSkills]);
  const yourSkillNamesList = useMemo(() => yourSkills.map((s) => s.name), [yourSkills]);
  // Precompute per-row metadata once per scan so filtering, quietColumns and Row share the same work.
  const skillMeta = useMemo(() => {
    const map = new Map<string, SkillRowMeta>();
    for (const s of scan.skills) {
      const a = agentsCell(s, scan.locations);
      const agents = s.builtIn && a === AGENT_LABEL[s.builtIn] ? ALL_AGENTS : a;
      const agentSet = new Set<Agent>();
      for (const c of s.copies) for (const i of c.installs) agentSet.add(i.agent);
      const rawSource = s.source?.url?.replace(/^https:\/\//, '') ?? (s.builtIn ? builtInSource(s) : null);
      map.set(s.id, {
        agents,
        agentSet,
        blurbText: blurb(s.description),
        nameLower: s.name.toLowerCase(),
        descLower: s.description.toLowerCase(),
        baseSource: rawSource === null ? null : tilde(rawSource, scan.home),
        harnessRank: HARNESS_ORDER.indexOf(s.builtIn ?? 'shared'),
      });
    }
    return map;
  }, [scan]);
  const sourceById = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const s of scan.skills) {
      const libLabel = isYours(s) ? lib.get(s.name)?.sourceLabel : undefined;
      map.set(s.id, libLabel != null ? tilde(libLabel, scan.home) : (skillMeta.get(s.id)?.baseSource ?? null));
    }
    return map;
  }, [scan, lib, skillMeta]);
  /** Skills Skiller keeps a source for but no agent loads: listed so you can sync them back. */
  const notInstalled = useMemo(() => library.filter((l) => !yourSkillNames.has(l.name)), [library, yourSkillNames]);
  const notInstalledSet = useMemo(() => new Set(notInstalled.map((l) => l.name)), [notInstalled]);

  const deferredQuery = useDeferredValue(query);
  const q = deferredQuery.trim().toLowerCase();
  const filtered = driftOnly || noSourceOnly || agent !== 'all' || show !== 'all';

  const visible = useMemo(() => {
    if (scope === 'team') return [];
    const usesOf = (name: string): number => usage?.skills[name]?.uses ?? 0;
    return scan.skills.filter((s) => {
      if (focusNames ? !(focusNames.has(s.name) && isYours(s)) : kind === 'yours' || toolSkills.length === 0 ? !isYours(s) : !(scope === 'all' && !isYours(s) && shownSkill(s, toolKinds))) return false;
      if (driftOnly && !s.drift) return false;
      if (noSourceOnly && !(isYours(s) && !s.source && !lib.get(s.name)?.sourceLabel)) return false;
      const meta = skillMeta.get(s.id);
      if (agent !== 'all' && !meta?.agentSet.has(agent)) return false;
      if (show !== 'all') {
        if (show === 'used' ? usesOf(s.name) <= 0 : show === 'quiet' ? !isQuiet(usesOf(s.name), asked.has(s.name)) : !(hasScore(checkOf.get(s.name)) || deepChecked.has(s.name))) return false;
      }
      if (q && !meta?.nameLower.includes(q) && !meta?.descLower.includes(q)) return false;
      return true;
    })
      // Most used first: the skills that earn their place lead; then by name.
      .sort((a, b) =>
        (skillMeta.get(a.id)?.harnessRank ?? -1) - (skillMeta.get(b.id)?.harnessRank ?? -1)
        || usesOf(b.name) - usesOf(a.name)
        || a.name.localeCompare(b.name));
  }, [scan, scope, focusNames, kind, toolSkills.length, toolKinds, driftOnly, noSourceOnly, agent, show, q, lib, asked, usage, checkOf, deepChecked, skillMeta]);

  const harnessCounts = useMemo(() => {
    const counts = new Map<Agent, number>();
    for (const s of visible) if (s.builtIn) counts.set(s.builtIn, (counts.get(s.builtIn) ?? 0) + 1);
    return counts;
  }, [visible]);

  const extra = useMemo(
    () => (kind === 'built-in' || scope === 'team' || filtered || focusNames ? [] : notInstalled.filter((l) => !q || l.name.toLowerCase().includes(q))),
    [kind, scope, filtered, focusNames, notInstalled, q],
  );
  const teamList = useMemo(
    () => (kind === 'built-in' || focusNames || filtered ? [] : teamRowsFor(team, scope, deferredQuery)),
    [kind, focusNames, filtered, team, scope, deferredQuery],
  );

  const counts = useMemo(() => {
    const builtIn = toolSkills.length;
    return { skills: yourSkills.length, builtIn, drift: yourSkills.filter((s) => s.drift).length, orphans: yourSkills.filter((s) => !s.source && !lib.get(s.name)?.sourceLabel).length };
  }, [yourSkills, lib, toolSkills]);
  const strip = useMemo(() => stripCounts(yourSkillNamesList, usage, checks, deepChecked, asked), [yourSkillNamesList, usage, checks, deepChecked, asked]);
  const askedOnly = useMemo(() => yourSkillNamesList.filter((n) => asked.has(n) && !usage?.skills[n]?.uses).length, [yourSkillNamesList, asked, usage]);

  const teamPrefix = team?.status.state === 'unpaired' ? '' : team?.status.team ?? '';
  const teamMeta = useMemo(() => teamList.map((r) => ({
    row: r,
    badge: teamBadge(r, WORDS),
    source: `${teamPrefix} · v${r.version} by ${r.ownerName}`,
    blurbText: blurb(r.description),
  })), [teamList, teamPrefix]);
  // Loaded by and Source show only when some row says something: "All agents" and "—" on every row is noise.
  // A tool's own skill sits under "Came with <tool>", so its Loaded by saying that tool again is noise.
  const quiet = useMemo(() => quietColumns([
    ...visible.map((s) => ({ agents: skillMeta.get(s.id)?.agents ?? ALL_AGENTS, source: sourceById.get(s.id) ?? null })),
    ...extra.map((l) => ({ agents: 'none', source: l.sourceLabel })),
    ...teamMeta.map((t) => ({ agents: t.badge.here, source: t.source })),
  ]), [visible, extra, teamMeta, skillMeta, sourceById]);
  // Use and checks are your skills': a list of tool skills has neither column.
  const mine = useMemo(() => visible.some(isYours) || extra.length > 0 || teamList.length > 0, [visible, extra.length, teamList.length]);
  const columns = useMemo(
    () => ({ agents: quiet.agents, source: quiet.source, used: mine && ranked, check: mine }),
    [quiet.agents, quiet.source, mine, ranked],
  );
  // Nothing of yours yet: no search or filters to act on, just the one line and Add skill beside it.
  const bare = counts.skills === 0 && kind === 'yours' && scope !== 'team' && !focus && extra.length === 0 && teamList.length === 0 && toolSkills.length === 0;
  const skill = selected ? skillById.get(selected) : undefined;
  const teamRow = useMemo(() => team?.skills.find((r) => r.name === teamSelected), [team, teamSelected]);
  const drawerName = skill ? selected : selected && notInstalledSet.has(selected) ? selected : undefined;
  const open = drawerName ?? (teamRow && team ? teamRow.name : undefined);
  // The drawer glides in when it opens; picking another skill while it is open only crossfades its content.
  const lastDrawer = useRef<string | undefined>(undefined);
  const swap = drawerName !== undefined && lastDrawer.current !== undefined && lastDrawer.current !== drawerName;
  useEffect(() => { lastDrawer.current = drawerName; }, [drawerName]);
  const selectSkill = useCallback((id: string) => { setSelected(id); setTeamSelected(undefined); }, []);
  const selectTeam = useCallback((name: string) => { setTeamSelected(name); setSelected(undefined); }, []);
  const closeDrawer = useCallback(() => { setSelected(undefined); setTeamSelected(undefined); }, []);
  // When the drawer closes and focus fell to the page with it, focus goes back to the row it came from.
  const lastOpen = useRef<string>(undefined);
  useEffect(() => {
    const row = lastOpen.current;
    lastOpen.current = open;
    if (open || !row || !active) return;
    const activeEl = document.activeElement;
    if (activeEl && activeEl !== document.body && activeEl.isConnected) return;
    document.querySelector<HTMLElement>(`table[aria-label="Skills"] tr[aria-label="${CSS.escape(row)}"]`)?.focus();
  }, [open, active]);

  // Escape closes the drawer wherever focus is (the sidebar too), unless a dialog or popover takes it first.
  const closeRef = useRef(closeDrawer);
  closeRef.current = closeDrawer;
  useEffect(() => {
    if (!open || !active) return;
    const onKey = (e: KeyboardEvent) => { if (escapeClosesDrawer(e)) closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, active]);

  const sync = syncButton(missing ?? []);
  return (
    <div className="relative flex h-full overflow-hidden">
      <section className={cx('flex min-w-0 flex-1 flex-col overflow-hidden', LIST_WIDTH, open ? (drawerName ? drawerLayout(layout).list : behindDrawer) : 'mx-auto')} aria-label="Skills">
        <PageHeader
          title="Skills"
          summary={
            <p className="mt-1 text-[13px] text-grave tabular-nums" data-testid="skill-summary">
              {scope === 'team' ? `${teamList.length} team skill${teamList.length === 1 ? '' : 's'}` : kind === 'built-in' && toolSkills.length > 0 ? <>{counts.builtIn} came with your tools · read-only</>
                // Yours: "Yours 73" is right below, so the line says how their evals are going, and what needs you.
                : <>
                  {`${counts.skills} of yours`}
                  {counts.drift > 0 ? <> · <span className="text-blood-hot">{counts.drift} drifted</span></> : null}
                </>}
            </p>
          }
        >
          {sync ? <Button tone="ghost" onClick={() => setSyncing(true)} title="Skills an agent of yours can't load yet" data-testid="sync-open">{sync}</Button> : null}
          {bare ? null : <Button tone="primary" onClick={onAdd}><Icon name="plus" />Add skill</Button>}
        </PageHeader>
        {(kind === 'yours' && scope !== 'team' && counts.skills > 0) || inbox.count > 0 ? (
          <div className="flex flex-wrap items-stretch gap-3 px-8 pb-4" role="group" aria-label="Show" data-testid="skills-strip">
            {kind === 'yours' && scope !== 'team' && counts.skills > 0 && strip.used !== null && strip.quiet !== null ? (
              <>
                <StripTile enter={arriving} id="used" label="Used" value={strip.used} on={show === 'used'} onClick={() => setShow(show === 'used' ? 'all' : 'used')}
                  tip={usage ? <span data-testid="usage-note">Sessions in the last {usage.days} days that loaded each skill: {usageSources(usage)}. Nothing leaves {WORDS.here}.</span> : null} />
                <StripTile enter={arriving} id="quiet" label="Not used" value={strip.quiet} on={show === 'quiet'} onClick={() => setShow(show === 'quiet' ? 'all' : 'quiet')}
                  tip={usage ? <span data-testid="quiet-note">None of those sessions loaded them. Agents without logs, like Cursor, aren’t counted.{askedOnly ? ` ${askedOnly} more ${askedOnly === 1 ? 'loads' : 'load'} only when asked.` : ''}</span> : null} />
              </>
            ) : null}
            {kind === 'yours' && scope !== 'team' && counts.skills > 0 ? (
              <StripTile enter={arriving} id="checked" label="Tested" value={strip.checked} on={show === 'checked'} onClick={() => setShow(show === 'checked' ? 'all' : 'checked')} />
            ) : null}
            {inbox.count > 0 ? (
              <button type="button" onClick={onInbox} className="no-drag ml-auto shrink-0 self-center rounded-lg border border-line px-3 py-1.5 text-[13px] text-bone hover:border-line-strong" data-testid="inbox-strip">
                <span className="mr-2 inline-block min-w-5 rounded-full bg-blood px-1.5 text-center text-[11px] leading-[18px] font-semibold text-white" data-testid="inbox-count">{inbox.count}</span>{inbox.words}
              </button>
            ) : null}
          </div>
        ) : null}
        {bare ? null : <div className="flex flex-wrap items-center gap-2 border-b border-line px-8 pb-4">
          <Input aria-label="Search skills" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} className="w-44" />
          {toolSkills.length > 0 ? <Segmented label="Whose" value={kind} onChange={(v) => { setKind(v); setSelected(undefined); }} options={[{ value: 'yours', label: `Yours ${counts.skills}` }, { value: 'built-in', label: `From tools ${counts.builtIn}` }]} /> : null}
          {team && team.status.state !== 'unpaired' ? <Segmented label="Scope" value={scope} onChange={setScope} options={[{ value: 'all', label: 'All' }, { value: 'private', label: 'Private' }, { value: 'team', label: 'Team' }]} /> : null}
          <Select aria-label="Agent" value={agent} onChange={(e) => setAgent(isAgent(e.target.value) ? e.target.value : 'all')}>
            <option value="all">All agents</option>
            {AGENTS.map((a) => <option key={a} value={a}>{AGENT_LABEL[a]}</option>)}
          </Select>
          <details ref={more} data-popover className="relative">
            <summary className={cx('no-drag flex h-8 cursor-pointer list-none items-center rounded-lg border px-3 text-[13px] hover:text-bone [&::-webkit-details-marker]:hidden', driftOnly || noSourceOnly ? 'border-line-strong text-bone' : 'border-line text-fog')}>
              Filters{driftOnly || noSourceOnly ? ` · ${Number(driftOnly) + Number(noSourceOnly)}` : ''}
            </summary>
            <div className="menu-in absolute top-9 right-0 z-20 w-64 space-y-2 rounded-xl border border-line-strong bg-panel p-3 shadow-2xl shadow-black">
              <Toggle on={driftOnly} onChange={setDriftOnly}>Drift</Toggle>
              <Toggle on={noSourceOnly} onChange={setNoSourceOnly}>No source{counts.orphans > 0 ? ` (${counts.orphans})` : ''}</Toggle>
            </div>
          </details>
          {focus ? (
            <span className="flex h-8 items-center gap-2 rounded-lg bg-ink-hot px-2.5 text-xs text-bone" data-testid="skills-focus">
              Showing: {focus.label}
              <button type="button" className="no-drag text-fog hover:text-bone" aria-label="Show all skills" onClick={onClearFocus}>✕</button>
            </span>
          ) : null}
          {noSourceOnly ? <p className="w-full text-xs text-grave" data-testid="no-source-note">{NO_SOURCE}</p> : null}
        </div>}
        <div className="@container min-h-0 flex-1 overflow-auto">
          <SkillsTable
            visible={visible}
            extra={extra}
            teamMeta={teamMeta}
            columns={columns}
            selected={selected}
            teamSelected={teamSelected}
            lib={lib}
            skillMeta={skillMeta}
            sourceById={sourceById}
            usage={usage}
            checkOf={checkOf}
            evidenceOf={evidenceOf}
            harnessCounts={harnessCounts}
            arriving={arriving}
            onSelectSkill={selectSkill}
            onSelectTeam={selectTeam}
          />
          {bare ? (
            <div className="rise-in flex flex-wrap items-center gap-x-4 gap-y-3 px-8 pt-2 pb-10" data-testid="skills-empty">
              <p className="text-[13px] text-fog">No skills yet.</p>
              <Button tone="primary" onClick={onAdd}><Icon name="plus" />Add skill</Button>
            </div>
          ) : visible.length + extra.length + teamList.length === 0 ? (
            <p className="rise-in px-8 py-10 text-[13px] text-grave" data-testid="skills-empty">
              {scope === 'team' ? (team?.status.state === 'unpaired' || !team ? 'Not connected to a team.' : 'No team skills yet.') : counts.skills === 0 && kind === 'yours' && !q ? 'No skills yet.' : 'No skills match.'}
            </p>
          ) : null}
        </div>
      </section>
      {active && drawerName ? (
        <SkillDrawer
          key={select?.name === drawerName ? `${drawerName}:${select.n}` : drawerName}
          swap={swap}
          layout={layout}
          name={drawerName}
          skill={skill}
          scan={scan}
          initialTab={select?.name === drawerName ? select.tab : undefined}
          initialEdit={select?.name === drawerName ? select.edit : undefined}
          editAt={select?.name === drawerName ? select.at : undefined}
          suiteId={select?.name === drawerName ? select.suiteId : undefined}
          fixRun={select?.name === drawerName ? select.fixRun : undefined}
          asked={asked.has(drawerName)}
          onClose={closeDrawer}
          onPlan={onPlan}
          onApplied={onApplied}
          onUndo={onUndo}
          onChanged={onChanged}
          onEvals={(open) => onEvals(open, drawerName)}
          onAgentSettings={onAgentSettings}
          evidence={evidenceOf.get(drawerName)}
          team={team}
          onTeam={onTeam}
          onOpenSkill={selectSkill}
        />
      ) : null}
      {active && syncing ? <SyncDialog home={scan.home} onApplied={(a) => onApplied(a)} onClose={() => setSyncing(false)} /> : null}
      {active && !drawerName && teamRow && team ? (
        <TeamDrawer key={`team:${teamRow.name}`} row={teamRow} team={team} onClose={closeDrawer} onPlan={onPlan} onTeam={onTeam} />
      ) : null}
    </div>
  );
});

const NO_SOURCE = 'They work; with no source, they can\'t update.';
const NOT_INSTALLED_DESC = 'Its source is kept, but no agent loads it.';

/**
 * The list fills the page up to a readable width, so a name stays near its numbers on a wide screen, where it is
 * centred while no drawer is open; with one open, the drawer takes the rest.
 */
const LIST_WIDTH = 'max-w-[80rem]';

/** Skills while the first scan runs: the header, the strip and a few rows in skeleton, the size of what replaces them. */
export function SkillsLoading() {
  return (
    <section className={cx('flex h-full flex-col', LIST_WIDTH)} role="status" aria-label="Reading your skills" data-testid="skills-loading">
      <PageHeader title="Skills" summary={<Skeleton className="mt-2 w-20" />} />
      <div className="flex gap-3 px-8 pb-4">
        {[0, 1, 2].map((i) => <div key={i} className="h-[66px] w-36 rounded-xl border border-line bg-panel px-4 py-3"><Skeleton className="w-10" /><Skeleton className="mt-3 w-6" /></div>)}
      </div>
      <div className="border-b border-line px-8 pb-4"><div className="h-8 w-44 rounded-lg border border-line" /></div>
      <div className="pt-10">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="border-b border-line py-3 pr-8 pl-8"><Skeleton className={i % 2 ? 'w-28' : 'w-36'} /><Skeleton className="mt-2 w-64" /></div>
        ))}
      </div>
    </section>
  );
}

/** Where a built-in skill comes from, in words: claude.ai, a plugin, or the agent itself. */
function builtInSource(s: Skill): string {
  const kinds = new Set(s.copies.flatMap((c) => c.installs.filter((i) => i.agent === s.builtIn).map((i) => i.kind)));
  if (kinds.has('synced')) return 'claude.ai';
  if (kinds.has('plugin')) return `plugin · ${s.copies[0]?.lineage ?? ''}`;
  return `${AGENT_LABEL[s.builtIn ?? 'shared']} itself`;
}

/** Columns a narrow list drops (a small window, or the drawer open): the drawer shows them for the open skill. */
// Columns drop one at a time as the list narrows (a drawer beside it): Loaded by first, then Source, then Used and Check.
const MID = '@max-[52rem]:hidden';
const WIDE = '@max-[40rem]:hidden';
const NARROW = '@max-[34rem]:hidden';

/** DRAWER_LAYOUT, unless this Mac tried another (`skiller.drawerLayout` in local storage, for comparing them). */
function readLayout(): DrawerLayout {
  try { const v = localStorage.getItem('skiller.drawerLayout'); if (isDrawerLayout(v)) return v; } catch { /* storage off: the default */ }
  return DRAWER_LAYOUT;
}

/**
 * One count in the strip over Skills, which filters the list to it. Up to 9rem each, and never narrower than its label
 * and ⓘ: a squeezed strip wraps what follows the tiles (the inbox line) rather than cut a tile.
 */
function StripTile({ id, label, value, on, onClick, tip, enter }: { id: string; label: string; value: number; on: boolean; onClick: () => void; tip?: ReactNode; enter: boolean }) {
  return (
    <div className={cx('group/tile flex min-w-28 flex-[0_1_9rem] items-start rounded-xl border transition-colors duration-150', on ? 'border-bone bg-ink' : 'border-line bg-panel hover:border-line-strong hover:bg-ink')}>
      <button type="button" onClick={onClick} aria-pressed={on} className="no-drag min-w-0 flex-1 rounded-xl px-4 py-3 text-left" data-testid={`strip-${id}`}>
        <span className="block text-xs font-medium text-grave">{label}</span>
        <span className="mt-1 block text-2xl leading-7 font-semibold tracking-tight tabular-nums text-bone"><Count value={value} enter={enter} testid={`strip-${id}-number`} /></span>
      </button>
      {/* The definition is one hover away: the mark shows with the tile's hover or focus, not on every tile at rest. */}
      {tip ? <span className="pt-2.5 pr-2.5 opacity-0 transition-opacity duration-150 group-focus-within/tile:opacity-100 group-hover/tile:opacity-100"><InfoTip label={`About ${label}`}>{tip}</InfoTip></span> : null}
    </div>
  );
}

/** An empty cell: a quiet dash, so the row reads as "nothing here" rather than as missing. */
const Empty = () => <span className="text-grave" aria-hidden>—</span>;

type TeamRowMeta = {
  row: ReturnType<typeof teamRowsFor>[number];
  badge: ReturnType<typeof teamBadge>;
  source: string;
  blurbText: string;
};

const SkillsTable = memo(function SkillsTable({
  visible, extra, teamMeta, columns, selected, teamSelected, lib, skillMeta, sourceById, usage, checkOf, evidenceOf, harnessCounts, arriving, onSelectSkill, onSelectTeam,
}: {
  visible: Skill[]; extra: LibrarySkill[]; teamMeta: TeamRowMeta[];
  columns: { agents: boolean; source: boolean; used: boolean; check: boolean };
  selected: string | undefined; teamSelected: string | undefined;
  lib: Map<string, LibrarySkill>; skillMeta: Map<string, SkillRowMeta>; sourceById: Map<string, string | null>;
  usage: UsageView | undefined; checkOf: Map<string, CheckSummary>; evidenceOf: Map<string, SkillEvidence>;
  /** The first-launch list: its rows arrive one after another. */
  arriving: boolean;
  harnessCounts: Map<Agent, number>; onSelectSkill: (id: string) => void; onSelectTeam: (name: string) => void;
}) {
  return (
    <table className={cx('w-full table-fixed text-sm', visible.length + extra.length + teamMeta.length === 0 && 'hidden')} aria-label="Skills">
      <colgroup><col />{columns.used ? <col className={cx('w-26', NARROW)} /> : null}{columns.check ? <col className={cx('w-32', NARROW)} /> : null}{columns.agents ? <col className={cx('w-44', MID)} /> : null}{columns.source ? <col className={cx('w-44', WIDE)} /> : null}</colgroup>
      <thead className="sticky top-0 z-10 border-b border-line bg-void text-left text-xs font-medium text-grave">
        <tr>
          <th className="py-2.5 pr-4 pl-8">Skill</th>
          {columns.used ? <th className={cx('px-4 py-2.5', NARROW)}>Used</th> : null}
          {columns.check ? <th className={cx('py-2.5 pl-4', columns.agents || columns.source ? 'pr-4' : 'pr-8', NARROW)}>Test</th> : null}
          {columns.agents ? <th className={cx('px-4 py-2.5', MID)}>Loaded by</th> : null}
          {columns.source ? <th className={cx('py-2.5 pr-8 pl-4', WIDE)}>Source</th> : null}
        </tr>
      </thead>
      <tbody>
        {visible.map((s, i) => {
          const l = isYours(s) ? lib.get(s.name) : undefined;
          const heading = s.builtIn && s.builtIn !== visible[i - 1]?.builtIn ? s.builtIn : undefined;
          const meta = skillMeta.get(s.id);
          const ev = s.builtIn ? undefined : evidenceOf.get(s.name);
          const tasks = s.builtIn ? null : evidenceTasks(ev);
          return (
            <Fragment key={s.id}>
              {heading ? (
                // One cell per column, each hidden as its column is: a cell spanning a hidden column would halve the
                // name column in a narrow list, and a click on the right of a row would land on no row.
                <tr className="border-b border-line bg-void" data-testid="harness-heading">
                  <td className="px-8 pt-5 pb-2 text-[11px] font-semibold tracking-wide text-grave uppercase">
                    Came with {AGENT_LABEL[heading]} · {harnessCounts.get(heading) ?? 0}
                  </td>
                  {columns.used ? <td className={NARROW} /> : null}
                  {columns.check ? <td className={NARROW} /> : null}
                  {columns.agents ? <td className={MID} /> : null}
                  {columns.source ? <td className={WIDE} /> : null}
                </tr>
              ) : null}
              <Row
                id={s.id}
                selectKey={s.id}
                name={s.name}
                description={s.description}
                blurbText={meta?.blurbText ?? ''}
                selected={s.id === selected}
                onSelect={onSelectSkill}
                builtIn={s.builtIn}
                drift={s.drift}
                clash={s.clash ? (l?.keptClash ? 'kept' : 'dup') : undefined}
                staleLock={Boolean(s.staleLock)}
                agents={meta?.agents ?? ALL_AGENTS}
                source={sourceById.get(s.id) ?? null}
                enter={arriving ? staggerDelay(i) : undefined}
                uses={s.builtIn ? undefined : (usage?.skills[s.name]?.uses ?? 0)}
                usedBy={s.builtIn ? undefined : usesTip(usage, s.name, l?.loading === 'asked' ? null : listingCost(s))}
                asked={!s.builtIn && l?.loading === 'asked'}
                check={s.builtIn ? undefined : checkOf.get(s.name)}
                deep={ev?.state}
                tasksDone={tasks?.done}
                tasksOf={tasks?.of}
                showUsed={columns.used}
                showCheck={columns.check}
                showAgents={columns.agents}
                showSource={columns.source}
              />
            </Fragment>
          );
        })}
        {extra.map((l) => (
          <Row
            key={`lock:${l.name}`}
            selectKey={l.name}
            name={l.name}
            description={NOT_INSTALLED_DESC}
            blurbText={NOT_INSTALLED_DESC}
            selected={l.name === selected}
            onSelect={onSelectSkill}
            notInstalled
            agents="none"
            source={l.sourceLabel}
            showUsed={columns.used}
            showCheck={columns.check}
            showAgents={columns.agents}
            showSource={columns.source}
          />
        ))}
        {teamMeta.map(({ row: r, badge: b, source, blurbText }) => (
          <Row
            key={`team:${r.name}`}
            selectKey={r.name}
            name={r.name}
            description={r.description}
            blurbText={blurbText}
            selected={r.name === teamSelected}
            onSelect={onSelectTeam}
            teamBadgeText={b.badge}
            teamBadgeTone={b.tone}
            agents={b.here}
            source={source}
            testid="team-row"
            showUsed={columns.used}
            showCheck={columns.check}
            showAgents={columns.agents}
            showSource={columns.source}
          />
        ))}
      </tbody>
    </table>
  );
});

const Row = memo(function Row({
  id, selectKey, name, description, blurbText, selected, onSelect,
  builtIn, drift, clash, staleLock, notInstalled, teamBadgeText, teamBadgeTone,
  agents, source, uses, usedBy, asked = false, check, deep, tasksDone, tasksOf, testid, enter,
  showUsed, showCheck, showAgents, showSource,
}: {
  id?: string; selectKey: string; name: string; description: string; blurbText: string; selected: boolean; onSelect: (key: string) => void;
  builtIn?: Agent | undefined; drift?: boolean | undefined; clash?: 'kept' | 'dup' | undefined; staleLock?: boolean | undefined;
  notInstalled?: boolean | undefined; teamBadgeText?: string | undefined; teamBadgeTone?: 'blood' | 'handle' | 'outline' | undefined;
  agents: string; source: string | null;
  uses?: number | undefined; /** Whose sessions, on hover. */ usedBy?: string | undefined; /** It loads only when you name it. */ asked?: boolean; check?: CheckSummary | undefined; deep?: SkillEvidence['state'] | undefined;
  tasksDone?: number | undefined; tasksOf?: number | undefined; testid?: string;
  /** Its delay in the first-launch stagger (ms), or none. */
  enter?: number | undefined;
  showUsed: boolean; showCheck: boolean; showAgents: boolean; showSource: boolean;
}) {
  const tasks = tasksDone !== undefined && tasksOf !== undefined ? { done: tasksDone, of: tasksOf } : null;
  const c = checkCell(check, deep, tasks);
  return (
    <tr onClick={() => onSelect(selectKey)} onKeyDown={(e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(selectKey); }
      // Up and down walk the rows, as in the workflow list.
      const next = e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.key === 'ArrowUp' ? e.currentTarget.previousElementSibling : null;
      if (next instanceof HTMLElement) { e.preventDefault(); next.focus(); }
    }} tabIndex={0} aria-selected={selected} aria-label={name} data-skill={id} data-testid={testid} style={enter === undefined ? undefined : { '--d': `${enter}ms` }} className={cx(enter !== undefined && 'stagger-in', 'cursor-pointer border-b border-line outline-none transition-colors duration-150 focus-visible:bg-ink focus-visible:shadow-[inset_2px_0_0_var(--color-bone)]', selected ? 'bg-ink shadow-[inset_2px_0_0_var(--color-bone)]' : 'hover:bg-ink/70')}>
      <td className="py-2.5 pr-4 pl-8">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[13px] font-medium text-bone">{name}</span>
          {builtIn ? <StateMark state="tool" title={`Came with ${AGENT_LABEL[builtIn]} · read-only`} className="px-1"><span className="sr-only">{`came with ${AGENT_LABEL[builtIn]}`}</span></StateMark> : null}
          {drift ? <Badge tone="blood">DRIFT</Badge> : null}
          {clash ? <Badge tone="handle" title="Two skills share this name">{clash === 'kept' ? 'duplicate name · kept' : 'duplicate name'}</Badge> : null}
          {staleLock ? <Badge tone="handle" title="It was installed from another place than this copy comes from">source changed</Badge> : null}
          {notInstalled ? <Badge tone="outline">NOT INSTALLED</Badge> : null}
          {teamBadgeText && teamBadgeTone ? <><Badge tone="handle">TEAM</Badge><Badge tone={teamBadgeTone}>{teamBadgeText}</Badge></> : null}
        </div>
        {/* The first sentence; the whole description is on hover and in the drawer. */}
        <div className="truncate text-xs text-grave" title={description}>{blurbText}</div>
      </td>
      {showUsed ? <td className={cx('px-4 py-2.5 text-xs', NARROW)} data-testid="used-cell" title={usedBy}>
        {uses ? <span className="font-medium text-bone tabular-nums">{usesText(uses)}</span> : uses === 0 ? <span className="whitespace-nowrap text-grave">{asked ? 'when asked' : 'not used'}</span> : <Empty />}
      </td> : null}
      {showCheck ? <td className={cx('py-2.5 pl-4 text-xs', showAgents || showSource ? 'pr-4' : 'pr-8', NARROW)} data-testid="check-cell" aria-label={c.label} title={c.label}>
        {c.label === 'testing' ? <Working className="text-xs font-medium">{c.text}</Working>
          : c.text ? <span className={cx('font-medium tabular-nums', deep === 'fail' && !check?.last ? 'text-blood-hot' : 'text-bone')}>{c.text}{check?.last && check.last.errors === 0 ? <span className="font-normal text-grave"> right</span> : null}</span> : <Empty />}
        {c.delta ? <span className={cx('ml-1.5 font-semibold', c.delta.tone === 'up' ? 'text-bone' : c.delta.tone === 'down' ? 'text-blood-hot' : 'text-grave')}>{c.delta.text.split(' ')[0]}</span> : null}
        {check?.edited ? <span className="ml-1.5 text-grave">· edited</span> : null}
      </td> : null}
      {/* Every agent loading it is the usual case, so that cell is empty; a gap names the agents. */}
      {showAgents ? <td className={cx('px-4 py-2.5 text-xs text-fog', MID)} data-testid="agents-cell" aria-label={agents === ALL_AGENTS ? ALL_AGENTS : undefined}>{agents === ALL_AGENTS ? '' : agents}</td> : null}
      {showSource ? <td className={cx('truncate py-2.5 pr-8 pl-4 text-xs text-fog', WIDE)} title={source ?? undefined}>{source ?? <Empty />}</td> : null}
    </tr>
  );
});
