import { useEffect, useState } from 'react';
import type { InstallKind, ScanResult } from '../../../../src/core/types.ts';
import { bridge } from '../../bridge.ts';
import type { AgentSettingsView, TeamView, ToolSkillKind } from '../../../../src/engine/types.ts';
import { TeamSettings } from './TeamSettings.tsx';
import { SERVER_DOCS_URL } from './team-settings.logic.ts';
import { UpdateRow } from '../../shell/UpdateRow.tsx';
import { Badge, Button, Check, Eyebrow, Input, KIND_WORDS, Markdown, TOOL_KINDS, toolKindsOf, PageHeader, Segmented, Select, StateMark, Tabs, Tile, cx, WORDS } from '../../ui/index.ts';

export type SettingsTab = 'general' | 'agent' | 'folders' | 'team';
const TABS: { id: SettingsTab; label: string }[] = [{ id: 'general', label: 'General' }, { id: 'agent', label: 'Agent' }, { id: 'folders', label: 'Folders' }, { id: 'team', label: 'Team' }];

/** Takes the tour again from the welcome; a state that can't be saved is said, not swallowed. */
function TourTile() {
  const [error, setError] = useState<string>();
  const start = () => {
    setError(undefined);
    bridge().api.setOnboarding({ state: 'active', step: 'welcome' })
      .then(() => window.dispatchEvent(new Event('skiller-tour')), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <Tile className="space-y-2 px-5 py-4" role="region" aria-label="Tour">
      <div className="flex items-center justify-between gap-4">
        <div>
          <Eyebrow className="mb-1">Tour</Eyebrow>
          <p className="text-[13px] text-grave">Your agents, your skills, a first check.</p>
        </div>
        <Button onClick={start}>Take the tour</Button>
      </div>
      {error ? <p role="alert" className="text-xs font-medium text-blood-hot">Couldn’t start the tour: {error}</p> : null}
    </Tile>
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
        <div role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label} className="max-w-3xl space-y-5">
          {tab === 'general' ? (
            <>
              <Tile className="space-y-1 px-5 py-4" role="region" aria-label="Home">
                <Eyebrow>Home</Eyebrow>
                <p className="selectable font-mono text-xs text-bone" data-testid="settings-summary" title="Skiller reads skills under this folder.">{scan.home}</p>
              </Tile>
              <NewSkillFolder />
              <TourTile />
              <Tile className="px-5 py-4" role="region" aria-label="About">
                <Eyebrow>About</Eyebrow>
                <UpdateRow />
              </Tile>
            </>
          ) : null}
          {tab === 'agent' ? <AgentCard home={home} /> : null}
          {tab === 'folders' ? <Folders scan={scan} home={home} /> : null}
          {tab === 'team' ? (team && team.status.state !== 'unpaired' ? <TeamSettings team={team} onTeam={onTeam} /> : (
            <Tile className="px-5 py-4 text-[13px] text-grave" role="region" aria-label="Team">
              <p data-testid="team-not-connected">
                Not connected. Connecting shares nothing. No server yet?{' '}
                <a href={SERVER_DOCS_URL} target="_blank" rel="noreferrer" className="font-medium text-bone underline underline-offset-2" data-testid="server-docs-link">Set one up with skiller server ↗</a>
              </p>
              <Button className="mt-3" onClick={onConnect}>Connect to a team…</Button>
            </Tile>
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
    <Tile className="space-y-3 px-5 py-4" role="region" aria-label="Skills shown">
      <Eyebrow>Skills shown</Eyebrow>
      <Check checked disabled onChange={() => {}}>Yours <span className="font-normal text-grave">· {count('user')}</span></Check>
      <div className="space-y-2 border-t border-line pt-3">
        <p className="flex items-center gap-2 text-xs text-grave"><StateMark state="tool">Came with a tool</StateMark>hidden unless on; read-only when shown</p>
        {TOOL_KINDS.map((k) => (
          <Check key={k} checked={kinds?.includes(k) ?? false} disabled={kinds === undefined} onChange={(on) => toggle(k, on)}>
            {TOOL_KIND_LABEL[k]} <span className="font-normal text-grave">· {count(k)}</span>
          </Check>
        ))}
      </div>
    </Tile>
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
      <div className="overflow-hidden rounded-xl border border-line">
        <table className="w-full text-[13px]">
          <thead><tr className="border-b border-line text-left text-xs font-medium text-grave"><th className="px-4 py-2">Folder</th><th className="px-4 py-2">Agent</th><th className="px-4 py-2">Kind</th><th className="px-4 py-2 text-right">Skills</th></tr></thead>
          <tbody>
            {shown.map((l) => (
              <tr key={l.path} className="border-b border-line last:border-0">
                <td className="selectable px-4 py-2 font-mono text-xs text-bone">{home(l.path)}</td>
                <td className="px-4 py-2 text-fog">{l.agent}</td>
                <td className="px-4 py-2 text-fog">{KIND_WORDS[l.kind]}</td>
                <td className={cx('px-4 py-2 text-right tabular-nums', l.exists ? 'text-fog' : 'text-grave')}>{l.exists ? l.skills : `not on ${WORDS.here}`}</td>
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
    <Tile className="space-y-2 px-5 py-4" role="region" aria-label="New skills">
      <Eyebrow>New skills</Eyebrow>
      <p className="text-[13px] text-grave" data-testid="new-skill-setting">{folder ? `New skills live in ${folder}.` : 'Not chosen yet. The first new skill asks.'}</p>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Input aria-label="Folder for new skills" placeholder="~/.skiller/sources" value={draft} onChange={(e) => setDraft(e.target.value)} className="flex-1" />
        <Button type="submit" disabled={draft.trim() === (folder ?? '')}>Save</Button>
      </form>
      {error ? <p role="alert" className="text-xs font-medium text-blood-hot">{error}</p> : null}
    </Tile>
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
  if (!view) return <Tile className="px-5 py-4 text-sm text-fog" role="region" aria-label="Built-in agent">{error ?? 'Reading the agent settings…'}</Tile>;
  const chosen = view.agents.find((a) => a.id === agent);
  const pick = (id: string) => { setAgent(id); setModel(view.agents.find((a) => a.id === id)?.model ?? ''); setSaved(false); };
  const save = () => {
    setError(undefined);
    bridge().api.updateAgentSettings({ backend, agent: backend === 'acp' ? agent : null, model: model.trim() || null })
      .then((v) => { show(v); setSaved(true); }, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <Tile className="space-y-3 px-5 py-4" role="region" aria-label="Built-in agent">
      <Eyebrow>Built-in agent</Eyebrow>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]" data-testid="agent-setting" title="A change applies to the next session. Each run records the agent and model it used.">
        <dt className="text-grave">Drafts checks</dt><dd className="text-bone">{view.backend === 't3' ? 'T3 Code' : view.agents.find((a) => a.id === view.agent)?.name ?? view.agent} <span className="text-grave">· read-only</span></dd>
        <dt className="text-grave">Runs trials</dt><dd data-testid="trial-agent" className={view.trialAgent ? 'text-bone' : 'text-blood-hot'}>{view.trialAgent ? <>{view.trialAgent} <span className="text-grave">· in Skiller's sandbox</span></> : !view.sandbox.available ? 'Nobody: Skiller has no sandbox here, so trials are off' : 'Nobody yet: install Claude Code and sign in once with claude'}</dd>
      </dl>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Segmented<'t3' | 'acp'> label="Agent backend" value={backend} options={[{ value: 't3', label: 'T3 Code' }, { value: 'acp', label: `An agent on ${WORDS.here}` }]} onChange={(b) => { setBackend(b); setModel((b === 't3' ? view.t3.model : chosen?.model) ?? ''); setSaved(false); }} />
        {backend === 't3' ? (
          <p className="text-[13px] text-grave">{view.t3.installed ? 'T3 Code drafts.' : 'T3 Code is not installed here.'} Trials need an agent Skiller can sandbox, so they run on {view.trialAgent ?? `an agent on ${WORDS.here}`}.</p>
        ) : (
          <div className="space-y-2">
            <Select aria-label="Agent" value={agent} onChange={(e) => pick(e.target.value)}>
              {view.agents.map((a) => <option key={a.id} value={a.id}>{a.name}{a.installed ? '' : ' (not installed)'}</option>)}
            </Select>
            <ul className="space-y-1 text-xs" aria-label={`Agents on ${WORDS.here}`}>
              {view.agents.map((a) => (
                <li key={a.id} className="flex items-center gap-2" data-agent={a.id}>
                  <Badge tone={a.installed ? 'handle' : 'outline'}>{a.installed ? `on ${WORDS.here}` : 'not installed'}</Badge>
                  <span className="shrink-0 font-medium text-bone">{a.name}</span>
                  {a.installed ? <span className="min-w-0 truncate text-grave" title={a.command}>{home(a.command)}</span>
                    : a.missing ? <div className="min-w-0 text-grave" data-testid="agent-missing"><Markdown text={a.missing} /></div> : null}
                </li>
              ))}
            </ul>
            <p className="text-xs text-grave">Add an agent of your own in {home(view.file)}.</p>
          </div>
        )}
        <label className="flex items-center gap-2 text-sm font-medium text-fog">Model
          <Input aria-label="Model" placeholder="the agent's default" value={model} onChange={(e) => { setModel(e.target.value); setSaved(false); }} className="flex-1" />
        </label>
        <div className="flex items-center gap-3">
          <Button type="submit">Save</Button>
          {saved ? <span className="text-xs font-medium text-bone" role="status">Saved. The next session uses it.</span> : null}
        </div>
      </form>
      {error ? <p role="alert" className="text-xs font-medium text-blood-hot">{error}</p> : null}
      <details className="border-t border-line pt-3 text-sm" aria-label="Sandbox" role="group">
        <summary className="no-drag cursor-pointer text-[13px] text-fog hover:text-bone">Sandbox · {view.sandbox.available ? 'macOS sandbox-exec' : WORDS.mac ? 'not available on this Mac' : 'none on Linux yet: trials are off'}</summary>
        {view.sandbox.available ? <>
          <p className="mt-2 font-medium text-bone">Covers</p>
          <ul className="list-disc space-y-0.5 pl-5 text-fog">{view.sandbox.covers.map((l) => <li key={l}>{l}</li>)}</ul>
          <p className="mt-2 font-medium text-bone">Does not cover</p>
          <ul className="list-disc space-y-0.5 pl-5 text-fog">{view.sandbox.doesNotCover.map((l) => <li key={l}>{l}</li>)}</ul>
        </> : <p className="mt-2 text-fog">Skiller runs an agent for an eval only inside a sandbox, and never without one. {WORDS.mac ? 'This Mac has no sandbox-exec' : 'It has no sandbox for Linux yet'}, so trials, reference checks and drafting with an ACP agent are off here. Drafting with T3 Code still works.</p>}
      </details>
    </Tile>
  );
}
