import { useEffect, useMemo, useState } from 'react';
import type { Destination } from '../../../src/engine/agents.ts';
import type { ActionView, FetchResult, Plan, Settings } from '../../../src/engine/types.ts';
import { bridge } from '../bridge.ts';
import { Badge, Button, Dialog, Eyebrow, Icon, Input, PlanOps, Segmented, SkillMarkdown, TextArea, Toggle, cx, diffLines } from '../ui/index.ts';
import { ADD_DESTS, addPicks, defaultTicks, isSkillName, type Pick } from './add.logic.ts';
import type { NewSkillStart, SkillSelect } from './nav.logic.ts';

type Tab = 'github' | 'new';
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** + Add skill: From GitHub (fetch, pick, preview, install, result per agent) or New skill (then the editor). */
export function AddSheet({ home, start, onApplied, onClose, onDone }: {
  /** Opens on New skill with these filled in (a request you repeat, from Sessions). */
  start?: NewSkillStart | undefined;
  home: string; onApplied: (action: ActionView) => void; onClose: () => void; onDone: (select: SkillSelect) => void;
}) {
  const [tab, setTab] = useState<Tab>(start ? 'new' : 'github');
  return (
    <Dialog label="Add skill" onClose={onClose} wide>
      <div className="mb-5 flex items-center justify-between gap-4">
        <h2 className="text-[17px] leading-6 font-semibold tracking-tight">Add skill</h2>
        <span className="flex items-center gap-2">
          <Segmented label="How to add" value={tab} onChange={setTab} options={[{ value: 'github', label: 'From GitHub' }, { value: 'new', label: 'New skill' }]} />
          <button type="button" onClick={onClose} aria-label="Close" className="no-drag grid size-8 place-items-center rounded-lg text-grave transition-colors hover:bg-ink hover:text-bone"><Icon name="close" /></button>
        </span>
      </div>
      {tab === 'github'
        ? <FromGitHub home={home} onApplied={onApplied} onClose={onClose} onDone={onDone} />
        : <NewSkill start={start} home={home} onApplied={onApplied} onClose={onClose} onDone={onDone} />}
    </Dialog>
  );
}

function Dests({ dests, onChange }: { dests: Destination[]; onChange: (d: Destination[]) => void }) {
  return (
    <div>
      <Eyebrow>Install for</Eyebrow>
      <div className="flex flex-wrap gap-x-5 gap-y-1" role="group" aria-label="Install for">
        {ADD_DESTS.map((d) => (
          <Toggle key={d.dest} on={dests.includes(d.dest)} onChange={(on) => onChange(on ? [...dests, d.dest] : dests.filter((x) => x !== d.dest))}>
            <span className="font-medium text-bone">{d.label}</span>
          </Toggle>
        ))}
      </div>
    </div>
  );
}

/** Shows a live preview of `load` (re-run when `deps` change), then runs it and shows the result per target. */
function useLivePlan(load: (() => Promise<Plan>) | null, debounceMs = 0) {
  const [plan, setPlan] = useState<Plan>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    setPlan(undefined);
    setError(undefined);
    if (!load) return;
    let live = true;
    const run = () => {
      load().then((p) => { if (live) setPlan(p); }, (e: unknown) => { if (live) setError(errorText(e)); });
    };
    if (debounceMs <= 0) {
      run();
      return () => { live = false; };
    }
    const timer = setTimeout(run, debounceMs);
    return () => { live = false; clearTimeout(timer); };
  }, [load, debounceMs]);
  return { plan, error };
}

function Result({ action, home, busy, error, onRetry, onDone }: { action: ActionView; home: string; busy: boolean; error?: string; onRetry: () => void; onDone: () => void }) {
  return (
    <div className="space-y-3" data-testid="add-result">
      <Eyebrow>{`${action.failed} failed`}</Eyebrow>
      <PlanOps ops={action.ops} results={action.results} home={home} />
      {error ? <p role="alert" className="text-sm text-blood-hot">{error}</p> : null}
      <div className="flex justify-end gap-3">
        <Button disabled={busy} onClick={onRetry}>Retry failed</Button>
        <Button tone="primary" onClick={onDone}>Close</Button>
      </div>
    </div>
  );
}

