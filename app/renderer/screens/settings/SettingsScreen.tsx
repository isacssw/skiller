import { useEffect, useState, type ReactNode } from 'react';
import type { InstallKind, ScanResult } from '../../../../src/core/types.ts';
import { bridge } from '../../bridge.ts';
import type { AgentSettingsView, TeamView, ToolSkillKind } from '../../../../src/engine/types.ts';
import { TeamSettings } from './TeamSettings.tsx';
import { SERVER_DOCS_URL } from './team-settings.logic.ts';
import { missingWords } from './settings.logic.ts';
import { UpdateRow } from '../../shell/UpdateRow.tsx';
import { Badge, Button, Input, KIND_WORDS, Markdown, TOOL_KINDS, toolKindsOf, PageHeader, Segmented, Select, Skeleton, StateMark, Tabs, Toggle, cx, WORDS } from '../../ui/index.ts';

export type SettingsTab = 'general' | 'agent' | 'folders' | 'team';
const TABS: { id: SettingsTab; label: string }[] = [{ id: 'general', label: 'General' }, { id: 'agent', label: 'Agent' }, { id: 'folders', label: 'Folders' }, { id: 'team', label: 'Team' }];

/**
 * One setting: its label in a fixed column, the control beside it, so every label and control on a page share one
 * grid. Under 40rem the label sits above. A row is a region named by its label.
 */
function Row({ label, children, className, testid }: { label: string; children: ReactNode; className?: string; testid?: string }) {
  return (
    <div role="region" aria-label={label} data-testid={testid} className={cx('grid gap-x-6 gap-y-1.5 border-t border-line px-5 py-4 first:border-t-0 @[40rem]:grid-cols-[10rem_minmax(0,1fr)]', className)}>
      <h3 className="pt-1.5 text-xs font-medium text-grave">{label}</h3>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** A page of rows: one panel, rows split by hairlines. */
function Rows({ children, label }: { children: ReactNode; label?: string }) {
  return <div className="@container rounded-xl border border-line bg-panel" aria-label={label}>{children}</div>;
}

/** A path in quiet mono: one line, cut with an ellipsis and whole in its title, with Copy beside it. */
function PathLine({ path, testid }: { path: string; testid?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => { void navigator.clipboard.writeText(path).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }, () => {}); };
  return (
    <div className="flex min-w-0 items-center gap-2">
      <p className="selectable min-w-0 truncate font-mono text-xs leading-8 text-fog" data-testid={testid} title={path}>{path}</p>
      <Button size="sm" tone="ghost" className="shrink-0" onClick={copy} aria-label={`Copy ${path}`}>{copied ? 'Copied' : 'Copy'}</Button>
    </div>
  );
}

/** Takes the tour again from Skills; a state that can't be saved is said, not swallowed. */
function TourRow() {
  const [error, setError] = useState<string>();
  const start = () => {
    setError(undefined);
    bridge().api.setOnboarding({ state: 'active', step: 'skills' })
      .then(() => window.dispatchEvent(new Event('skiller-tour')), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <Row label="Tour">
      <Button onClick={start}>Take the tour</Button>
      {error ? <p role="alert" className="mt-2 text-xs font-medium text-blood-hot">Couldn’t start the tour: {error}</p> : null}
    </Row>
  );
}

/** Settings, one topic at a time: General (home, new skills, updates), the built-in agent, the agent folders, the team. */
export function SettingsScreen({ scan, team, onTeam, onConnect, initialTab = 'general' }: { scan: ScanResult; team: TeamView | undefined; onTeam: () => void; onConnect: () => void; initialTab?: SettingsTab }) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const home = (path: string) => (path.startsWith(scan.home) ? `~${path.slice(scan.home.length)}` : path);
  return (
    <div className="h-full overflow-auto pb-12">
      <PageHeader title="Settings" summary={null} />
      <div className="px-8">
        <Tabs label="Settings sections" value={tab} tabs={TABS} onChange={setTab} className="mb-6 max-w-3xl" />
        <div key={tab} role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label} className="rise-in max-w-3xl space-y-6">
          {tab === 'general' ? (
            <Rows>
              <Row label="Home"><PathLine path={scan.home} testid="settings-summary" /></Row>
              <NewSkillFolder />
              <TourRow />
              <Row label="About"><UpdateRow /></Row>
            </Rows>
          ) : null}
          {tab === 'agent' ? <AgentCard home={home} /> : null}
          {tab === 'folders' ? <Folders scan={scan} home={home} /> : null}
          {tab === 'team' ? (team && team.status.state !== 'unpaired' ? <TeamSettings team={team} onTeam={onTeam} /> : (
            <Rows>
              <Row label="Team">
                <p className="text-[13px] leading-8 text-grave" data-testid="team-not-connected">
                  Connecting shares nothing. No server?{' '}
                  <a href={SERVER_DOCS_URL} target="_blank" rel="noreferrer" className="font-medium text-bone underline underline-offset-2" data-testid="server-docs-link">skiller server ↗</a>
                </p>
                <Button className="mt-2" onClick={onConnect}>Connect to a team…</Button>
              </Row>
            </Rows>
          )) : null}
        </div>
      </div>
    </div>
  );
}

