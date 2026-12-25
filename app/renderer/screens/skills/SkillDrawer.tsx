import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Copy, ScanResult, Skill } from '../../../../src/core/types.ts';
import type { ActionView, EditorApp, EditProposalView, FileChange, InstallRow, Plan, SkillDetail, SkillEvidence, TeamView } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Button, Dialog, DrawerClose, MarkdownDocument, PlanOps, PlanWarnings, Popover, Segmented, Skeleton, SkillMarkdown, SkillsTouch, StateMark, useDrawerFocus, useExitGhost, Eyebrow, Input, Select, Tabs, Tile, cx, diffLines, errorText, runNow, tilde, day, when, type DiffLine, type PlanRequest } from '../../ui/index.ts';
import type { EvalOpen } from '../../shell/nav.logic.ts';
import { CheckTab } from './CheckTab.tsx';
import { WorkTest } from '../../ui/WorkTest.tsx';
import { changesMoved, LOOK_EVERY_MS, OpenInMenu, stillLooking } from '../../ui/index.ts';
import { ShareDialog } from './ShareDialog.tsx';
import { AGENT_LABEL, failedTargets, drawerLayout, type DrawerLayout, installAction, installHint, removeAsks, skillCalls, skillChecks, stateMeaning, stateWord } from './skills.logic.ts';
import { shareOff } from './team.logic.ts';

type Tab = 'content' | 'check' | 'installs';
/** The drawer's header shows these: the rendered SKILL.md doesn't say them again (Raw keeps the file whole). */
const DRAWER_SHOWS = ['name', 'description'] as const;
const TABS: { id: Tab; label: string }[] = [{ id: 'content', label: 'Skill' }, { id: 'check', label: 'Test' }, { id: 'installs', label: 'Agents' }];

type Props = {
  /** It opened on another skill while already open: crossfade instead of gliding in again. */
  swap?: boolean;
  /** How the drawer sits beside the list (skills.logic.ts DRAWER_LAYOUT). */
  layout: DrawerLayout;
  name: string; skill: Skill | undefined; scan: ScanResult; initialTab?: Tab; initialEdit?: boolean; /** Editing starts at the line that opens with this. */ editAt?: string | undefined;
  suiteId?: string | undefined; fixRun?: string | undefined;
  /** It loads only when you name it: whether the agent picks it is no question. */
  asked?: boolean;
  onClose: () => void; onPlan: (request: PlanRequest) => void; onChanged: () => void; onEvals: (open: EvalOpen) => void;
  /** Settings › Agent, when no agent can run a check. */
  onAgentSettings: () => void;
  /** After the agent's edit is applied (the toast, a rescan), and its Undo. */
  onApplied: (a: ActionView, undoHere?: boolean) => void; onUndo: (actionId: string) => void;
  evidence?: SkillEvidence | undefined;
  team?: TeamView | undefined; onTeam?: () => void;
  /** Opens another skill's drawer (a Calls or Called by chip). */
  onOpenSkill?: ((name: string) => void) | undefined;
};

