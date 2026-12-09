import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Agent, ScanResult, Skill } from '../../../../src/core/types.ts';
import type { ActionView, LibrarySkill, SkillEvidence, TeamView, ToolSkillKind } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import type { SkillSelect, SkillsFocus } from '../../shell/nav.logic.ts';
import { Badge, Button, Check, Icon, Input, PageHeader, Segmented, Select, StateMark, behindDrawer, cx, escapeClosesDrawer, shownSkill, tilde, usePopover, type PlanRequest, WORDS } from '../../ui/index.ts';
import type { EvalOpen } from '../../shell/nav.logic.ts';
import { SkillDrawer } from './SkillDrawer.tsx';
import { ALL_AGENTS, blurb, evalSummary, evidenceCell, isEvidenceFilter, agentsCell, matchesEvidence, quietColumns, type EvidenceFilter, type Scope } from './skills.logic.ts';
import { teamBadge, teamRowsFor } from './team.logic.ts';
import { TeamDrawer } from './TeamDrawer.tsx';

const AGENT_LABEL: Record<Agent, string> = { shared: '~/.agents', 'claude-code': 'Claude Code', codex: 'Codex', cursor: 'Cursor', antigravity: 'Antigravity' };
const AGENTS: Agent[] = ['shared', 'claude-code', 'codex', 'cursor', 'antigravity'];
const isAgent = (value: string): value is Agent => (AGENTS as string[]).includes(value);

const agentsOf = (s: Skill): Agent[] => [...new Set(s.copies.flatMap((c) => c.installs.map((i) => i.agent)))];
const isYours = (s: Skill) => !s.builtIn;
type Kind = 'yours' | 'built-in';
const HARNESS_ORDER: Agent[] = ['claude-code', 'codex', 'cursor', 'antigravity'];

