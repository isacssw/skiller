import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Agent, Copy, ScanResult, Skill } from '../../../../src/core/types.ts';
import type { ActionView, EditorApp, EditProposalView, EvalsView, FileChange, InstallRow, Plan, SkillDetail, SkillEvidence, TeamView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Button, Dialog, DrawerClose, InfoTip, MarkdownDocument, PlanOps, PlanWarnings, ProposalPanel, ProposeDialog, Segmented, SkillMarkdown, SkillsTouch, StateMark, useDrawerFocus, Eyebrow, Input, Select, Tabs, Tile, cx, diffLines, errorText, runNow, tilde, day, when, type DiffLine, type PlanRequest } from '../../ui/index.ts';
import type { EvalOpen } from '../../shell/nav.logic.ts';
import { CheckTab } from './CheckTab.tsx';
import { isCoding } from '../../ui/index.ts';
import { changesMoved, LOOK_EVERY_MS, OpenInMenu, stillLooking } from '../../ui/index.ts';
import { ShareDialog } from './ShareDialog.tsx';
import { blurb, failedTargets, drawerLayout, drawerWide, type DrawerLayout, installAction, installHint, mapTabLine, removeAsks, skillChecks, stateWord, suiteEvidenceLine } from './skills.logic.ts';
import { shareOff } from './team.logic.ts';

const AGENT_LABEL: Record<Agent, string> = { shared: '~/.agents', 'claude-code': 'Claude Code', codex: 'Codex', cursor: 'Cursor', antigravity: 'Antigravity' };
type Tab = 'content' | 'check' | 'map' | 'installs' | 'history';
const TABS: { id: Tab; label: string }[] = [{ id: 'content', label: 'Content' }, { id: 'check', label: 'Check' }, { id: 'map', label: 'Map' }, { id: 'installs', label: 'Installs' }, { id: 'history', label: 'History' }];

type Props = {
  /** How the drawer sits beside the list (skills.logic.ts DRAWER_LAYOUT). */
  layout: DrawerLayout;
  name: string; skill: Skill | undefined; scan: ScanResult; initialTab?: 'content' | 'check' | 'map' | 'installs' | 'history'; initialEdit?: boolean;
  onClose: () => void; onPlan: (request: PlanRequest) => void; onChanged: () => void; onEvals: (open: EvalOpen) => void;
  /** The whole map of a skill that calls others. */
  onMap: (name: string) => void;
  /** Settings › Agent, when no agent can run a check. */
  onAgentSettings: () => void;
  /** After the agent's edit is applied (the toast, a rescan), and its Undo. */
  onApplied: (a: ActionView, undoHere?: boolean) => void; onUndo: (actionId: string) => void;
  evidence?: SkillEvidence | undefined;
  team?: TeamView | undefined; onTeam?: () => void;
};