export function SkillDrawer({ swap = false, layout, name, skill, scan, initialTab, initialEdit, editAt, suiteId, fixRun, asked = false, onClose, onPlan, onChanged, onEvals, onAgentSettings, onApplied, onUndo, evidence, team, onTeam, onOpenSkill }: Props) {
  const drawer = useDrawerFocus();
  // How this drawer arrived, decided once: a later render of the list (where `swap` goes false) must not replay the glide.
  const [swapped] = useState(swap);
  useExitGhost(drawer, ':scope > aside:not(.exit-out)');
  const [sharing, setSharing] = useState(false);
  const [shared, setShared] = useState<string>();
  const paired = team !== undefined && team.status.state !== 'unpaired';
  const onTeamSkill = team?.skills.some((s) => s.name === name) ?? false;
  const off = shareOff(name, team);
  const builtIn = skill?.builtIn;
  const [tab, setTab] = useState<Tab>(fixRun || suiteId ? 'check' : initialTab ?? 'content');
  const [testOpened, setTestOpened] = useState(tab === 'check');
  const chooseTab = (next: Tab) => {
    if (next === 'check') setTestOpened(true);
    setTab(next);
  };
  const [dialog, setDialog] = useState<'drift' | 'clash' | 'delete' | null>(null);
  const [detail, setDetail] = useState<SkillDetail>();
  const [error, setError] = useState<string>();
  // An open proposal (Fix it from the quick test): the work test's own Fix it waits until it closes.
  const [proposalOpen, setProposalOpen] = useState(false);
  // Fix it, asked from Tests (`fixRun`) or from the work test's result here: CheckTab opens the one fix dialog.
  const [fixAsk, setFixAsk] = useState<{ runId: string } | undefined>(fixRun ? { runId: fixRun } : undefined);
  // An agent at work in the Test tab (a check, a draft, a run): the tab carries a spirit dot while you look elsewhere.
  const [checkLive, setCheckLive] = useState(false);
  const [workLive, setWorkLive] = useState(false);
  const testLive = checkLive || workLive;
  const onProposal = useCallback((status: EditProposalView['status']) => setProposalOpen(status !== 'discarded'), []);
  // The work test has tasks (or is drafting them): it is the job in front of you, and the quick test folds to one line.
  const [workFocus, setWorkFocus] = useState(false);
  // Only the first read of a skill picks its tab.
  const opened = useRef<string>(undefined);
  const reload = useCallback(() => {
    bridge().api.skillDetail(name).then((d) => {
      setDetail(d);
      setError(undefined);
      const first = opened.current !== name;
      opened.current = name;
      // Open Agents for unreadable built-ins and installation issues.
      const toFix = d.installs.some((r) => r.state === 'drifted') || (d.clash !== null && !d.clash.kept);
      if ((d.builtIn && d.content === '') || (first && toFix)) setTab((t) => (t === 'content' && !initialTab ? 'installs' : t));
    }, (e: unknown) => setError(errorText(e)));
  }, [name, initialTab]);
  useEffect(reload, [reload, scan]);
  const home = scan.home;
  const canResolveDrift = skill?.drift && skill.copies.some((c) => c.installs.some((i) => i.kind === 'user'));
  const editable = !!detail && !builtIn && !detail.readOnly && !detail.imported;
  const unreadable = detail?.builtIn && detail.content === '' ? detail.readOnly : null;
  // The header ends where the body's content does: past it by the width of the body's scrollbar gutter.
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  const [gutter, setGutter] = useState(0);
  useEffect(() => {
    if (!body) return;
    const measure = () => setGutter(body.offsetWidth - body.clientWidth);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(body);
    return () => seen.disconnect();
  }, [body]);

  return (
    // It glides in on a spring when it opens and slips out when it closes; another skill picked while it is open only
    // crossfades its content (data-swap), the panel itself stays.
    <aside ref={drawer} tabIndex={-1} className={cx(drawerLayout(layout).aside, 'slide-in outline-none bg-panel')} data-swap={swapped || undefined} data-layout={layout} aria-label="Skill detail">
      {/* The header stays put above the body, which scrolls on its own: name and source, description, actions, tabs. */}
      <header className="z-20 shrink-0 bg-panel px-6" style={gutter ? { paddingRight: `calc(1.5rem + ${gutter}px)` } : undefined} data-testid="drawer-header">
        <div className="drag h-10" />
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            {/* Where it lives, only when that tells you something: plain "Private" with no team is every skill. */}
            {builtIn || onTeamSkill || detail?.imported || detail?.managed || paired ? (
              <div className="mb-0.5 text-xs text-grave" data-testid="drawer-scope">{builtIn ? <StateMark state="tool">{`came with ${AGENT_LABEL[builtIn]} · read-only`}</StateMark> : onTeamSkill ? 'Team' : detail?.imported ? 'Private · from GitHub' : detail?.managed ? 'Private · installed by Skiller' : 'Private'}</div>
            ) : null}
            {/* The name with its source chip beside it; the description under them reads whole (two lines at most). */}
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="min-w-0 truncate text-[15px] leading-[22px] font-semibold tracking-tight text-bone">{skill?.name ?? name}</h2>
              {builtIn ? null : <SourceChip skill={skill} detail={detail} home={home} />}
            </div>
            <p className="selectable mt-1 line-clamp-2 text-[13px] leading-5 text-fog" title={skill?.description ?? detail?.description} data-testid="drawer-description">{skill?.description ?? detail?.description}</p>
          </div>
          <div className="-mr-1 flex shrink-0 items-center gap-1">
            {detail && detail.installs.length > 0 ? (
              <Popover summary={<><span aria-hidden>⋯</span><span className="sr-only">Skill actions</span></>} label="Skill actions" summaryClassName="size-7 justify-center rounded-lg text-fog hover:bg-ink hover:text-bone">
                <Button className="whitespace-nowrap" size="sm" tone="quiet-danger" onClick={(e) => {
                  e.currentTarget.closest('details')?.removeAttribute('open');
                  setDialog('delete');
                }}>Delete…</Button>
              </Popover>
            ) : null}
            <DrawerClose onClose={onClose} full={layout === 'page'} />
          </div>
        </div>
        <Tabs label="Skill tabs" className="mt-4" value={tab} tabs={(builtIn ? TABS.filter((t) => t.id !== 'check') : TABS).map((t) => (t.id === 'check' && testLive ? { ...t, live: true } : t))} onChange={chooseTab} />
      </header>
      <div ref={setBody} className={cx(drawerLayout(layout).body, 'scroll-pb-24')} data-testid="drawer-body">
      {/* A short fade under the tab rule: a row scrolled half under it fades out instead of reading as cut. (Not a mask
          on the body: that would trap the dialogs inside it.) */}
      <div aria-hidden className="pointer-events-none sticky top-0 z-10 -mb-3 h-3 bg-linear-to-b from-panel to-transparent" />
      <div className="space-y-5 px-6 pt-5 pb-10">
        {builtIn ? (
          <Tile className="space-y-1 text-xs" role="region" aria-label="Built-in skill">
            <p className="text-fog">{AGENT_LABEL[builtIn]} ships this skill{skill?.copies.some((c) => c.installs.some((i) => i.kind === 'synced')) ? ' (synced from claude.ai)' : ''}. Read-only.</p>
          </Tile>
        ) : null}
        {skill?.staleLock ? <div className="border-l-4 border-handle pl-2 text-xs text-bone">The installer lock says {skill.staleLock.lockedSource}, but {skill.staleLock.reason}.</div> : null}
        {paired && !onTeamSkill && !builtIn ? (
          <div className="flex items-center gap-3" data-testid="share-row">
            <Button size="sm" tone="handle" disabled={off !== null} title={off ?? undefined} onClick={() => setSharing(true)}>Share with {team.status.state === 'unpaired' ? 'the team' : team.status.team}</Button>
            {off ? <span className="text-xs text-fog" data-testid="share-off">{off}</span> : null}
          </div>
        ) : null}
        {shared ? <p role="status" className="text-sm font-medium text-bone">{shared}</p> : null}
        {canResolveDrift ? <Button size="sm" tone="handle" onClick={() => setDialog('drift')}>Resolve drift…</Button> : null}
        {detail?.clash && !detail.clash.kept ? <Button size="sm" tone="handle" onClick={() => setDialog('clash')}>Resolve same name…</Button> : null}
        {error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : null}
        <div role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label}>
          {tab === 'content' && !detail && !error ? <div role="status" aria-label="Reading SKILL.md" data-testid="content-loading" className="space-y-4"><Skeleton className="w-28" /><Skeleton lines={6} /></div> : null}
          {tab === 'content' && unreadable ? <p className="text-xs text-fog" data-testid="content-unreadable">{unreadable}</p> : null}
          {tab === 'content' && detail && !unreadable ? <ContentTab detail={detail} initialEdit={initialEdit ?? false} editAt={editAt} evidence={evidence} onOpenSkill={onOpenSkill} onTest={() => chooseTab('check')} onPlan={onPlan} onChanged={onChanged} /> : null}
          {testOpened && !builtIn ? (
            <div className="space-y-6" hidden={tab !== 'check'}>
              <CheckTab name={name} asked={asked} editable={editable} quiet={workFocus} fixRun={fixAsk} onLive={setCheckLive} onRun={(id) => onEvals({ kind: 'run', id })} revision={skill?.copies[0]?.hash ?? ''} onApplied={onApplied} onUndo={onUndo} onProposal={onProposal} onAgentSettings={onAgentSettings} />
              <WorkTest name={name} lead={asked} onLive={setWorkLive} onFocus={setWorkFocus} {...(suiteId ? { suiteId } : {})} onRun={(id) => onEvals({ kind: 'run', id })} onFix={editable && !proposalOpen ? (runId) => setFixAsk({ runId }) : undefined} calm={proposalOpen} revision={skill?.copies[0]?.hash ?? ''} />
            </div>
          ) : null}
          {tab === 'installs' ? <InstallsTab detail={detail} skill={skill} home={home} onPlan={onPlan} onApplied={(a) => onApplied(a)} onResolve={setDialog} onChanged={onChanged} /> : null}
        </div>
      </div>
      </div>
      {dialog === 'drift' && skill ? <DriftDialog skill={skill} home={home} onClose={() => setDialog(null)} onPlan={onPlan} /> : null}
      {dialog === 'clash' && detail?.clash ? <ClashDialog detail={detail} home={home} onClose={() => setDialog(null)} onPlan={onPlan} /> : null}
      {dialog === 'delete' && detail ? <DeleteDialog detail={detail} home={home} onClose={() => setDialog(null)} onApplied={(a) => onApplied(a)} /> : null}
      {sharing ? <ShareDialog name={name} role={team?.me?.role} onClose={() => setSharing(false)} onShared={(text) => { setSharing(false); setShared(text); onTeam?.(); }} /> : null}
    </aside>
  );
}

