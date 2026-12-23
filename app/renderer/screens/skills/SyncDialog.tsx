import { useEffect, useState } from 'react';
import type { Destination } from '../../../../src/engine/agents.ts';
import type { ActionView, Plan } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Button, Dialog, PlanOps, Toggle, cx, errorText, runNow, tilde } from '../../ui/index.ts';
import { syncConfirm, syncGroups } from './sync.logic.ts';

/**
 * Links your skills into the agents that can't load them yet. Before anything is written: which agents, how many
 * skills each, and where (the paths behind a toggle). Pick the agents; the dialog closes into a toast with Undo.
 */
export function SyncDialog({ home, onApplied, onClose }: { home: string; onApplied: (a: ActionView) => void; onClose: () => void }) {
  const [plan, setPlan] = useState<Plan>();
  const [error, setError] = useState<string>();
  const [off, setOff] = useState<Destination[]>([]);
  const [paths, setPaths] = useState<Destination | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionView>();
  const api = bridge().api;
  useEffect(() => { api.planSync({}).then(setPlan, (e: unknown) => setError(errorText(e))); }, [api]);
  const { groups, left } = plan ? syncGroups(plan) : { groups: [], left: [] };
  const picked = groups.filter((g) => !off.includes(g.dest));
  const count = picked.reduce((n, g) => n + g.links.length, 0);
  const run = (go: () => Promise<ActionView>) => {
    setBusy(true);
    setError(undefined);
    go().then((a) => { onApplied(a); if (a.failed === 0) onClose(); else setResult(a); }, (e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog label="Let every agent load your skills" onClose={onClose}>
      <h2 className="text-lg font-semibold">Let every agent load your skills</h2>
      <p className="mt-1 text-sm text-fog">Some agents can't see some of your skills. Skiller adds a link in their skills folder to the copy you have. Nothing is copied or deleted.</p>
      {!plan && !error ? <p className="mt-4 text-sm text-grave">Looking…</p> : null}
      {result ? <div className="mt-4" data-testid="sync-result"><PlanOps ops={result.ops} results={result.results} home={home} /></div> : null}
      {!result && plan && groups.length === 0 ? <p className="mt-4 text-sm text-fog" data-testid="sync-nothing">Every agent already loads every skill it can.</p> : null}
      <ul className={cx('mt-4 space-y-2', result && 'hidden')} aria-label="Agents">
        {groups.map((g) => (
          <li key={g.dest} className="rounded-xl border border-line px-3 py-2" data-testid="sync-agent" data-dest={g.dest}>
            <div className="flex items-center gap-3">
              <Toggle on={!off.includes(g.dest)} onChange={(on) => setOff(on ? off.filter((d) => d !== g.dest) : [...off, g.dest])} testid={`sync-toggle-${g.dest}`}>
                <span className="font-medium text-bone">{g.label}</span>
                <span className="ml-2 text-xs text-fog">{g.links.length === 1 ? '1 skill' : `${g.links.length} skills`} · into {tilde(g.folder, home)}</span>
              </Toggle>
              <button type="button" className="no-drag ml-auto min-h-7 rounded-md px-2 text-xs text-grave hover:bg-ink hover:text-bone" aria-expanded={paths === g.dest} onClick={() => setPaths(paths === g.dest ? null : g.dest)}>
                {paths === g.dest ? 'Hide paths' : 'Paths'}
              </button>
            </div>
            {paths === g.dest ? (
              <ul className="selectable mt-2 space-y-0.5 font-mono text-[11px] break-all text-grave" data-testid="sync-paths">
                {g.links.map((l) => <li key={l.path}><span className="text-fog">{tilde(l.path, home)}</span> → {tilde(l.to, home)}</li>)}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
      {!result && left.length > 0 ? <div className="mt-3"><PlanOps ops={left} home={home} /></div> : null}
      {error ? <p role="alert" className="mt-3 text-sm font-medium text-blood-hot">{error}</p> : null}
      <div className="mt-5 flex items-center justify-end gap-3">
        <span className="mr-auto text-xs text-grave">Undo takes the links away.</span>
        <Button tone="ghost" onClick={onClose}>{result ? 'Close' : 'Cancel'}</Button>
        {result ? <Button disabled={busy} onClick={() => run(() => api.retryFailed(result.id))} data-testid="sync-retry">Retry failed</Button>
          : <Button tone="primary" disabled={!plan || count === 0 || busy} onClick={() => run(() => runNow(() => api.planSync({ dests: picked.map((g) => g.dest) })))} data-testid="sync-confirm">{busy ? 'Linking…' : syncConfirm(count)}</Button>}
      </div>
    </Dialog>
  );
}