const TOOL_KIND_LABEL: Record<ToolSkillKind, string> = {
  plugin: 'Plugins', system: 'Built into the tools', synced: 'Synced from claude.ai', catalog: 'Catalogs (not loaded)',
};

/** Which skills Skiller shows: yours always; each kind of tool skill only when turned on, and then read-only. */
function ShownSkills({ scan }: { scan: ScanResult }) {
  const [kinds, setKinds] = useState<ToolSkillKind[]>();
  useEffect(() => { void bridge().api.settings().then((s) => setKinds(s.toolSkills)); }, []);
  // Skills, not copies: a skill in two folders counts once, as the Skills screen counts it.
  const count = (kind: InstallKind) => scan.skills.filter((s) => (kind === 'user' ? !s.builtIn : toolKindsOf(s).includes(kind))).length;
  const toggle = (kind: ToolSkillKind, on: boolean) => {
    const next = on ? [...(kinds ?? []), kind] : (kinds ?? []).filter((k) => k !== kind);
    setKinds(next);
    void bridge().api.updateSettings({ toolSkills: next }).then((s) => { setKinds(s.toolSkills); window.dispatchEvent(new Event('skiller-settings')); });
  };
  return (
    <Rows>
      <Row label="Skills shown">
        <p className="text-[13px] leading-8 font-medium text-bone">Yours <span className="font-normal text-grave">· {count('user')} · always shown</span></p>
        <div className="mt-2 border-t border-line pt-3">
          <p className="mb-1 flex items-center gap-2 text-xs text-grave"><StateMark state="tool">Came with a tool</StateMark>read-only</p>
          <div className="grid gap-x-6 @[40rem]:grid-cols-2">
            {TOOL_KINDS.map((k) => (
              <Toggle key={k} on={kinds?.includes(k) ?? false} disabled={kinds === undefined} onChange={(on) => toggle(k, on)}>
                {TOOL_KIND_LABEL[k]} <span className="font-normal text-grave tabular-nums">· {count(k)}</span>
              </Toggle>
            ))}
          </div>
        </div>
      </Row>
    </Rows>
  );
}

