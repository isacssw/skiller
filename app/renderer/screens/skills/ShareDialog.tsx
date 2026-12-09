import { useEffect, useState } from 'react';
import type { Role } from '../../../../src/engine/model.ts';
import type { SharePreview } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Button, Dialog, Eyebrow, TextArea, errorText, reviewLine, sentText, WORDS } from '../../ui/index.ts';

const size = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : bytes < 1_048_576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`);

/**
 * Share a private skill with the team: exactly which files leave this Mac (paths inside the skill, never your
 * folders), with warnings for anything that looks like a secret. Share sends exactly these files: as a proposal, or
 * published right away when you own the team.
 */
export function ShareDialog({ name, role, onClose, onShared }: { name: string; role: Role | undefined; onClose: () => void; onShared: (text: string) => void }) {
  const [view, setView] = useState<SharePreview>();
  const [error, setError] = useState<string>();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { bridge().api.sharePreview(name).then(setView, (e: unknown) => setError(errorText(e))); }, [name]);
  const send = () => {
    if (!view) return;
    setBusy(true);
    bridge().api.share({ name, note, revision: view.revision })
      .then((p) => onShared(sentText(p, view.team)), (e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog label={`Share ${name}`} onClose={onClose} wide>
      <h2 className="mb-1 text-lg font-semibold">Share {name}{view ? ` with ${view.team}` : ''}</h2>
      <p className="text-sm text-fog">These files leave {WORDS.here}, and nothing else. Links are never shared.{view ? ` ${reviewLine(role, view.team)}` : ''}</p>
      {error ? <p role="alert" className="mt-3 text-sm font-medium text-blood-hot">{error}</p> : null}
      {view ? (
        <div className="mt-4 space-y-4">
          <div>
            <Eyebrow>{view.files.length} {view.files.length === 1 ? 'file' : 'files'} · {size(view.totalBytes)}</Eyebrow>
            <ul className="space-y-1" aria-label={`Files that leave ${WORDS.here}`}>
              {view.files.map((f) => (
                <li key={f.path} className="rounded-xl border border-line px-3 py-1.5 text-xs" data-testid="share-file" data-warn={f.warnings.length > 0 ? 'yes' : 'no'}>
                  <span className="selectable font-mono font-medium text-bone">{f.path}</span> <span className="text-grave">{size(f.size)}</span>
                  {f.warnings.map((w) => <div key={w} className="font-medium text-blood-hot">⚠ {w}</div>)}
                </li>
              ))}
            </ul>
          </div>
          {view.warnings.some((w) => /^\d+ links?/.test(w)) ? <p className="text-xs text-fog">{view.warnings.find((w) => /^\d+ links?/.test(w))}</p> : null}
          <TextArea aria-label="Note" rows={2} placeholder="A note for the reviewer (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="w-full" />
          {view.blocked ? <p className="text-sm font-medium text-blood-hot" data-testid="share-blocked">{view.blocked}</p> : null}
        </div>
      ) : !error ? <p className="mt-3 text-sm text-fog">Listing the files…</p> : null}
      <div className="mt-5 flex justify-end gap-3">
        <Button tone="ghost" onClick={onClose}>Cancel</Button>
        <Button tone="primary" disabled={busy || !view || view.blocked !== null} onClick={send}>{busy ? 'Sharing…' : 'Share'}</Button>
      </div>
    </Dialog>
  );
}