/** The detail drawer: the source, then Content · Check · Map (a skill that calls others) · Installs · History. */
export function SkillDrawer({ layout, name, skill, scan, initialTab, initialEdit, onClose, onPlan, onChanged, onEvals, onMap, onAgentSettings, onApplied, onUndo, evidence, team, onTeam }: Props) {
  const drawer = useDrawerFocus();
  const [sharing, setSharing] = useState(false);
  const [shared, setShared] = useState<string>();
  const paired = team !== undefined && team.status.state !== 'unpaired';
  const onTeamSkill = team?.skills.some((s) => s.name === name) ?? false;
  const off = shareOff(name, team);
  const builtIn = skill?.builtIn;
  // It opens on what the skill says: Content.
  const [tab, setTab] = useState<Tab>(initialTab ?? 'content');
  const [detail, setDetail] = useState<SkillDetail>();
  const [error, setError] = useState<string>();
  // The agent's proposal is the work in front of you: the drawer widens for it and keeps that width until it closes.
  const [proposalOpen, setProposalOpen] = useState(false);
  const onProposal = useCallback((status: EditProposalView['status']) => setProposalOpen((wide) => drawerWide(wide, status)), []);
  // Only the first read of a skill picks its tab: a rescan never moves you off the tab you chose.
  const opened = useRef<string>(undefined);
  const reload = useCallback(() => {
    bridge().api.skillDetail(name).then((d) => {
      setDetail(d);
      setError(undefined);
      const first = opened.current !== name;
      opened.current = name;
      // A built-in skill whose SKILL.md can't be read has nothing to show under Content, and a drifted or clashing
      // skill's fix is under Installs: those open there.
      const toFix = d.installs.some((r) => r.state === 'drifted') || (d.clash !== null && !d.clash.kept);
      if ((d.builtIn && d.content === '') || (first && toFix)) setTab((t) => (t === 'content' && !initialTab ? 'installs' : t));
    }, (e: unknown) => setError(errorText(e)));
  }, [name, initialTab]);
  useEffect(reload, [reload, scan]);
  const home = scan.home;
  const unreadable = detail?.builtIn && detail.content === '' ? detail.readOnly : null;

  return (
    <aside ref={drawer} tabIndex={-1} className={cx(drawerLayout(layout, proposalOpen).aside, 'outline-none bg-panel')} data-layout={layout} aria-label="Skill detail" data-wide={proposalOpen || undefined}>
      <div className="drag h-10 shrink-0" />
      <div className="space-y-4 px-6 pb-8">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {/* Where it lives, only when that tells you something: plain "Private" with no team is every skill. */}
            {builtIn || onTeamSkill || detail?.imported || detail?.managed || paired ? (
              <div className="text-xs text-grave" data-testid="drawer-scope">{builtIn ? <StateMark state="tool">{`came with ${AGENT_LABEL[builtIn]} · read-only`}</StateMark> : onTeamSkill ? 'Team' : detail?.imported ? 'Private · from GitHub' : detail?.managed ? 'Private · installed by Skiller' : 'Private'}</div>
            ) : null}
            <h2 className="text-lg font-semibold">{skill?.name ?? name}</h2>
            {/* Its first sentence; the whole description is on hover, and in SKILL.md under Content. */}
            <p className="selectable mt-1 text-sm text-fog" title={skill?.description ?? detail?.description} data-testid="drawer-description">{blurb(skill?.description ?? detail?.description ?? '', 160)}</p>
          </div>
          <DrawerClose onClose={onClose} full={layout === 'page'} />
        </div>
        {builtIn ? (
          <Tile className="space-y-1 text-xs" role="region" aria-label="Built-in skill">
            <p className="text-fog">{AGENT_LABEL[builtIn]} ships this skill{skill?.copies.some((c) => c.installs.some((i) => i.kind === 'synced')) ? ' (synced from claude.ai)' : ''}. Read-only.</p>
          </Tile>
        ) : <SourceTile skill={skill} detail={detail} home={home} />}
        {paired && !onTeamSkill && !builtIn ? (
          <div className="flex items-center gap-3" data-testid="share-row">
            <Button size="sm" tone="handle" disabled={off !== null} title={off ?? undefined} onClick={() => setSharing(true)}>Share with {team.status.state === 'unpaired' ? 'the team' : team.status.team}</Button>
            {off ? <span className="text-xs text-fog" data-testid="share-off">{off}</span> : null}
          </div>
        ) : null}
        {shared ? <p role="status" className="text-sm font-medium text-bone">{shared}</p> : null}
        <Tabs label="Skill tabs" value={tab} tabs={TABS.filter((t) => (t.id !== 'map' || (detail?.calls.length ?? 0) > 0) && (!builtIn || t.id !== 'history'))} onChange={setTab} />
        {error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : null}
        <div role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label}>
          {tab === 'content' && !detail && !error ? <p className="text-xs text-grave" data-testid="content-loading">Reading SKILL.md…</p> : null}
          {tab === 'content' && unreadable ? <p className="text-xs text-fog" data-testid="content-unreadable">{unreadable}</p> : null}
          {tab === 'content' && detail && !unreadable ? <ContentTab detail={detail} home={home} initialEdit={initialEdit ?? false} evidence={evidence} onEvals={onEvals} onCheck={() => setTab('check')} onPlan={onPlan} onApplied={onApplied} onUndo={onUndo} onProposal={onProposal} onChanged={() => { reload(); onChanged(); }} /> : null}
          {tab === 'check' ? (
            <div className="space-y-6">
              <CheckTab name={name} editable={!builtIn && !detail?.readOnly && !detail?.imported} revision={skill?.copies[0]?.hash ?? ''} onApplied={onApplied} onUndo={onUndo} onProposal={onProposal} onAgentSettings={onAgentSettings} />
              <DeepCheck name={name} coding={isCoding(name, skill?.description ?? detail?.description ?? '')} evidence={evidence} onEvals={onEvals} />
            </div>
          ) : null}
          {tab === 'map' && detail ? <MapTab detail={detail} onMap={() => onMap(name)} /> : null}
          {tab === 'installs' ? <InstallsTab detail={detail} skill={skill} home={home} onPlan={onPlan} onApplied={(a) => onApplied(a)} onChanged={() => { reload(); onChanged(); }} /> : null}
          {tab === 'history' && detail ? <HistoryTab detail={detail} /> : null}
        </div>
      </div>
      {sharing ? <ShareDialog name={name} role={team?.me?.role} onClose={() => setSharing(false)} onShared={(text) => { setSharing(false); setShared(text); onTeam?.(); }} /> : null}
    </aside>
  );
}

/** What the skill calls, and the way to its whole map. */
function MapTab({ detail, onMap }: { detail: SkillDetail; onMap: () => void }) {
  return (
    <div className="space-y-3" data-testid="map-tab">
      <p className="text-sm text-fog" data-testid="map-tab-count">{mapTabLine(detail.name, detail.calls.length, detail.missingCalls.length)}</p>
      <ul className="flex flex-wrap gap-1.5" aria-label="Skills it calls">
        {detail.calls.map((c) => <li key={c} className="rounded-md border border-line px-2 py-0.5 text-xs text-bone">{c}</li>)}
        {detail.missingCalls.map((c) => <li key={c} className="rounded-md border border-dashed border-blood px-2 py-0.5 text-xs text-fog" title="Not installed here">{c}</li>)}
      </ul>
      <Button tone="primary" onClick={onMap}>Open map</Button>
    </div>
  );
}

/**
 * The optional deep check: a bug fixed on a sample repository with this skill, graded. Offered on a skill about code,
 * or one an eval already covers; its suites, and their results.
 */