/** The agent folders Skiller scans; folders not on this Mac fold away. */
function Folders({ scan, home }: { scan: ScanResult; home: (path: string) => string }) {
  const [all, setAll] = useState(false);
  const absent = scan.locations.filter((l) => !l.exists).length;
  const shown = all ? scan.locations : scan.locations.filter((l) => l.exists);
  return (
    <>
    <ShownSkills scan={scan} />
    <section role="region" aria-label="Agent folders">
      <h2 className="mb-2 text-xs font-medium text-grave">Agent folders</h2>
      <div className="overflow-hidden rounded-xl border border-line bg-panel">
        <table className="w-full table-fixed text-[13px]">
          <colgroup><col /><col className="w-[18%]" /><col className="w-[26%]" /><col className="w-32" /></colgroup>
          <thead><tr className="border-b border-line text-left text-xs font-medium text-grave"><th className="px-4 py-2">Folder</th><th className="px-3 py-2">Agent</th><th className="px-3 py-2">Kind</th><th className="px-4 py-2 text-right">Skills</th></tr></thead>
          <tbody>
            {shown.map((l) => (
              <tr key={l.path} className="border-b border-line transition-colors last:border-0 hover:bg-ink">
                <td className="selectable truncate px-4 py-2 font-mono text-xs text-bone" title={l.path}>{home(l.path)}</td>
                <td className="truncate px-3 py-2 text-fog" title={l.agent}>{l.agent}</td>
                <td className="truncate px-3 py-2 text-fog" title={KIND_WORDS[l.kind]}>{KIND_WORDS[l.kind]}</td>
                <td className={cx('px-4 py-2 text-right tabular-nums', l.exists ? 'text-fog' : 'text-xs text-grave')}>{l.exists ? (l.skills || <span className="text-grave">—</span>) : `not on ${WORDS.here}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {absent > 0 ? <button type="button" className="no-drag mt-2 text-xs text-grave hover:text-bone" onClick={() => setAll((a) => !a)}>{all ? `Hide folders not on ${WORDS.here}` : `Show ${absent} more not on ${WORDS.here}`}</button> : null}
    </section>
    </>
  );
}

/** Where + Add skill › New skill puts a new skill. Asked on the first create; changed here. */
function NewSkillFolder() {
  const [folder, setFolder] = useState<string | null>();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string>();
  useEffect(() => { void bridge().api.settings().then((s) => { setFolder(s.newSkillFolder); setDraft(s.newSkillFolder ?? ''); }); }, []);
  const save = () => {
    bridge().api.updateSettings({ newSkillFolder: draft.trim() || null })
      .then((s) => { setFolder(s.newSkillFolder); setError(undefined); }, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <Row label="New skills">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Input aria-label="Folder for new skills" placeholder="~/.skiller/sources" value={draft} onChange={(e) => setDraft(e.target.value)} className="min-w-0 flex-1 font-mono text-xs" />
        <Button type="submit" disabled={draft.trim() === (folder ?? '')}>Save</Button>
      </form>
      <p className="mt-1.5 text-xs text-grave" data-testid="new-skill-setting">{folder ? `New skills live in ${folder}.` : 'Not chosen.'}</p>
      {error ? <p role="alert" className="mt-1 text-xs font-medium text-blood-hot">{error}</p> : null}
    </Row>
  );
}

/**
 * The built-in agent: T3 Code or an ACP agent, and the model. Applies to the next session (a draft, a trial, a judge);
 * each run records the agent and model it used. Installed means its command is on this Mac; Skiller installs nothing.
 */
function AgentCard({ home }: { home: (path: string) => string }) {
  const [view, setView] = useState<AgentSettingsView>();
  const [backend, setBackend] = useState<'t3' | 'acp'>('t3');
  const [agent, setAgent] = useState('');
  const [model, setModel] = useState('');
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const show = (v: AgentSettingsView) => {
    setView(v);
    setBackend(v.backend);
    const picked = v.agent ?? v.agents.find((a) => a.installed)?.id ?? v.agents[0]?.id ?? '';
    setAgent(picked);
    setModel((v.backend === 'acp' ? v.agents.find((a) => a.id === picked)?.model : v.t3.model) ?? '');
  };
  useEffect(() => { bridge().api.agentSettings().then(show, (e: unknown) => setError(e instanceof Error ? e.message : String(e))); }, []);
  if (!view) {
    return (
      <div className="rounded-xl border border-line bg-panel px-5 py-4" role="region" aria-label="Built-in agent" aria-busy={!error}>
        {error ? <p role="alert" className="text-sm text-blood-hot">{error}</p> : <Skeleton lines={3} className="max-w-md" />}
      </div>
    );
  }
  const chosen = view.agents.find((a) => a.id === agent);
  const pick = (id: string) => { setAgent(id); setModel(view.agents.find((a) => a.id === id)?.model ?? ''); setSaved(false); };
  const save = () => {
    setError(undefined);
    bridge().api.updateAgentSettings({ backend, agent: backend === 'acp' ? agent : null, model: model.trim() || null })
      .then((v) => { show(v); setSaved(true); }, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <form role="region" aria-label="Built-in agent" className="@container rounded-xl border border-line bg-panel" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <Row label="In use">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px] leading-6" data-testid="agent-setting" title="Applies to the next session.">
          <dt className="text-grave">Drafts checks</dt><dd className="text-bone">{view.backend === 't3' ? 'T3 Code' : view.agents.find((a) => a.id === view.agent)?.name ?? view.agent} <span className="text-grave">· read-only</span></dd>
          <dt className="text-grave">Runs trials</dt><dd data-testid="trial-agent" className={view.trialAgent ? 'text-bone' : 'text-blood-hot'}>{view.trialAgent ? <>{view.trialAgent} <span className="text-grave">· in Skiller's sandbox</span></> : !view.sandbox.available ? 'Nobody: no sandbox here' : 'Nobody: install Claude Code'}</dd>
        </dl>
      </Row>
      <Row label="Agent">
        <Segmented<'t3' | 'acp'> label="Agent backend" value={backend} options={[{ value: 't3', label: 'T3 Code' }, { value: 'acp', label: `An agent on ${WORDS.here}` }]} onChange={(b) => { setBackend(b); setModel((b === 't3' ? view.t3.model : chosen?.model) ?? ''); setSaved(false); }} />
        {backend === 't3' ? (
          <p className="mt-2 text-xs text-grave">{view.t3.installed ? 'T3 Code drafts.' : 'T3 Code is not installed here.'} Trials need an agent Skiller can sandbox, so they run on {view.trialAgent ?? `an agent on ${WORDS.here}`}.</p>
        ) : (
          <div className="mt-3 space-y-3">
            <Select aria-label="Agent" value={agent} onChange={(e) => pick(e.target.value)} className="w-full max-w-xs">
              {view.agents.map((a) => <option key={a.id} value={a.id}>{a.name}{a.installed ? '' : ' (not installed)'}</option>)}
            </Select>
            <ul className="divide-y divide-line rounded-lg border border-line text-xs" aria-label={`Agents on ${WORDS.here}`}>
              {view.agents.map((a) => (
                <li key={a.id} className="flex min-h-9 items-center gap-3 px-3 py-1.5" data-agent={a.id}>
                  <span aria-hidden className={cx('size-1.5 shrink-0 rounded-full', a.installed ? 'bg-up' : 'border border-line-strong')} />
                  <span className={cx('w-28 shrink-0 truncate font-medium', a.installed ? 'text-bone' : 'text-fog')} title={a.name}>{a.name}</span>
                  <Badge tone={a.installed ? 'handle' : 'outline'}>{a.installed ? `on ${WORDS.here}` : 'not installed'}</Badge>
                  {a.installed ? <span className="min-w-0 truncate font-mono text-[11px] text-grave" title={a.command}>{home(a.command)}</span>
                    : missingWords(a.missing) ? <div className="min-w-0 text-grave" data-testid="agent-missing"><Markdown text={missingWords(a.missing) ?? ''} /></div> : null}
                </li>
              ))}
            </ul>
            <p className="text-xs text-grave">Add an agent of your own in <span className="font-mono text-[11px]">{home(view.file)}</span>.</p>
          </div>
        )}
      </Row>
      <Row label="Model">
        <div className="flex items-center gap-2">
          <Input aria-label="Model" placeholder="the agent's default" value={model} onChange={(e) => { setModel(e.target.value); setSaved(false); }} className="min-w-0 flex-1" />
          <Button type="submit">Save</Button>
        </div>
        {saved ? <p className="rise-in mt-1.5 text-xs font-medium text-bone" role="status">Saved.</p> : null}
        {error ? <p role="alert" className="mt-1.5 text-xs font-medium text-blood-hot">{error}</p> : null}
      </Row>
      <Row label="Sandbox">
        <details className="text-[13px]" aria-label="Sandbox" role="group">
          <summary className="disclose no-drag flex min-h-8 cursor-pointer items-center text-fog hover:text-bone">{view.sandbox.available ? 'macOS sandbox-exec' : WORDS.mac ? 'Not available on this Mac' : 'None on Linux yet: trials are off'}</summary>
          {view.sandbox.available ? <div className="mt-2 grid gap-4 @[40rem]:grid-cols-2">
            <div><p className="text-xs font-medium text-bone">Covers</p><ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-fog">{view.sandbox.covers.map((l) => <li key={l}>{l}</li>)}</ul></div>
            <div><p className="text-xs font-medium text-bone">Does not cover</p><ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-fog">{view.sandbox.doesNotCover.map((l) => <li key={l}>{l}</li>)}</ul></div>
          </div> : <p className="mt-2 text-xs text-fog">Skiller runs an agent for a check only inside a sandbox, and never without one. {WORDS.mac ? 'This Mac has no sandbox-exec' : 'It has no sandbox for Linux yet'}, so trials, reference checks and drafting with an ACP agent are off here. Drafting with T3 Code still works.</p>}
        </details>
      </Row>
    </form>
  );
}