function FromGitHub({ home, onApplied, onClose, onDone }: { home: string; onApplied: (a: ActionView) => void; onClose: () => void; onDone: (s: SkillSelect) => void }) {
  const [url, setUrl] = useState('');
  const [fetched, setFetched] = useState<FetchResult>();
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string>();
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [open, setOpen] = useState<{ name: string; what: 'preview' | 'compare' } | null>(null);
  const [dests, setDests] = useState<Destination[]>(ADD_DESTS.map((d) => d.dest));
  const [action, setAction] = useState<ActionView>();
  const [busy, setBusy] = useState(false);
  const [runError, setRunError] = useState<string>();

  const fetchRepo = () => {
    setFetching(true);
    setFetchError(undefined);
    setFetched(undefined);
    bridge().api.fetchRepo(url)
      .then((f) => { setFetched(f); setPicks(defaultTicks(f)); })
      .catch((e: unknown) => setFetchError(errorText(e)))
      .finally(() => setFetching(false));
  };

  const chosen = useMemo(() => (fetched ? addPicks(fetched, picks) : []), [fetched, picks]);
  const ready = fetched && chosen.length > 0 && dests.length > 0 && chosen.every((p) => !p.as || isSkillName(p.as));
  const load = useMemo(() => (ready && fetched ? () => bridge().api.planAdd({ fetchId: fetched.id, picks: chosen, dests }) : null), [ready, fetched, chosen, dests]);
  const { plan, error } = useLivePlan(action ? null : load);

  const run = (go: () => Promise<ActionView>) => {
    setBusy(true);
    setRunError(undefined);
    // A clean install closes into the app's toast (with Undo); only a failure stays, with Retry failed.
    go().then((a) => { onApplied(a); if (a.failed === 0) { onClose(); if (a.select) onDone({ name: a.select }); } else setAction(a); }, (e: unknown) => setRunError(errorText(e))).finally(() => setBusy(false));
  };

  if (action) {
    return <Result action={action} home={home} busy={busy} error={runError} onRetry={() => run(() => bridge().api.retryFailed(action.id))} onDone={() => { onClose(); if (action.select) onDone({ name: action.select }); }} />;
  }
  return (
    <div className="space-y-4">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); fetchRepo(); }}>
        <Input aria-label="Repository URL" placeholder="owner/repo or a GitHub URL" value={url} onChange={(e) => setUrl(e.target.value)} className="flex-1" autoFocus />
        <Button type="submit" tone={fetched ? 'handle' : 'primary'} disabled={fetching || !url.trim()}>{fetching ? 'Fetching…' : 'Fetch'}</Button>
      </form>
      {fetchError ? <p role="alert" className="text-sm text-blood-hot">{fetchError}</p> : null}
      {fetched ? (
        <>
          <p className="text-xs text-grave" data-testid="fetched-at">Fetched {fetched.display} at {fetched.commit.slice(0, 7)}. Nothing in the repo was run.</p>
          <div>
            <Eyebrow>Found {fetched.skills.length === 1 ? '1 skill' : `${fetched.skills.length} skills`}</Eyebrow>
            <ul className="divide-y divide-line" aria-label="Skills found">
              {fetched.skills.map((s) => {
                const pick = picks[s.name] ?? { on: false, as: '' };
                return (
                  <li key={s.name} className="py-2.5" data-testid="found-skill" data-name={s.name}>
                    <div className="flex items-center gap-3">
                      <label className={cx('flex items-center gap-2', s.problem ? 'opacity-50' : 'cursor-pointer')}>
                        <input type="checkbox" className="size-4 accent-bone" disabled={s.problem !== null} checked={pick.on} aria-label={`Install ${s.name}`}
                          onChange={(e) => setPicks({ ...picks, [s.name]: { ...pick, on: e.target.checked } })} />
                        <span className="font-medium text-bone">{s.name}</span>
                      </label>
                      {s.clash ? <Badge tone="blood">duplicate name</Badge> : null}
                      <span className="min-w-0 flex-1 truncate text-xs text-fog">
                        {s.problem ? `Can't install: ${s.problem}.` : s.clash ? `You already have ${s.name} from ${s.clash.source}. ${pick.on ? 'Ticked: it installs under a new name.' : 'Unticked: yours stays.'}` : s.description}
                      </span>
                      <Button size="sm" tone="ghost" onClick={() => setOpen(open?.name === s.name && open.what === 'preview' ? null : { name: s.name, what: 'preview' })}>Preview SKILL.md</Button>
                      {s.clash ? <Button size="sm" tone="ghost" onClick={() => setOpen(open?.name === s.name && open.what === 'compare' ? null : { name: s.name, what: 'compare' })}>Compare</Button> : null}
                    </div>
                    {s.clash && pick.on ? (
                      <div className="mt-2 flex items-center gap-2 pl-6 text-xs text-fog">
                        Install as
                        <Input aria-label={`New name for ${s.name}`} value={pick.as} onChange={(e) => setPicks({ ...picks, [s.name]: { ...pick, as: e.target.value } })} className="w-56 py-1 text-xs" />
                        {pick.as && !isSkillName(pick.as) ? <span className="font-medium text-blood-hot">lowercase letters, digits and dashes</span> : null}
                      </div>
                    ) : null}
                    {open?.name === s.name && open.what === 'preview' ? (
                      <div className="mt-2"><SkillMarkdown text={s.skillMd} label={`SKILL.md of ${s.name}`} className="max-h-64" /></div>
                    ) : null}
                    {open?.name === s.name && open.what === 'compare' && s.clash ? (
                      <div className="mt-2" aria-label={`Compare ${s.name}`}>
                        <p className="mb-1 text-xs text-grave">Yours ({s.clash.path}, from {s.clash.source}) against the one in {fetched.display}:</p>
                        <pre className="selectable max-h-64 overflow-auto rounded-xl border border-line p-2 font-mono text-[11px] leading-5">
                          {diffLines(s.clash.skillMd, s.skillMd).map((l, i) => (
                            <div key={i} className={l.kind === 'add' ? 'bg-up/10 text-bone' : l.kind === 'del' ? 'bg-blood/10 text-blood-hot' : 'text-grave'}>{l.kind === 'add' ? '+ ' : l.kind === 'del' ? '- ' : '  '}{l.text}</div>
                          ))}
                        </pre>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
          <Dests dests={dests} onChange={setDests} />
          <p className="text-xs text-grave">One copy, linked into each agent.</p>
          {error ? <p role="alert" className="text-sm text-blood-hot">{error}</p> : null}
          {runError ? <p role="alert" className="text-sm text-blood-hot">{runError}</p> : null}
          {plan ? <details className="text-xs text-grave" data-testid="add-plan"><summary className="disclose no-drag inline-flex min-h-7 cursor-pointer items-center hover:text-fog">What it writes</summary><div className="mt-2"><PlanOps ops={plan.ops} home={home} /></div></details> : null}
        </>
      ) : null}
      <div className="flex justify-end gap-3">
        {/* Before a fetch, × and Escape close the sheet: a lone Cancel under Fetch only adds a second way out. */}
        {fetched ? <Button tone="ghost" onClick={onClose}>Cancel</Button> : null}
        {fetched ? (
          <Button tone="primary" disabled={!plan || busy} onClick={() => plan && run(() => bridge().api.applyPlan(plan.id))}>
            {busy ? 'Installing…' : chosen.length === 0 ? 'Pick a skill' : `Install ${chosen.length === 1 ? '1 skill' : `${chosen.length} skills`}`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function NewSkill({ home, start, onApplied, onClose, onDone }: { home: string; start?: NewSkillStart | undefined; onApplied: (a: ActionView) => void; onClose: () => void; onDone: (s: SkillSelect) => void }) {
  const [settings, setSettings] = useState<Settings>();
  const [name, setName] = useState(start?.name ?? '');
  const [line, setLine] = useState(start?.description ?? '');
  // Only a start brings a text: a skill made from nothing is written in the editor that opens next.
  const [body, setBody] = useState(start?.body ?? '');
  const [where, setWhere] = useState<'skiller' | 'other'>('skiller');
  const [folder, setFolder] = useState('');
  const [dests, setDests] = useState<Destination[]>(ADD_DESTS.map((d) => d.dest));
  const [action, setAction] = useState<ActionView>();
  const [busy, setBusy] = useState(false);
  const [runError, setRunError] = useState<string>();
  useEffect(() => { void bridge().api.settings().then(setSettings); }, []);

  const asking = settings !== undefined && settings.newSkillFolder === null;
  const chosenFolder = asking ? (where === 'skiller' ? '~/.skiller/sources' : folder.trim()) : settings?.newSkillFolder ?? '';
  const ready = settings && isSkillName(name.trim()) && line.trim() && chosenFolder && dests.length > 0;
  const load = useMemo(
    () => (ready ? () => bridge().api.planCreate({ name: name.trim(), description: line.trim(), folder: chosenFolder, dests, ...(body.trim() ? { body: body.trim() } : {}) }) : null),
    [ready, name, line, body, chosenFolder, dests],
  );
  const { plan, error } = useLivePlan(action ? null : load, 250);

  // A clean run (the first try or a retry) closes into the editor and the app's toast; a failure stays, with Retry failed.
  const run = (go: () => Promise<ActionView>) => {
    setBusy(true);
    setRunError(undefined);
    go()
      .then((a) => { onApplied(a); if (a.failed === 0) { onClose(); if (a.select) onDone({ name: a.select, tab: 'content', edit: true }); } else setAction(a); })
      .catch((e: unknown) => setRunError(errorText(e)))
      .finally(() => setBusy(false));
  };
  const create = (p: Plan) => {
    const remember = asking ? bridge().api.updateSettings({ newSkillFolder: chosenFolder }) : Promise.resolve(settings);
    run(() => remember.then(() => bridge().api.applyPlan(p.id)));
  };

  if (action) {
    return <Result action={action} home={home} busy={busy} error={runError} onRetry={() => run(() => bridge().api.retryFailed(action.id))} onDone={() => { onClose(); if (action.select) onDone({ name: action.select, tab: 'content', edit: true }); }} />;
  }
  return (
    <div className="space-y-4">
      <label className="block text-xs font-medium text-grave">Name
        <Input aria-label="Skill name" placeholder="lowercase-with-dashes" value={name} onChange={(e) => setName(e.target.value)} className="mt-1 block w-full normal-case" autoFocus />
      </label>
      {name && !isSkillName(name.trim()) ? <p className="text-xs font-medium text-blood-hot">Lowercase letters, digits and dashes, up to 64.</p> : null}
      <label className="block text-xs font-medium text-grave">One line: when to use it
        <Input aria-label="One line" placeholder="Agents pick skills by this line." value={line} onChange={(e) => setLine(e.target.value)} className="mt-1 block w-full normal-case" />
      </label>
      {start ? (
        <label className="block text-xs font-medium text-grave">What it says
          <TextArea aria-label="What it says" value={body} onChange={(e) => setBody(e.target.value)} rows={6} className="mt-1 block w-full font-mono text-xs normal-case" />
        </label>
      ) : null}
      <div>
        <Eyebrow>Where it lives</Eyebrow>
        {asking ? (
          <div className="space-y-2 text-sm" role="radiogroup" aria-label="Where it lives">
            <label className="flex items-center gap-2 text-fog"><input type="radio" className="accent-bone" checked={where === 'skiller'} onChange={() => setWhere('skiller')} /> Skiller's folder, ~/.skiller/sources</label>
            <label className="flex items-center gap-2 text-fog"><input type="radio" className="accent-bone" checked={where === 'other'} onChange={() => setWhere('other')} /> A folder of yours (a repo you own)</label>
            {where === 'other' ? <Input aria-label="Folder for new skills" placeholder="~/Documents/git/my-skills/skills" value={folder} onChange={(e) => setFolder(e.target.value)} className="w-full" /> : null}
            <p className="text-xs text-grave">Every new skill goes here. Change it in Settings.</p>
          </div>
        ) : <p className="text-sm text-fog" data-testid="new-skill-folder">In {settings?.newSkillFolder}. Change it in Settings.</p>}
      </div>
      <Dests dests={dests} onChange={setDests} />
      {error ? <p role="alert" className="text-sm text-blood-hot">{error}</p> : null}
      {runError ? <p role="alert" className="text-sm text-blood-hot">{runError}</p> : null}
      {plan ? <details className="text-xs text-grave" data-testid="add-plan"><summary className="disclose no-drag inline-flex min-h-7 cursor-pointer items-center hover:text-fog">What it writes</summary><div className="mt-2"><PlanOps ops={plan.ops} home={home} /></div></details> : null}
      <div className="flex justify-end gap-3">
        <Button tone="ghost" onClick={onClose}>Cancel</Button>
        <Button tone="primary" disabled={!plan || busy} onClick={() => plan && create(plan)}>{busy ? 'Creating…' : 'Create and edit'}</Button>
      </div>
    </div>
  );
}