/** `focus` narrows the list to a few names (from the Overview or ⌘K) until cleared; `select` opens one skill. */
export function SkillsScreen({ scan, focus, select, onClearFocus, onAdd, onPlan, onApplied, onUndo, onChanged, onEvals, team, onTeam }: {
  scan: ScanResult; focus?: SkillsFocus; select?: SkillSelect & { n: number }; onClearFocus: () => void;
  onAdd: () => void; onPlan: (request: PlanRequest) => void; onApplied: (a: ActionView, undoHere?: boolean) => void; onUndo: (actionId: string) => void;
  onChanged: () => void; onEvals: (open: EvalOpen) => void;
  team: TeamView | undefined; onTeam: () => void;
}) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>('all');
  const [agent, setAgent] = useState<Agent | 'all'>('all');
  const [kind, setKind] = useState<Kind>('yours');
  const [driftOnly, setDriftOnly] = useState(false);
  const [noSourceOnly, setNoSourceOnly] = useState(false);
  const [selected, setSelected] = useState<string | undefined>(select?.name ?? focus?.select);
  const [library, setLibrary] = useState<LibrarySkill[]>([]);
  const [teamSelected, setTeamSelected] = useState<string>();
  const [evidence, setEvidence] = useState<SkillEvidence[]>([]);
  const [evidenceFilter, setEvidenceFilter] = useState<EvidenceFilter>(focus?.evidence ?? 'all');
  const focusNames = useMemo(() => (focus && focus.names.length > 0 ? new Set(focus.names) : null), [focus]);
  // Only your skills unless Settings › Folders turns on a kind of tool skill.
  const [toolKinds, setToolKinds] = useState<ToolSkillKind[]>([]);
  useEffect(() => {
    const load = () => { void bridge().api.settings().then((s) => setToolKinds(s.toolSkills)); };
    load();
    window.addEventListener('skiller-settings', load);
    return () => window.removeEventListener('skiller-settings', load);
  }, []);
  const toolSkills = useMemo(() => scan.skills.filter((s) => s.builtIn && shownSkill(s, toolKinds)), [scan, toolKinds]);

  useEffect(() => {
    void bridge().api.library().then(setLibrary);
    void bridge().api.evidence().then(setEvidence);
  }, [scan]);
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
    const id = requestAnimationFrame(() => {
      document.querySelector(`table[aria-label="Skills"] tr[data-skill="${CSS.escape(select.name)}"]`)?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(id);
  }, [select]);

  const lib = useMemo(() => new Map(library.map((l) => [l.name, l])), [library]);
  const sourceless = (s: Skill) => isYours(s) && !s.source && !lib.get(s.name)?.sourceLabel;
  /** Skills Skiller keeps a source for but no agent loads: listed so you can sync them back. */
  const notInstalled = useMemo(() => library.filter((l) => !scan.skills.some((s) => s.name === l.name && isYours(s))), [library, scan]);

  const q = query.trim().toLowerCase();
  const matches = (name: string, description: string) => !q || name.toLowerCase().includes(q) || description.toLowerCase().includes(q);
  const visible = scope === 'team' ? [] : scan.skills.filter((s) =>
    (focusNames ? focusNames.has(s.name) && isYours(s) : kind === 'yours' || toolSkills.length === 0 ? isYours(s) : scope === 'all' && !isYours(s) && shownSkill(s, toolKinds)) &&
    (!driftOnly || s.drift) &&
    (!noSourceOnly || sourceless(s)) &&
    (agent === 'all' || agentsOf(s).includes(agent)) &&
    matchesEvidence(evidenceOf.get(s.name), evidenceFilter) &&
    matches(s.name, s.description))
    .sort((a, b) => HARNESS_ORDER.indexOf(a.builtIn ?? 'shared') - HARNESS_ORDER.indexOf(b.builtIn ?? 'shared') || a.name.localeCompare(b.name));
  const extra = kind === 'built-in' || scope === 'team' || driftOnly || noSourceOnly || agent !== 'all' || evidenceFilter !== 'all' || focusNames ? [] : notInstalled.filter((l) => matches(l.name, ''));
  const teamList = kind === 'built-in' || focusNames || driftOnly || noSourceOnly || agent !== 'all' || evidenceFilter !== 'all' ? [] : teamRowsFor(team, scope, query);

  const counts = useMemo(() => {
    const pool = scan.skills.filter(isYours);
    const builtIn = toolSkills.length;
    return { skills: pool.length, builtIn, drift: pool.filter((s) => s.drift).length, orphans: pool.filter((s) => !s.source && !lib.get(s.name)?.sourceLabel).length };
  }, [scan, lib, toolSkills]);
  const evals = useMemo(() => evalSummary(evidence, new Set(scan.skills.filter(isYours).map((s) => s.name))), [evidence, scan]);

  const sourceOf = (s: Skill): string | null => {
    const label = (isYours(s) ? lib.get(s.name)?.sourceLabel : undefined) ?? s.source?.url?.replace(/^https:\/\//, '') ?? (s.builtIn ? builtInSource(s) : null);
    return label === null ? null : tilde(label, scan.home);
  };
  const teamSource = (r: { version: number; ownerName: string }) => `${team?.status.state === 'unpaired' ? '' : team?.status.team ?? ''} · v${r.version} by ${r.ownerName}`;
  // Loaded by and Source show only when some row says something: "All agents" and "—" on every row is noise.
  // A tool's own skill sits under "Came with <tool>", so its Loaded by saying that tool again is noise.
  const rowAgents = (s: Skill) => { const a = agentsCell(s, scan.locations); return s.builtIn && a === AGENT_LABEL[s.builtIn] ? ALL_AGENTS : a; };
  const quiet = quietColumns([
    ...visible.map((s) => ({ agents: rowAgents(s), source: sourceOf(s) })),
    ...extra.map((l) => ({ agents: 'none', source: l.sourceLabel })),
    ...teamList.map((r) => ({ agents: teamBadge(r, WORDS).here, source: teamSource(r) })),
  ]);
  // Evals test your skills only: a list of tool skills has no Eval column.
  const columns = { ...quiet, eval: visible.some(isYours) || extra.length > 0 || teamList.length > 0 };
  const skill = scan.skills.find((s) => s.id === selected);
  const teamRow = team?.skills.find((r) => r.name === teamSelected);
  const drawerName = skill ? selected : notInstalled.some((l) => l.name === selected) ? selected : undefined;
  const more = usePopover();
  const open = drawerName ?? (teamRow && team ? teamRow.name : undefined);
  const closeDrawer = () => { setSelected(undefined); setTeamSelected(undefined); };
  // When the drawer closes and focus fell to the page with it, focus goes back to the row it came from.
  const lastOpen = useRef<string>(undefined);
  useEffect(() => {
    const row = lastOpen.current;
    lastOpen.current = open;
    if (open || !row) return;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    document.querySelector<HTMLElement>(`table[aria-label="Skills"] tr[aria-label="${CSS.escape(row)}"]`)?.focus();
  }, [open]);

  // Escape closes the drawer wherever focus is (the sidebar too), unless a dialog or popover takes it first.
  const closeRef = useRef(closeDrawer);
  closeRef.current = closeDrawer;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (escapeClosesDrawer(e)) closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="flex h-full">
      <section className={cx('flex min-w-0 flex-1 flex-col overflow-hidden', open && behindDrawer)} aria-label="Skill map">
        <PageHeader
          title="Skills"
          summary={
            <p className="mt-1 text-[13px] text-grave" data-testid="skill-summary">
              {scope === 'team' ? `${teamList.length} team skill${teamList.length === 1 ? '' : 's'}` : kind === 'built-in' && toolSkills.length > 0 ? <>{counts.builtIn} came with your tools · read-only</>
                // Yours: "Yours 73" is right below, so the line says how their evals are going, and what needs you.
                : <>
                  {toolSkills.length === 0 ? `${counts.skills} of yours · ` : ''}
                  {evals.tested === 0 ? 'No evals yet' : `${evals.tested} with an eval`}
                  {evals.failing > 0 ? <> · <button type="button" className="no-drag text-blood-hot underline decoration-blood/40 underline-offset-2 hover:decoration-blood-hot" aria-pressed={evidenceFilter === 'fail'} onClick={() => setEvidenceFilter(evidenceFilter === 'fail' ? 'all' : 'fail')} data-testid="failing-count">{evals.failing} failing</button></> : null}
                  {evals.stale > 0 ? ` · ${evals.stale} stale` : null}
                  {counts.drift > 0 ? <> · <span className="text-blood-hot">{counts.drift} drifted</span></> : null}
                </>}
            </p>
          }
        >
          <Button tone="primary" onClick={onAdd}><Icon name="plus" />Add skill</Button>
        </PageHeader>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-8 pb-4">
          <Input aria-label="Search skills" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} className="w-44" />
          {toolSkills.length > 0 ? <Segmented label="Whose" value={kind} onChange={(v) => { setKind(v); setSelected(undefined); }} options={[{ value: 'yours', label: `Yours ${counts.skills}` }, { value: 'built-in', label: `From tools ${counts.builtIn}` }]} /> : null}
          {team && team.status.state !== 'unpaired' ? <Segmented label="Scope" value={scope} onChange={setScope} options={[{ value: 'all', label: 'All' }, { value: 'private', label: 'Private' }, { value: 'team', label: 'Team' }]} /> : null}
          <Select aria-label="Agent" value={agent} onChange={(e) => setAgent(isAgent(e.target.value) ? e.target.value : 'all')}>
            <option value="all">All agents</option>
            {AGENTS.map((a) => <option key={a} value={a}>{AGENT_LABEL[a]}</option>)}
          </Select>
          <Select aria-label="Eval" value={evidenceFilter} onChange={(e) => setEvidenceFilter(isEvidenceFilter(e.target.value) ? e.target.value : 'all')}>
            <option value="all">Any eval</option>
            <option value="pass">pass</option>
            <option value="fail">fail</option>
            <option value="stale">stale</option>
            <option value="untested">untested</option>
          </Select>
          <details ref={more} className="relative">
            <summary className={cx('no-drag flex h-8 cursor-pointer list-none items-center rounded-lg border px-3 text-[13px] hover:text-bone [&::-webkit-details-marker]:hidden', driftOnly || noSourceOnly ? 'border-line-strong text-bone' : 'border-line text-fog')}>
              More{driftOnly || noSourceOnly ? ` · ${Number(driftOnly) + Number(noSourceOnly)}` : ''}
            </summary>
            <div className="absolute top-9 right-0 z-20 w-64 space-y-2 rounded-xl border border-line-strong bg-panel p-3 shadow-2xl shadow-black">
              <Check checked={driftOnly} onChange={setDriftOnly}>Drift only</Check>
              <Check checked={noSourceOnly} onChange={setNoSourceOnly}>No source only{counts.orphans > 0 ? ` (${counts.orphans})` : ''}</Check>
            </div>
          </details>
          {focus ? (
            <span className="flex h-8 items-center gap-2 rounded-lg bg-ink-hot px-2.5 text-xs text-bone" data-testid="skills-focus">
              Showing: {focus.label}
              <button type="button" className="no-drag text-fog hover:text-bone" aria-label="Show all skills" onClick={onClearFocus}>✕</button>
            </span>
          ) : null}
          {noSourceOnly ? <p className="w-full text-xs text-grave" data-testid="no-source-note">{NO_SOURCE}</p> : null}
        </div>
        <div className="@container min-h-0 flex-1 overflow-auto">
          <table className={cx('w-full table-fixed text-sm', visible.length + extra.length + teamList.length === 0 && 'hidden')} aria-label="Skills">
            <colgroup><col /><col className={cx('w-40', NARROW)} />{columns.agents ? <col className={cx('w-44', MID)} /> : null}{columns.source ? <col className={cx('w-44', MID)} /> : null}</colgroup>
            <thead className="sticky top-0 z-10 border-b border-line bg-void text-left text-[11px] font-medium text-grave">
              <tr>
                <th className="py-2.5 pr-4 pl-8">Skill</th>
                {columns.eval ? <th className={cx('py-2.5 pl-4', columns.agents || columns.source ? 'pr-4' : 'pr-8', NARROW)}>Eval</th> : null}
                {columns.agents ? <th className={cx('px-4 py-2.5', MID)}>Loaded by</th> : null}
                {columns.source ? <th className={cx('py-2.5 pr-8 pl-4', MID)}>Source</th> : null}
              </tr>
            </thead>
            <tbody>
              {visible.map((s, i) => {
                const l = isYours(s) ? lib.get(s.name) : undefined;
                const heading = s.builtIn && s.builtIn !== visible[i - 1]?.builtIn ? s.builtIn : undefined;
                return (
                  <Fragment key={s.id}>
                  {heading ? (
                    <tr className="border-b border-line bg-void" data-testid="harness-heading"><td colSpan={1 + Number(columns.eval) + Number(columns.agents) + Number(columns.source)} className="px-8 pt-5 pb-2 text-[11px] font-semibold tracking-wide text-grave uppercase">
                      Came with {AGENT_LABEL[heading]} · {visible.filter((x) => x.builtIn === heading).length}
                    </td></tr>
                  ) : null}
                  <Row id={s.id} name={s.name} description={s.description} selected={s.id === selected} onSelect={() => { setSelected(s.id); setTeamSelected(undefined); }}
                    badges={<>
                      {s.builtIn ? <StateMark state="tool" title={`Came with ${AGENT_LABEL[s.builtIn]} · read-only`} className="px-1"><span className="sr-only">{`came with ${AGENT_LABEL[s.builtIn]}`}</span></StateMark> : null}
                      {s.drift ? <Badge tone="blood">DRIFT</Badge> : null}
                      {s.clash ? <Badge tone="handle" title="Two different skills share this name; your agents may load either">{l?.keptClash ? 'same name ×2 · kept' : 'same name ×2'}</Badge> : null}
                      {s.staleLock ? <Badge tone="handle" title="The lock file records a different version than the one installed">lock out of date</Badge> : null}
                    </>}
                    agents={rowAgents(s)}
                    source={sourceOf(s)}
                    evidence={s.builtIn ? undefined : evidenceOf.get(s.name)} columns={columns}
                  />
                  </Fragment>
                );
              })}
              {extra.map((l) => (
                <Row key={`lock:${l.name}`} name={l.name} description="Its source is kept, but no agent loads it." selected={l.name === selected} onSelect={() => { setSelected(l.name); setTeamSelected(undefined); }}
                  badges={<Badge tone="outline">NOT INSTALLED</Badge>} agents="none" source={l.sourceLabel} columns={columns} />
              ))}
              {teamList.map((r) => {
                const b = teamBadge(r, WORDS);
                return (
                  <Row key={`team:${r.name}`} name={r.name} description={r.description} selected={r.name === teamSelected} onSelect={() => { setTeamSelected(r.name); setSelected(undefined); }}
                    badges={<><Badge tone="handle">TEAM</Badge><Badge tone={b.tone}>{b.badge}</Badge></>} agents={b.here} source={teamSource(r)} testid="team-row" columns={columns} />
                );
              })}
            </tbody>
          </table>
          {visible.length + extra.length + teamList.length === 0 ? (
            <p className="px-8 py-10 text-[13px] text-grave" data-testid="skills-empty">
              {scope === 'team' ? (team?.status.state === 'unpaired' || !team ? 'Not connected to a team.' : 'No team skills yet. Share one from its detail.') : 'No skills match.'}
            </p>
          ) : null}
        </div>
      </section>
      {drawerName ? (
        <SkillDrawer
          key={drawerName}
          name={drawerName}
          skill={skill}
          scan={scan}
          initialTab={select?.name === drawerName ? select.tab : undefined}
          initialEdit={select?.name === drawerName ? select.edit : undefined}
          onClose={closeDrawer}
          onPlan={onPlan}
          onApplied={onApplied}
          onUndo={onUndo}
          onChanged={onChanged}
          onEvals={onEvals}
          evidence={evidenceOf.get(drawerName)}
          team={team}
          onTeam={onTeam}
        />
      ) : null}
      {!drawerName && teamRow && team ? (
        <TeamDrawer key={`team:${teamRow.name}`} row={teamRow} team={team} onClose={closeDrawer} onPlan={onPlan} onTeam={onTeam} />
      ) : null}
    </div>
  );
}