function DeepCheck({ name, coding, evidence, onEvals }: { name: string; coding: boolean; evidence: SkillEvidence | undefined; onEvals: (open: EvalOpen) => void }) {
  const [view, setView] = useState<EvalsView>();
  const [error, setError] = useState<string>();
  useEffect(() => { bridge().api.evals().then(setView, (e: unknown) => setError(errorText(e))); }, [name]);
  const suites = view?.suites.filter((s) => s.skills.includes(name)) ?? [];
  const own = suites.find((s) => s.targetKind === 'skill' && s.title === name);
  const [starting, setStarting] = useState<string>();
  const rerun = (suiteId: string, version: number) => {
    setStarting(suiteId);
    bridge().api.startRun({ suiteId, version, scope: 'all' }).then((r) => onEvals({ kind: 'run', id: r.manifest.id }), (e: unknown) => setError(errorText(e))).finally(() => setStarting(undefined));
  };
  if (!view || (!coding && suites.length === 0)) return null;
  return (
    <div className="space-y-3 border-t border-line pt-4" role="region" aria-label="Deep check" data-testid="deep-check">
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-semibold text-bone">{deepHeading(evidence)}</h3>
        <InfoTip label="About the deep check"><span>Your agent fixes a bug in a sample repo with this skill; tests and a judge grade it. Minutes per trial.</span></InfoTip>
      </div>
      {error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : null}
      {/* One row per suite: its result when it has one, else what it is. Never a second card for the same suite. */}
      {suites.length ? (
        <ul className="space-y-1.5" aria-label="Suites covering this skill">
          {suites.map((s) => {
            const ev = evidence?.suites.find((e) => e.suiteId === s.id);
            return (
              <li key={s.id} className="rounded-xl border border-line px-3 py-2 text-sm" {...(ev ? { 'data-evidence': s.id } : {})}>
                <div className="flex items-center justify-between gap-2">
                  {ev ? <span className={cx('font-medium', ev.state === 'fail' ? 'text-blood-hot' : 'text-bone')}>{suiteEvidenceLine(ev)}</span>
                    : <span><span className="font-medium text-bone">{s.title}</span> <span className="text-fog">v{s.version} {s.status}{s.lastRun ? ` · ${s.lastRun.counts.passed}/${s.lastRun.counts.completed}` : ' · never run'}</span></span>}
                  <span className="flex shrink-0 gap-1.5">
                    {ev?.point ? <Button size="sm" tone="ghost" onClick={() => onEvals({ kind: 'run', id: ev.point?.run ?? '' })}>Run #{ev.point.number}</Button> : null}
                    <Button size="sm" tone="ghost" onClick={() => onEvals({ kind: 'suite', id: s.id })}>Suite</Button>
                  </span>
                </div>
                {ev?.state === 'stale' ? (
                  <div className="mt-1 flex items-center gap-2 text-xs">
                    <span className="text-fog">Stale: tested on {ev.tested?.slice(0, 7) ?? '?'}, now {ev.current?.slice(0, 7) ?? 'gone'}.</span>
                    <Button size="sm" tone="primary" disabled={starting === s.id} onClick={() => rerun(s.id, ev.version)}>Re-run {ev.title}</Button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {own ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => onEvals({ kind: 'draft', target: { kind: 'skill', id: name }, tasks: 3 })}>Set up a deep check</Button>
          <span className="text-[11px] text-grave" data-testid="deep-setup-note">Starts your agent drafting 3 tasks. Nothing runs until you approve.</span>
        </div>
      )}
    </div>
  );
}

/**
 * Where the skill comes from, as one quiet line ("example/stack"), its path, commit and copy on hover. No source
 * known: no line at all (Skills' "without a source" filter lists those). A stale installer lock still says so.
 */
function SourceTile({ skill, detail, home }: { skill: Skill | undefined; detail: SkillDetail | undefined; home: string }) {
  const p = detail?.provenance;
  const fromHub = p?.kind === 'github' ? p : undefined;
  const known = detail?.managed || detail?.owned
    ? {
      label: (fromHub ? repoOf(fromHub.url) : detail.sourceLabel) ?? '',
      more: [fromHub?.path, fromHub?.commit ? `at ${fromHub.commit.slice(0, 10)}` : null, detail.source ? `one copy in ${tilde(detail.source, home)}` : null],
    }
    : skill?.source
      ? { label: repoOf(skill.source.url ?? ''), more: [skill.source.skillPath, skill.source.commit ? `at ${skill.source.commit.slice(0, 10)}` : null, `recorded by ${skill.source.recordedBy}`] }
      : null;
  if (!known && !skill?.staleLock) return null;
  return (
    <div className="space-y-2 text-xs" data-testid="drawer-source">
      {known ? (
        <p className="selectable truncate text-grave" title={known.more.filter(Boolean).join(' · ') || undefined}>
          <span className="font-medium text-fog">{known.label}</span>
        </p>
      ) : null}
      {skill?.staleLock ? <div className="border-l-4 border-handle pl-2 text-bone">The installer lock says {skill.staleLock.lockedSource}, but {skill.staleLock.reason}.</div> : null}
    </div>
  );
}

/** A source URL as people say it: "example/stack", not "https://github.com/example/stack". */
const repoOf = (url: string): string => url.replace(/^https:\/\/(github\.com\/)?/, '');

// --- Installs

/** The copies show at once, from the scan; the agents, clash and delete need the detail. */
function InstallsTab({ detail, skill, home, onPlan, onApplied, onChanged }: { detail: SkillDetail | undefined; skill: Skill | undefined; home: string; onPlan: (r: PlanRequest) => void; onApplied: (a: ActionView) => void; onChanged: () => void }) {
  const [dialog, setDialog] = useState<'drift' | 'clash' | 'delete' | null>(null);
  const [removing, setRemoving] = useState<string>();
  const [removeError, setRemoveError] = useState<string>();
  // A Remove that does more than its row says opens the confirm with that plan.
  const [asking, setAsking] = useState<Plan>();
  const failed = failedTargets(detail?.history ?? []);
  const latest = detail?.history[0];
  const api = bridge().api;
  // An agent that ships its own skill of this name (the clash) already loads one: installing yours makes two.
  const ownCopy = (row: InstallRow) => row.state === 'missing' ? skill?.copies.find((c) => c.installs.some((i) => i.agent === row.dest && i.kind !== 'catalog')) : undefined;
  const shipsOwn = (row: InstallRow) => !!ownCopy(row);
  const name = detail?.name ?? skill?.name ?? '';
  const install = (row: InstallRow) => onPlan({ verb: 'Install', load: () => api.planSync({ skills: [name], dests: [row.dest] }) });
  // Remove from one agent at once: Undo is in the toast.
  const remove = (row: InstallRow) => {
    setRemoving(row.dest);
    setRemoveError(undefined);
    api.planDelete({ name, installs: true, source: false, dests: [row.dest] })
      .then(async (plan) => {
        if (removeAsks(plan)) { setAsking(plan); return; }
        const a = await runNow(async () => plan);
        if (a.failed > 0) setRemoveError(a.results.find((r) => !r.ok)?.error ?? 'It failed.');
        onApplied(a);
      })
      .catch((e: unknown) => setRemoveError(errorText(e)))
      .finally(() => setRemoving(undefined));
  };
  return (
    <div className="space-y-5">
      {detail?.clash ? (
        <Tile className="space-y-2 border-line-strong text-xs" role="region" aria-label="Same name">
          <Eyebrow className="mb-0">Same name ×2{detail.clash.kept ? ' · kept' : ''}</Eyebrow>
          <p className="text-fog">Two different skills named {detail.name}. An agent that loads both sees two.</p>
          {detail.clash.kept ? <p className="text-fog">You chose to keep both.</p> : <Button tone="primary" onClick={() => setDialog('clash')}>Resolve…</Button>}
        </Tile>
      ) : null}
      {!detail ? null : detail.installs.length === 0 ? <p className="text-xs text-grave" data-testid="not-yours">Comes with a plugin or an agent. Read-only.</p> : (
      <Tile className="px-4 py-3" role="region" aria-label="Agents">
        <Eyebrow>Agents</Eyebrow>
        <ul className="divide-y divide-line">
          {detail.installs.map((row) => {
            const action = installAction(row, shipsOwn(row));
            return (
              <li key={row.dest} className="py-2 text-sm" data-testid="install-row" data-dest={row.dest} data-state={failed[row.label] ? 'failed' : row.state}>
                <div className="flex min-h-7 items-center gap-2">
                  <span className="w-28 shrink-0 font-medium text-bone">{row.label}</span>
                  <span className={cx('font-medium', row.state === 'drifted' || failed[row.label] ? 'text-blood-hot' : row.state === 'missing' ? 'text-grave' : 'text-fog')} data-testid="install-state">
                    {failed[row.label] ? 'failed' : shipsOwn(row) ? 'loads its own' : stateWord(row)}
                  </span>
                  <span className="ml-auto flex gap-1.5">
                    {row.state === 'drifted' ? <Button size="sm" tone="handle" onClick={() => setDialog('drift')}>Resolve</Button> : null}
                    {action === 'install' ? <Button size="sm" onClick={() => install(row)}>Install</Button> : null}
                    {action === 'remove' ? <Button size="sm" tone="ghost" disabled={removing !== undefined} onClick={() => remove(row)} data-testid="install-remove">{removing === row.dest ? 'Removing…' : 'Remove'}</Button> : null}
                  </span>
                </div>
                {row.state === 'via' ? null : <div className="selectable mt-0.5 font-mono text-[11px] break-all text-grave">{tilde(ownCopy(row)?.realPath ?? row.path, home)}</div>}
                {row.state !== 'via' && row.note ? <div className="mt-0.5 text-[11px] text-grave">{row.note}</div> : null}
                {installHint(row) ? <div className="mt-0.5 text-[11px] text-grave" data-testid="install-hint">{installHint(row)}</div> : null}
                {failed[row.label] ? <div className="mt-0.5 text-[11px] font-medium text-blood-hot">{failed[row.label]}</div> : null}
              </li>
            );
          })}
        </ul>
        {removeError ? <p role="alert" className="mt-2 text-xs font-medium text-blood-hot">{removeError}</p> : null}
        {latest && latest.failed > 0 && !latest.undoneBy ? (
          <Button size="sm" className="mt-2" onClick={() => { void api.retryFailed(latest.id).finally(onChanged); }}>Retry failed</Button>
        ) : null}
      </Tile>
      )}
      {skill ? (
        <div>
          {skill.copies.length > 1 ? <Eyebrow>{skill.copies.length} copies</Eyebrow> : null}
          <ul className="space-y-2">{skill.copies.map((c) => <CopyCard key={c.realPath} copy={c} home={home} single={skill.copies.length === 1} />)}</ul>
        </div>
      ) : null}
      {skill?.drift ? (
        <div className="space-y-2">
          <DriftDiff skill={skill} home={home} />
          {skill.copies.some((c) => c.installs.some((i) => i.kind === 'user')) ? <Button tone="primary" onClick={() => setDialog('drift')}>Resolve drift…</Button> : null}
        </div>
      ) : null}
      {detail && detail.installs.length > 0 ? <Button tone="quiet-danger" onClick={() => setDialog('delete')}>Delete…</Button> : null}
      {dialog === 'drift' && skill ? <DriftDialog skill={skill} home={home} onClose={() => setDialog(null)} onPlan={onPlan} /> : null}
      {dialog === 'clash' && detail?.clash ? <ClashDialog detail={detail} home={home} onClose={() => setDialog(null)} onPlan={onPlan} /> : null}
      {dialog === 'delete' && detail ? <DeleteDialog detail={detail} home={home} onClose={() => setDialog(null)} onApplied={onApplied} /> : null}
      {asking && detail ? <DeleteDialog detail={detail} home={home} preset={asking} onClose={() => setAsking(undefined)} onApplied={onApplied} /> : null}
    </div>
  );
}

/** One copy repeats the Agents rows above it, so it folds to when it changed; two or more each show their path. */
function CopyCard({ copy, home, single }: { copy: Copy; home: string; single: boolean }) {
  const path = <div className="selectable font-mono text-[11px] break-all text-bone">{tilde(copy.realPath, home)}</div>;
  const changed = `Changed ${day(copy.modifiedAt)}${copy.repo?.dirty ? ' · uncommitted changes' : ''}`;
  return (
    <li className={cx('text-xs', !single && 'rounded-xl border border-line p-3')} data-testid="copy">
      {single ? null : path}
      {single ? null : <div className="mt-1 text-grave">{copy.installs.map((i) => AGENT_LABEL[i.agent]).join(', ')} · {changed.toLowerCase()}</div>}
      <details className={cx('text-grave', !single && 'mt-1')}>
        <summary className="no-drag cursor-pointer text-[11px] hover:text-fog">{single ? changed : 'Details'}</summary>
        {single ? <div className="mt-1">{path}</div> : null}
        <div className="mt-1 text-[11px]">from {copy.lineage} · hash {copy.hash.slice(0, 12)}</div>
        <ul className="mt-1 space-y-0.5">
          {copy.installs.map((i) => (
            <li key={i.path} className="selectable text-[11px] break-all">
              <span className="text-fog">{AGENT_LABEL[i.agent]}</span> · {i.kind} · {i.via} · {tilde(i.path, home)}
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

/** The versions of a drifted skill: the first lineage that has more than one hash, one copy per hash. */
function versionsOf(skill: Skill): Copy[] {
  const byLineage = new Map<string, Copy[]>();
  for (const c of skill.copies) if (!byLineage.get(c.lineage)?.some((d) => d.hash === c.hash)) byLineage.set(c.lineage, [...(byLineage.get(c.lineage) ?? []), c]);
  return [...byLineage.values()].find((list) => list.length > 1) ?? [];
}

function DriftDiff({ skill, home }: { skill: Skill; home: string }) {
  const distinct = useMemo(() => versionsOf(skill), [skill]);
  const [a, setA] = useState(distinct[0]?.realPath ?? '');
  const [b, setB] = useState(distinct[1]?.realPath ?? '');
  const [lines, setLines] = useState<DiffLine[]>();
  useEffect(() => {
    if (!a || !b) return;
    void Promise.all([bridge().api.readSkillFile(`${a}/SKILL.md`), bridge().api.readSkillFile(`${b}/SKILL.md`)]).then(([x, y]) => setLines(diffLines(x, y)));
  }, [a, b]);
  const pick = (value: string, set: (v: string) => void, label: string) => (
    <Select aria-label={label} value={value} onChange={(e) => set(e.target.value)} className="w-full truncate text-xs">
      {distinct.map((c) => <option key={c.realPath} value={c.realPath}>{tilde(c.realPath, home)}</option>)}
    </Select>
  );
  const changed = lines?.filter((l) => l.kind !== 'same').length ?? 0;
  return (
    <div aria-label="Drift diff">
      <Eyebrow className="text-blood-hot">Drift: {distinct.length} versions of {distinct[0]?.lineage}</Eyebrow>
      <div className="space-y-1.5">{pick(a, setA, 'Old copy')}{pick(b, setB, 'New copy')}</div>
      <div className="mt-2 text-xs text-grave">SKILL.md, {changed} changed lines</div>
      <pre className="selectable mt-2 max-h-[420px] overflow-auto rounded-xl border border-line bg-void p-2 font-mono text-[11px] leading-5">
        {lines?.map((l, i) => (
          <div key={i} className={l.kind === 'add' ? 'bg-up/10 text-bone' : l.kind === 'del' ? 'bg-blood/10 text-blood-hot' : 'text-grave'}>
            {l.kind === 'add' ? '+ ' : l.kind === 'del' ? '- ' : '  '}{l.text}
          </div>
        ))}
      </pre>
    </div>
  );
}

function DriftDialog({ skill, home, onClose, onPlan }: { skill: Skill; home: string; onClose: () => void; onPlan: (r: PlanRequest) => void }) {
  const mine = versionsOf(skill).filter((c) => c.installs.some((i) => i.kind === 'user' || i.kind === 'synced'));
  const [winner, setWinner] = useState(mine[0]?.realPath ?? '');
  return (
    <Dialog label="Resolve drift" onClose={onClose}>
      <h2 className="text-lg font-semibold">Resolve drift in {skill.name}</h2>
      <p className="mt-1 text-sm text-fog">Pick the one to keep. The others go to the Trash and link to it.</p>
      <div className="mt-4 space-y-2" role="radiogroup" aria-label="Version to keep">
        {mine.map((c) => (
          <label key={c.realPath} className="flex cursor-pointer items-start gap-2 rounded-xl border border-line p-3 text-xs hover:border-bone">
            <input type="radio" className="mt-0.5 accent-bone" checked={winner === c.realPath} onChange={() => setWinner(c.realPath)} aria-label={`Keep ${tilde(c.realPath, home)}`} />
            <span>
              <span className="block font-semibold break-all text-bone">{tilde(c.realPath, home)}</span>
              <span className="text-grave">changed {when(c.modifiedAt)} · {c.installs.map((i) => AGENT_LABEL[i.agent]).join(', ')}</span>
            </span>
          </label>
        ))}
      </div>
      <div className="mt-5 flex justify-end gap-3">
        <Button tone="ghost" onClick={onClose}>Cancel</Button>
        <Button tone="primary" disabled={!winner} onClick={() => { onClose(); onPlan({ verb: 'Resolve', load: () => bridge().api.planResolveDrift({ name: skill.name, winner }) }); }}>Preview</Button>
      </div>
    </Dialog>
  );
}

function ClashDialog({ detail, home, onClose, onPlan }: { detail: SkillDetail; home: string; onClose: () => void; onPlan: (r: PlanRequest) => void }) {
  const copies = detail.clash?.copies ?? [];
  const renamable = copies.filter((c) => c.renamable);
  const [choice, setChoice] = useState<'rename' | 'keep'>(renamable.length > 0 ? 'rename' : 'keep');
  const [copy, setCopy] = useState(renamable[0]?.path ?? '');
  const [newName, setNewName] = useState('');
  const api = bridge().api;
  const preview = () => {
    onClose();
    onPlan(choice === 'keep'
      ? { verb: 'Keep both', load: () => api.planResolveClash({ name: detail.name, action: 'keep' }) }
      : { verb: 'Rename', load: () => api.planResolveClash({ name: detail.name, action: 'rename', copy, newName: newName.trim() }) });
  };
  return (
    <Dialog label="Same name" onClose={onClose}>
      <h2 className="text-lg font-semibold">Two skills named {detail.name}</h2>
      <p className="mt-1 text-sm text-fog">An agent that loads both may pick either.</p>
      <ul className="mt-3 space-y-1 text-xs">
        {copies.map((c) => (
          <li key={c.path} className="selectable text-fog"><span className="font-medium text-bone">{c.lineage}</span> · {tilde(c.path, home)}{c.why ? <span className="text-grave"> · {c.why}</span> : null}</li>
        ))}
      </ul>
      <div className="mt-4 space-y-3 text-sm" role="radiogroup" aria-label="How to resolve">
        <label className={cx('flex items-start gap-2', renamable.length === 0 && 'opacity-50')}>
          <input type="radio" className="mt-1 accent-bone" disabled={renamable.length === 0} checked={choice === 'rename'} onChange={() => setChoice('rename')} aria-label="Rename your copy" />
          <span>
            <span className="font-medium text-bone">Rename your copy.</span> <span className="text-fog">Its folder and frontmatter name change. Skills that call {detail.name} then reach the other.</span>
            {renamable.length > 1 ? (
              <Select aria-label="Copy to rename" value={copy} onChange={(e) => setCopy(e.target.value)} className="mt-2 block w-full text-xs">
                {renamable.map((c) => <option key={c.path} value={c.path}>{tilde(c.path, home)}</option>)}
              </Select>
            ) : null}
            {choice === 'rename' ? <Input aria-label="New name" placeholder={`${detail.name}-mine`} value={newName} onChange={(e) => setNewName(e.target.value)} className="mt-2 block w-64" /> : null}
            {renamable.length === 0 ? <span className="block text-xs text-grave">None of the copies is yours to rename.</span> : null}
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input type="radio" className="mt-1 accent-bone" checked={choice === 'keep'} onChange={() => setChoice('keep')} aria-label="Keep both" />
          <span><span className="font-medium text-bone">Keep both.</span> <span className="text-fog">Nothing on disk changes.</span></span>
        </label>
      </div>
      <div className="mt-5 flex justify-end gap-3">
        <Button tone="ghost" onClick={onClose}>Cancel</Button>
        <Button tone="primary" disabled={choice === 'rename' && (!copy || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(newName.trim()))} onClick={preview}>Preview</Button>
      </div>
    </Dialog>
  );
}

/**
 * Delete in one step: pick Delete (every agent, and every copy to the Trash) or Remove from agents (the files stay),
 * see the exact paths, confirm. The dialog closes into a toast with Undo.
 */
function DeleteDialog({ detail, home, preset, onClose, onApplied }: { detail: SkillDetail; home: string; preset?: Plan; onClose: () => void; onApplied: (a: ActionView) => void }) {
  const [what, setWhat] = useState<'delete' | 'remove'>(preset ? 'remove' : 'delete');
  const [plan, setPlan] = useState<Plan | undefined>(preset);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<ActionView>();
  const [busy, setBusy] = useState(false);
  const api = bridge().api;
  useEffect(() => {
    if (preset) return;
    let live = true;
    setPlan(undefined);
    setError(undefined);
    setResult(undefined);
    api.planDelete({ name: detail.name, installs: true, source: what === 'delete' }).then((p) => { if (live) setPlan(p); }, (e: unknown) => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [api, detail.name, what, preset]);
  const run = (go: () => Promise<ActionView>) => {
    setBusy(true);
    setError(undefined);
    go().then((a) => { onApplied(a); if (a.failed === 0) onClose(); else setResult(a); }, (e: unknown) => setError(errorText(e))).finally(() => setBusy(false));
  };
  const nothing = plan !== undefined && plan.ops.every((o) => o.kind === 'skip');
  return (
    <Dialog label="Delete" onClose={onClose}>
      <h2 className="text-lg font-semibold">{preset ? preset.title : what === 'delete' ? `Delete ${detail.name}` : `Remove ${detail.name} from your agents`}</h2>
      {preset ? null : (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Segmented label="What to delete" value={what} onChange={setWhat} options={[{ value: 'delete', label: 'Delete everywhere' }, { value: 'remove', label: 'Remove from agents' }]} />
        </div>
      )}
      {/* A row's Remove that asks first: its notes say what stays and what else goes. */}
      {preset ? null : (
        <p className="mt-2 text-xs text-fog" data-testid="delete-what">
          {what === 'delete' ? 'Every agent stops loading it, and its files go to the Trash.' : 'Links and copies in agents\' folders go. The skill\'s own folder stays.'}
        </p>
      )}
      {plan && plan.notes.length > 0 ? (
        <ul className="mt-2 space-y-1 text-xs text-fog" data-testid="delete-notes">{plan.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      ) : null}
      {plan ? <div className="mt-4 space-y-3"><PlanWarnings plan={plan} home={home} /><PlanOps ops={result?.ops ?? plan.ops} results={result?.results} home={home} /></div>
        : !error ? <p className="mt-4 text-xs text-grave">Reading what it would touch…</p> : null}
      {nothing ? <p className="mt-2 text-xs text-fog" data-testid="delete-nothing">Nothing to remove without deleting its files.</p> : null}
      {error ? <p role="alert" className="mt-3 text-xs font-medium text-blood-hot">{error}</p> : null}
      <div className="mt-5 flex justify-end gap-3">
        <Button tone="ghost" onClick={onClose}>{result ? 'Close' : 'Cancel'}</Button>
        {result ? <Button disabled={busy} onClick={() => run(() => api.retryFailed(result.id))}>Retry failed</Button>
          : <Button tone="danger" disabled={!plan || nothing || busy} onClick={() => plan && run(() => api.applyPlan(plan.id))} data-testid="delete-confirm">{busy ? 'Working…' : what === 'delete' ? 'Delete' : 'Remove'}</Button>}
      </div>
    </Dialog>
  );
}

// --- Content

function ContentTab({ detail, initialEdit, evidence, onEvals, onCheck, onPlan, onApplied, onUndo, onProposal, onChanged }: {
  detail: SkillDetail; home: string; initialEdit: boolean; evidence: SkillEvidence | undefined; onEvals: (open: EvalOpen) => void; onCheck: () => void; onPlan: (r: PlanRequest) => void;
  onApplied: (a: ActionView, undoHere?: boolean) => void; onUndo: (actionId: string) => void; onChanged: () => void;
  /** Where the proposal shown here is, each time that changes: the drawer widens for it. */
  onProposal: (status: EditProposalView['status']) => void;
}) {
  const [editing, setEditing] = useState(initialEdit && !detail.readOnly);
  const [text, setText] = useState(detail.draft ?? detail.content);
  const [preview, setPreview] = useState(false);
  const [opened, setOpened] = useState<{ app: string; at: number }>();
  const [changes, setChanges] = useState<{ files: FileChange[]; workflows: string[] }>();
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<string>();
  const [proposing, setProposing] = useState(false);
  const [proposal, setProposal] = useState<EditProposalView | null>(null);
  const api = bridge().api;
  const checks = skillChecks(text, detail.name);
  const canPropose = !detail.readOnly && !detail.imported && !detail.builtIn;
  // An open proposal for this skill (drafting, ready, failed) shows again when the drawer opens.
  useEffect(() => {
    if (!canPropose) return;
    let stopped = false;
    api.skillProposals(detail.name).then((list) => { if (!stopped) setProposal(list[0] ?? null); }, () => {});
    return () => { stopped = true; };
  }, [api, detail.name, canPropose]);
  const openRun = useCallback((id: string) => onEvals({ kind: 'run', id }), [onEvals]);
  // Where the proposal shown here is: once applied, its row holds the re-run, so the stale line below doesn't repeat it.
  const [proposalStatus, setProposalStatus] = useState<EditProposalView['status']>();
  const onProposalStatus = useCallback((s: EditProposalView['status']) => { setProposalStatus(s); onProposal(s); }, [onProposal]);
  const rerunSuite = (s: { suiteId: string; version: number }) => {
    api.startRun({ suiteId: s.suiteId, version: s.version, scope: 'all' }).then((r) => onEvals({ kind: 'run', id: r.manifest.id }), (e: unknown) => setError(errorText(e)));
  };
  // After an edit: the evals that cover it run again, or, with none, the check answers "did it help?".
  const suiteRerun = (evidence?.suites ?? []).map((s) => ({ title: s.title, start: () => rerunSuite(s) }));
  const rerun = suiteRerun.length ? suiteRerun : [{ title: 'the check', start: onCheck }];
  const appliedHere = proposal !== null && !editing && proposalStatus === 'applied';
  const valid = checks.every((c) => c.ok);
  const dirty = text !== (detail.draft ?? detail.content);

  // After Open in: Skiller looks for changed files when the window gets focus again, and every few seconds while it
  // has focus, for a few minutes. Nothing shows until a file has changed.
  const seen = useRef<string>(undefined);
  const changedRef = useRef(onChanged);
  changedRef.current = onChanged;
  const lookForChanges = useCallback(() => {
    api.editorChanges(detail.name).then((c) => {
      if (!changesMoved(seen.current, c)) return;
      seen.current = c.revision;
      setChanges(c.files.length > 0 ? c : undefined);
      changedRef.current();
    }, () => {});
  }, [api, detail.name]);
  useEffect(() => {
    if (!opened) return;
    window.addEventListener('focus', lookForChanges);
    const timer = window.setInterval(() => {
      if (!stillLooking(opened.at, Date.now())) window.clearInterval(timer);
      else if (document.hasFocus()) lookForChanges();
    }, LOOK_EVERY_MS);
    return () => { window.removeEventListener('focus', lookForChanges); window.clearInterval(timer); };
  }, [opened, lookForChanges]);

  const openEditor = (app: EditorApp) => {
    setError(undefined);
    api.openInEditor(detail.name, app.id).then((r) => { seen.current = undefined; setOpened({ app: r.app.name, at: Date.now() }); setChanges(undefined); }, (e: unknown) => setError(errorText(e)));
  };
  const save = () => {
    setError(undefined);
    if (detail.imported) {
      api.saveDraft({ name: detail.name, content: text }).then(() => { setSaved('Draft saved. Apply locally to use it.'); setEditing(false); onChanged(); }, (e: unknown) => setError(errorText(e)));
      return;
    }
    onPlan({ verb: 'Save', load: () => api.planSave({ name: detail.name, content: text }) });
    setEditing(false);
  };

  return (
    <div className="space-y-4">
      {detail.readOnly ? <p className="border-l-4 border-handle pl-2 text-xs text-bone" data-testid="read-only">Read-only: {detail.readOnly}</p> : null}
      {detail.imported ? <p className="text-xs text-fog">Imported from {detail.sourceLabel}: edits save as a draft, then Apply locally.</p> : null}
      <div className="flex flex-wrap gap-2">
        {!editing && !detail.readOnly ? <Button size="sm" onClick={() => { setText(detail.draft ?? detail.content); setEditing(true); }}>Edit SKILL.md</Button> : null}
        {detail.source && !detail.readOnly ? <OpenInMenu onOpen={openEditor} /> : null}
        {detail.draft !== null ? <Button size="sm" tone="primary" onClick={() => onPlan({ verb: 'Apply locally', load: () => api.planApplyDraft(detail.name) })}>Apply locally</Button> : null}
        {canPropose && !editing ? <Button size="sm" onClick={() => setProposing(true)} title="You approve the diff first.">Ask the agent to improve…</Button> : null}
      </div>
      {proposing ? <ProposeDialog skills={[detail.name]} onClose={() => setProposing(false)} onStarted={setProposal} /> : null}
      {proposal && !editing ? <ProposalPanel key={proposal.id} initial={proposal} revision={detail.content} onStatus={onProposalStatus} onRun={openRun} rerun={rerun} {...(suiteRerun.length ? {} : { rerunLabel: 'Check it' })} onApplied={(a) => onApplied(a, true)} onUndo={onUndo} onGone={() => setProposal(null)} /> : null}
      {saved && detail.draft !== null ? <p className="text-xs font-medium text-bone" data-testid="draft-saved">{saved}</p> : null}
      {!appliedHere && evidence?.suites.some((s) => s.state === 'stale') ? (
        <div className="flex items-center gap-2 border-l-4 border-blood pl-2 text-xs text-bone" data-testid="evidence-stale">
          <span>Deep check stale: {evidence.suites.filter((s) => s.state === 'stale').map((s) => s.title).join(', ')} tested an older revision.</span>
          {evidence.suites.filter((s) => s.state === 'stale').map((s) => (
            <Button key={s.suiteId} size="sm" tone="primary" onClick={() => rerunSuite(s)}>Re-run {s.title}</Button>
          ))}
        </div>
      ) : null}
      {detail.draft !== null && !editing ? <p className="text-xs text-fog" data-testid="draft-pending">A draft is waiting.</p> : null}
      {error ? <p role="alert" className="text-xs font-medium text-blood-hot">{error}</p> : null}
      {opened && !changes ? <p className="text-xs text-grave" data-testid="opened-in">Opened in {opened.app}.</p> : null}
      {changes ? (
        <Tile className="space-y-1 text-xs" role="region" aria-label="Editor changes" data-testid="editor-changes">
          <p className="font-medium text-bone">{changes.files.length === 1 ? '1 file changed' : `${changes.files.length} files changed`}</p>
          <ul>{changes.files.map((f) => <li key={f.path} className="text-fog">{f.path} <span className="text-grave">({f.change})</span></li>)}</ul>
          {changes.workflows.length > 0 ? <p className="text-fog">Called by {changes.workflows.join(', ')}</p> : null}
        </Tile>
      ) : null}
      {editing ? (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Eyebrow className="mb-0">SKILL.md</Eyebrow>
            <button type="button" onClick={() => setPreview(!preview)} className="no-drag ml-auto text-xs font-medium text-fog hover:text-bone" aria-pressed={preview}>{preview ? 'Edit' : 'Preview'}</button>
          </div>
          {preview ? <SkillPreview text={text} /> : (
            <textarea aria-label="SKILL.md editor" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false}
              className="selectable h-80 w-full rounded-xl border border-line bg-void p-3 font-mono text-[11px] leading-5 text-bone focus:border-fog focus:outline-none" />
          )}
          {evidence?.suites.some((s) => s.state === 'pass' || s.state === 'fail') ? (
            <p className="text-xs text-fog" data-testid="save-makes-stale">Tested by {evidence.suites.filter((s) => s.state === 'pass' || s.state === 'fail').map((s) => s.title).join(', ')}: saving makes that deep check stale until it runs again.</p>
          ) : null}
          <ul aria-label="Frontmatter checks" className="space-y-0.5 text-xs">
            {checks.map((c) => <li key={c.label} className={c.ok ? 'text-fog' : 'font-medium text-blood-hot'} data-testid="fm-check" data-ok={c.ok}>{c.ok ? '✓' : '✕'} {c.label}</li>)}
          </ul>
          <div className="flex items-center justify-end gap-2">
            {detail.imported ? null : <SkillsTouch writes className="mr-auto" />}
            <Button size="sm" tone="ghost" onClick={() => { setEditing(false); setText(detail.draft ?? detail.content); }}>Cancel</Button>
            <Button size="sm" tone="primary" disabled={!valid || !dirty} onClick={save}>{detail.imported ? 'Save draft' : 'Save…'}</Button>
          </div>
        </div>
      ) : (
        <div>
          <SkillMarkdown text={detail.content} className="max-h-96" header={<Eyebrow className="mb-0">SKILL.md{detail.draft !== null ? ' (applied copy; the draft differs)' : ''}</Eyebrow>} />
        </div>
      )}
      <div>
        <Eyebrow>{detail.files.length === 1 ? '1 file' : `${detail.files.length} files`}</Eyebrow>
        <ul className="selectable text-xs text-fog" aria-label="Files">{detail.files.map((f) => <li key={f}>{f}</li>)}</ul>
      </div>
      {detail.workflows.length > 0 ? <p className="text-xs text-fog" data-testid="called-by">Called by {detail.workflows.join(', ')}</p> : null}
    </div>
  );
}

function SkillPreview({ text }: { text: string }) {
  return (
    <MarkdownDocument text={text} label="SKILL.md preview" className="max-h-80" />
  );
}

// --- History

function HistoryTab({ detail }: { detail: SkillDetail }) {
  if (detail.history.length === 0) return <p className="text-sm text-fog" data-testid="history-empty">No changes yet.</p>;
  return (
    <ul className="space-y-2" aria-label="History">
      {detail.history.map((h) => {
        const done = h.results.filter((r) => r.ok && !r.skipped).length;
        return (
          <li key={h.id} className="rounded-xl border border-line p-3 text-xs" data-testid="history-entry">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-bone">{h.title}</span>
              <span className="text-grave">{when(h.at)}</span>
            </div>
            <div className="mt-0.5 text-fog">
              {done} step{done === 1 ? '' : 's'} done{h.failed > 0 ? <span className="font-medium text-blood-hot"> · {h.failed} failed</span> : null}{h.undoneBy ? ' · undone' : ''}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** The deep check's heading, with what its results say: "Deep check · pass", "Deep check · Multiple suites (2)". */
function deepHeading(evidence: SkillEvidence | undefined): string {
  if (!evidence || evidence.suites.length === 0) return 'Deep check';
  return `Deep check · ${evidence.suites.length > 1 ? `Multiple suites (${evidence.suites.length})` : evidence.state}`;
}