/**
 * Where the skill comes from, as a quiet chip beside the name ("example/stack"), its path, commit and copy on
 * hover. No source known: no chip at all (Skills' "without a source" filter lists those).
 */
function SourceChip({ skill, detail, home }: { skill: Skill | undefined; detail: SkillDetail | undefined; home: string }) {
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
  if (!known?.label) return null;
  return (
    <div className="min-w-0 shrink-0 text-xs" data-testid="drawer-source">
      <p className="selectable max-w-40 truncate rounded-full border border-line px-2 py-px leading-[18px] font-medium text-fog" title={known.more.filter(Boolean).join(' · ') || undefined}>{known.label}</p>
    </div>
  );
}

/** A source URL as people say it: "example/stack", not "https://github.com/example/stack". */
const repoOf = (url: string): string => url.replace(/^https:\/\/(github\.com\/)?/, '');

// --- Installs

/** The copies show at once, from the scan; the agents and clash need the detail. */
function InstallsTab({ detail, skill, home, onPlan, onApplied, onResolve, onChanged }: { detail: SkillDetail | undefined; skill: Skill | undefined; home: string; onPlan: (r: PlanRequest) => void; onApplied: (a: ActionView) => void; onResolve: (kind: 'drift' | 'clash') => void; onChanged: () => void }) {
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
  const removable = detail?.installs.filter((row) => installAction(row, shipsOwn(row)) === 'remove') ?? [];
  const single = skill?.copies.length === 1 ? skill.copies[0] : undefined;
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
          <Eyebrow className="mb-0">Duplicate name{detail.clash.kept ? ' · kept' : ''}</Eyebrow>
          <p className="text-fog">Two different skills named {detail.name}. An agent that loads both sees two.</p>
          {detail.clash.kept ? <p className="text-fog">You chose to keep both.</p> : <Button tone="primary" onClick={() => onResolve('clash')}>Resolve…</Button>}
        </Tile>
      ) : null}
      {!detail ? null : detail.installs.length === 0 ? <p className="text-xs text-grave" data-testid="not-yours">Comes with a plugin or an agent. Read-only.</p> : (
      <Tile className="px-4 py-2" role="region" aria-label="Agents">
        {/* One line per agent: its name and one plain status (the path and why on hover). Add and Resolve stay on the
            row; Remove from one agent is rarer and sits in the fold below. ~/.agents is the shared folder others read. */}
        <ul className="divide-y divide-line">
          {detail.installs.map((row) => {
            const action = installAction(row, shipsOwn(row));
            const hint = installHint(row);
            const where = row.state === 'via' ? null : tilde(ownCopy(row)?.realPath ?? row.path, home);
            return (
              <li key={row.dest} className="py-2 text-sm" data-testid="install-row" data-dest={row.dest} data-state={failed[row.label] ? 'failed' : row.state}>
                <div className="flex min-h-7 items-center gap-2" title={[row.dest === 'shared' ? '~/.agents: the shared folder other agents read' : null, where, row.state === 'via' ? hint : null].filter(Boolean).join(' · ') || undefined}>
                  <span className="w-28 shrink-0 font-medium text-bone">{row.dest === 'shared' ? 'Shared folder' : row.label}</span>
                  <span className={cx('font-medium', row.state === 'drifted' || failed[row.label] ? 'text-blood-hot' : row.state === 'missing' ? 'text-grave' : 'text-fog')} data-testid="install-state" title={failed[row.label] ? undefined : stateMeaning(row)}>
                    {failed[row.label] ? 'failed' : shipsOwn(row) ? 'loads its own' : stateWord(row)}
                  </span>
                  <span className="ml-auto flex gap-1.5">
                    {row.state === 'drifted' ? <Button size="sm" tone="handle" onClick={() => onResolve('drift')}>Resolve</Button> : null}
                    {action === 'install' ? <Button size="sm" onClick={() => install(row)} title={`Install it for ${row.label}`}>Add</Button> : null}
                  </span>
                </div>
                {hint && row.state !== 'via' ? <div className="mt-0.5 text-[11px] text-grave" data-testid="install-hint">{hint}</div> : null}
                {failed[row.label] ? <div className="mt-0.5 text-[11px] font-medium text-blood-hot">{failed[row.label]}</div> : null}
              </li>
            );
          })}
        </ul>
        {removeError ? <p role="alert" className="mt-2 text-xs font-medium text-blood-hot">{removeError}</p> : null}
        {latest && latest.failed > 0 && !latest.undoneBy ? (
          <Button size="sm" className="my-2" onClick={() => { void api.retryFailed(latest.id).finally(onChanged); }}>Retry failed</Button>
        ) : null}
      </Tile>
      )}
      {skill && skill.copies.length > 1 ? (
        <div>
          <Eyebrow>{skill.copies.length} copies</Eyebrow>
          <ul className="space-y-2">{skill.copies.map((c) => <CopyCard key={c.realPath} copy={c} home={home} />)}</ul>
        </div>
      ) : null}
      {skill?.drift ? <DriftDiff skill={skill} home={home} /> : null}
      {/* The one fold: each install's path with its Remove, where the copy came from, and what Skiller did to it. */}
      {detail && (detail.installs.length > 0 || detail.history.length > 0) ? (
        <details className="text-xs text-grave" data-testid="agents-details">
          <summary className="disclose no-drag flex min-h-7 cursor-pointer items-center text-xs font-medium text-fog hover:text-bone">{detailsLabel(removable.length, detail.builtIn ? 0 : detail.history.length)}</summary>
          <div className="mt-2 space-y-4">
            {removable.length > 0 || single ? (
              <ul className="divide-y divide-line rounded-xl border border-line" aria-label="Installs">
                {removable.map((row) => (
                  <li key={row.dest} className="flex min-h-9 items-center gap-2 px-3 py-1.5">
                    <span className="min-w-0 flex-1">
                      <span className="text-fog">{row.label}</span>
                      <span className="selectable block font-mono text-[11px] break-all text-grave">{tilde(row.path, home)}</span>
                    </span>
                    <Button size="sm" tone="ghost" disabled={removing !== undefined} onClick={() => remove(row)} data-testid="install-remove" data-dest={row.dest} aria-label={`Remove from ${row.label}`}>{removing === row.dest ? 'Removing…' : 'Remove'}</Button>
                  </li>
                ))}
              </ul>
            ) : null}
            {single ? <CopyLine copy={single} home={home} /> : null}
            {detail.builtIn ? null : <div><Eyebrow>History</Eyebrow><HistoryTab detail={detail} /></div>}
          </div>
        </details>
      ) : null}
      {asking && detail ? <DeleteDialog detail={detail} home={home} preset={asking} onClose={() => setAsking(undefined)} onApplied={onApplied} /> : null}
    </div>
  );
}