const NO_SOURCE = 'No source: Skiller found no git repo, install lock or GitHub import for these. They still work; the source only matters for updates.';

/** Where a built-in skill comes from, in words: claude.ai, a plugin, or the agent itself. */
function builtInSource(s: Skill): string {
  const kinds = new Set(s.copies.flatMap((c) => c.installs.filter((i) => i.agent === s.builtIn).map((i) => i.kind)));
  if (kinds.has('synced')) return 'claude.ai';
  if (kinds.has('plugin')) return `plugin · ${s.copies[0]?.lineage ?? ''}`;
  return `${AGENT_LABEL[s.builtIn ?? 'shared']} itself`;
}

/** Columns a narrow list drops (a small window, or the drawer open): the drawer shows them for the open skill. */
const MID = '@max-[46rem]:hidden';
const NARROW = '@max-[30rem]:hidden';

const TONE = { blood: 'text-blood-hot', bone: 'text-bone', fog: 'text-fog', grave: 'text-grave' } as const;

function Row({ id, name, description, selected, onSelect, badges, agents, source, evidence, testid, columns }: {
  id?: string; name: string; description: string; selected: boolean; onSelect: () => void; badges: ReactNode; agents: string; source: string | null; evidence?: SkillEvidence | undefined; testid?: string;
  columns: { agents: boolean; source: boolean; eval?: boolean };
}) {
  const ev = evidenceCell(evidence);
  return (
    <tr onClick={onSelect} onKeyDown={(e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(); }
      // Up and down walk the rows, as in the workflow list.
      const next = e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.key === 'ArrowUp' ? e.currentTarget.previousElementSibling : null;
      if (next instanceof HTMLElement) { e.preventDefault(); next.focus(); }
    }} tabIndex={0} aria-selected={selected} aria-label={name} data-skill={id} data-testid={testid} className={cx('cursor-pointer border-b border-line outline-none focus-visible:bg-ink focus-visible:shadow-[inset_2px_0_0_var(--color-bone)]', selected ? 'bg-ink shadow-[inset_2px_0_0_var(--color-bone)]' : 'hover:bg-ink/60')}>
      <td className="py-2.5 pr-4 pl-8">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[13px] font-medium text-bone">{name}</span>
          {badges}
        </div>
        {/* The first sentence; the whole description is on hover and in the drawer. */}
        <div className="truncate text-xs text-grave" title={description}>{blurb(description)}</div>
      </td>
      {columns.eval === false ? null : <td className={cx('py-2.5 pl-4 text-xs', columns.agents || columns.source ? 'pr-4' : 'pr-8', NARROW)} data-testid="evidence-cell" aria-label={ev.word ? undefined : ev.label} title={ev.word ? undefined : ev.label}>
        {ev.word ? <div className={cx('font-medium', TONE[ev.tone])}>{ev.glyph ? <span aria-hidden className="mr-1">{ev.glyph}</span> : null}<span>{ev.word}</span></div> : <span aria-hidden className={TONE[ev.tone]}>{ev.glyph}</span>}
        {ev.detail ? <div className="truncate text-grave" title={ev.detail}>{ev.detail}</div> : null}
      </td>}
      {/* Every agent loading it is the usual case, so that cell is empty; a gap names the agents. */}
      {columns.agents ? <td className={cx('px-4 py-2.5 text-xs text-fog', MID)} data-testid="agents-cell" aria-label={agents === ALL_AGENTS ? ALL_AGENTS : undefined}>{agents === ALL_AGENTS ? '' : agents}</td> : null}
      {columns.source ? <td className={cx('truncate py-2.5 pr-8 pl-4 text-xs text-fog', MID)} title={source ?? undefined}>{source ?? ''}</td> : null}
    </tr>
  );
}
