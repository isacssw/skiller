import { useState } from 'react';
import type { TeamProbe } from '../../../src/engine/types.ts';
import { bridge } from '../bridge.ts';
import { Button, Dialog, Eyebrow, Input, errorText, WORDS } from '../ui/index.ts';
import { connectProblem } from './team.logic.ts';

/**
 * Connect: the address and the code `skiller server pair` printed, then the three words to compare with the server's.
 * The code is sent only after you say they match. Nothing on this Mac is shared by connecting.
 */
export function ConnectDialog({ onClose, onPaired }: { onClose: () => void; onPaired: () => void }) {
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [probe, setProbe] = useState<TeamProbe>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const problem = connectProblem(address, code);

  const cont = () => {
    setBusy(true);
    setError(undefined);
    bridge().api.teamProbe({ address, code }).then(setProbe, (e: unknown) => setError(errorText(e))).finally(() => setBusy(false));
  };
  const pair = () => {
    if (!probe) return;
    setBusy(true);
    bridge().api.teamPair({ probeId: probe.probeId, code }).then((out) => {
      if (out.ok) { onPaired(); onClose(); return; }
      setProbe(undefined);
      setError(out.reason === 'wrong' ? `That code is wrong: ${out.triesLeft} ${out.triesLeft === 1 ? 'try' : 'tries'} left.`
        : out.reason === 'locked' ? 'Too many wrong codes. Run skiller server pair again for a new one.'
          : 'That code expired or was used. Run skiller server pair again for a new one.');
    }, (e: unknown) => setError(errorText(e))).finally(() => setBusy(false));
  };
  const close = () => { if (probe) void bridge().api.teamCancelProbe(probe.probeId); onClose(); };

  return (
    <Dialog label="Connect to a team" onClose={close}>
      <h2 className="mb-1 text-lg font-semibold">Connect to a team</h2>
      <p className="text-sm text-fog">On the server, run <code className="font-mono text-bone">skiller server pair --member &lt;you&gt;</code>. Connecting shares nothing from {WORDS.here}: a skill leaves it only when you share it.</p>
      {error ? <p role="alert" className="mt-3 text-sm font-medium text-blood-hot">{error}</p> : null}
      {!probe ? (
        <div className="mt-4 space-y-3">
          <label className="block text-xs font-medium text-fog">Address
            <Input aria-label="Server address" placeholder="team-server, 100.101.102.103:47830 or 127.0.0.1:47830" value={address} onChange={(e) => setAddress(e.target.value)} className="mt-1 w-full" />
          </label>
          <label className="block text-xs font-medium text-fog">Code
            <Input aria-label="Pairing code" placeholder="K7Q-4MX" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="mt-1 w-40 font-mono" />
          </label>
          <div className="flex justify-end gap-3">
            <Button tone="ghost" onClick={close}>Cancel</Button>
            <Button tone="primary" disabled={busy || problem !== null} title={problem ?? undefined} onClick={cont}>{busy ? 'Reaching it…' : 'Continue'}</Button>
          </div>
        </div>
      ) : (
        <div className="mt-4 space-y-3" data-testid="connect-words">
          <Eyebrow>{probe.team} at {probe.address} answered. Do these words match the server's?</Eyebrow>
          <p className="text-2xl font-semibold tracking-wide text-bone" data-testid="pair-words">{probe.words.join(' · ')}</p>
          <p className="text-xs text-fog">If they don't, another machine answered: Cancel, and nothing was sent.</p>
          <div className="flex justify-end gap-3">
            <Button tone="ghost" onClick={close}>They don't match</Button>
            <Button tone="primary" disabled={busy} onClick={pair}>{busy ? 'Pairing…' : 'They match'}</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