/** The fold says what it is for: "Remove per agent · History", "History · 1 change", "Paths". */
const detailsLabel = (removable: number, changes: number): string =>
  removable ? `Remove per agent${changes ? ' · History' : ''}` : changes ? `History · ${changes} ${changes === 1 ? 'change' : 'changes'}` : 'Paths';

/** One copy, in Details: when it changed, where it lives, where it came from, and each agent's install of it. */
function CopyLine({ copy, home }: { copy: Copy; home: string }) {
  return (
    <div className="space-y-1" data-testid="copy">
      <p>Changed {day(copy.modifiedAt)}{copy.repo?.dirty ? ' · uncommitted changes' : ''} · from {copy.lineage} · hash {copy.hash.slice(0, 12)}</p>
      <p className="selectable font-mono text-[11px] break-all text-fog">{tilde(copy.realPath, home)}</p>
      <ul className="space-y-0.5">
        {copy.installs.map((i) => (
          <li key={i.path} className="selectable text-[11px] break-all">
            <span className="text-fog">{AGENT_LABEL[i.agent]}</span> · {i.kind} · {i.via} · {tilde(i.path, home)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Two or more copies: each shows its path, the agents that load it and when it changed; the rest in its Details. */
function CopyCard({ copy, home }: { copy: Copy; home: string }) {
  return (
    <li className="rounded-xl border border-line p-3 text-xs" data-testid="copy">
      <div className="selectable font-mono text-[11px] break-all text-bone">{tilde(copy.realPath, home)}</div>
      <div className="mt-1 text-grave">{copy.installs.map((i) => AGENT_LABEL[i.agent]).join(', ')} · changed {day(copy.modifiedAt).toLowerCase()}{copy.repo?.dirty ? ' · uncommitted changes' : ''}</div>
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

function ContentTab({ detail, initialEdit, editAt, evidence, onTest, onPlan, onChanged, onOpenSkill }: {
  detail: SkillDetail; initialEdit: boolean; editAt: string | undefined; evidence: SkillEvidence | undefined; onTest: () => void; onOpenSkill: ((name: string) => void) | undefined;
  onPlan: (r: PlanRequest) => void; onChanged: () => void;
}) {
  const [editing, setEditing] = useState(initialEdit && !detail.readOnly);
  const [text, setText] = useState(detail.draft ?? detail.content);
  const [preview, setPreview] = useState(false);
  const [opened, setOpened] = useState<{ app: string; at: number }>();
  const [changes, setChanges] = useState<{ files: FileChange[]; workflows: string[] }>();
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<string>();
  const api = bridge().api;
  const checks = useMemo(() => (editing ? skillChecks(text, detail.name) : []), [editing, text, detail.name]);
  const calls = useMemo(() => skillCalls(detail.calls, detail.missingCalls), [detail.calls, detail.missingCalls]);
  const editor = useRef<HTMLTextAreaElement>(null);
  // Opened at a line (what keeps an agent from loading it): the line is selected and in view.
  useEffect(() => {
    const el = editor.current;
    const lines = el?.value.split('\n') ?? [];
    const n = editAt ? lines.findIndex((l) => l.startsWith(editAt)) : -1;
    if (!el || n < 0) return;
    const from = lines.slice(0, n).join('\n').length + (n ? 1 : 0);
    el.focus();
    el.setSelectionRange(from, from + (lines[n]?.length ?? 0));
  }, [editAt]);
  const stale = evidence?.suites.filter((s) => s.state === 'stale') ?? [];
  const valid = editing && checks.every((c) => c.ok);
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
    // The editor stays open under the preview: Cancel, or a save that fails, leaves the text as typed.
    onPlan({ verb: 'Save', load: () => api.planSave({ name: detail.name, content: text }), onDone: () => setEditing(false) });
  };

  return (
    <div className="space-y-4">
      {detail.readOnly ? <p className="border-l-4 border-handle pl-2 text-xs text-bone" data-testid="read-only">Read-only: {detail.readOnly}</p> : null}
      {detail.imported ? <p className="text-xs text-fog">Imported from {detail.sourceLabel}: edits save as a draft, then Apply locally.</p> : null}
      <div className="flex flex-wrap gap-2">
        {!editing && !detail.readOnly ? <Button size="sm" onClick={() => { setText(detail.draft ?? detail.content); setEditing(true); }}>Edit SKILL.md</Button> : null}
        {detail.source && !detail.readOnly ? <OpenInMenu onOpen={openEditor} quietMore /> : null}
        {detail.draft !== null ? <Button size="sm" tone="primary" onClick={() => onPlan({ verb: 'Apply locally', load: () => api.planApplyDraft(detail.name) })}>Apply locally</Button> : null}
      </div>
      {saved && detail.draft !== null ? <p className="text-xs font-medium text-bone" data-testid="draft-saved">{saved}</p> : null}
      {stale.length ? (
        <div className="flex items-center gap-2 border-l-4 border-blood pl-2 text-xs text-bone" data-testid="evidence-stale">
          <span>{stale.map((s) => s.title).join(', ')} tested an older revision.</span>
          <Button size="sm" onClick={onTest}>Open Test</Button>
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
            <textarea ref={editor} aria-label="SKILL.md editor" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false}
              className="selectable h-80 w-full rounded-xl border border-line bg-void p-3 font-mono text-[11px] leading-5 text-bone focus:border-fog focus:outline-none" />
          )}
          {evidence?.suites.some((s) => s.state === 'pass' || s.state === 'fail') ? (
            <p className="text-xs text-fog" data-testid="save-makes-stale">Tested by {evidence.suites.filter((s) => s.state === 'pass' || s.state === 'fail').map((s) => s.title).join(', ')}: saving makes that result stale until it runs again.</p>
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
          <SkillMarkdown text={detail.content} className="max-h-96" skip={DRAWER_SHOWS} header={<Eyebrow className="mb-0">SKILL.md{detail.draft !== null ? ' (applied copy; the draft differs)' : ''}</Eyebrow>} />
        </div>
      )}
      {/* SKILL.md alone needs no list: it is on screen. More files show as one line. */}
      {detail.files.length > 1 ? <p className="selectable text-xs text-fog" aria-label="Files" data-testid="skill-files">{detail.files.length} files: {detail.files.join(', ')}</p> : null}
      {calls.length > 0 ? <SkillChips label="Calls" testid="skill-calls" skills={calls} onOpen={onOpenSkill} /> : null}
      {detail.workflows.length > 0 ? <SkillChips label="Called by" testid="called-by" skills={detail.workflows.map((name) => ({ name, missing: false }))} onOpen={onOpenSkill} /> : null}
    </div>
  );
}

/** "Calls" or "Called by" and its skills as small chips: each opens that skill; one not installed here is dashed and can't. */
function SkillChips({ label, testid, skills, onOpen }: { label: string; testid: string; skills: { name: string; missing: boolean }[]; onOpen: ((name: string) => void) | undefined }) {
  const chip = 'inline-flex h-6 items-center rounded-full border px-2 text-xs leading-none font-medium';
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs text-grave" data-testid={testid}>
      <span className="mr-0.5">{label}</span>{' '}
      <ul className="contents" aria-label={label}>
        {skills.map((s) => (
          <li key={s.name} className="contents">
            {s.missing ? <span className={cx(chip, 'border-dashed border-line text-grave')} title="Not installed on this Mac">{s.name} (missing)</span>
              : onOpen ? <button type="button" className={cx(chip, 'no-drag border-line text-fog hover:border-line-strong hover:text-bone')} onClick={() => onOpen(s.name)}>{s.name}</button>
                : <span className={cx(chip, 'border-line text-fog')}>{s.name}</span>}
          </li>
        ))}
      </ul>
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
