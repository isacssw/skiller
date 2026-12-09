// The footer Team tile and the Connect flow, in words. Pure.
import type { TeamStatus } from '../../../src/engine/types.ts';

/** "just now", "14m", "3h", "2d": how long ago `iso` was. */
function ago(iso: string | null, now: Date): string {
  if (!iso) return 'never';
  const m = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000));
  if (m < 1) return 'just now';
  return m < 60 ? `${m}m ago` : m < 60 * 24 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
}

export type TeamTileView = {
  /** up: blood dot; off: hollow; none: the handle's grey. */
  dot: 'up' | 'off' | 'none';
  label: string;
  detail: string;
  /** What a click does: Connect, Retry (offline) or Pair again (refused). Up opens Settings › Team. */
  action: 'connect' | 'retry' | 'pair' | 'settings';
};

/** The tile: `Connect`; `acme · up`; `acme · offline · synced 14m ago`; `acme · not paired`. */
export function teamTile(status: TeamStatus, now: Date): TeamTileView {
  switch (status.state) {
    case 'unpaired': return { dot: 'none', label: 'Team', detail: 'Connect', action: 'connect' };
    case 'up': return { dot: 'up', label: status.team, detail: 'up', action: 'settings' };
    case 'connecting': return { dot: 'off', label: status.team, detail: 'connecting…', action: 'settings' };
    case 'offline': return { dot: 'off', label: status.team, detail: `offline · synced ${ago(status.syncedAt, now)}`, action: 'retry' };
    case 'mismatch': return { dot: 'off', label: status.team, detail: 'other version', action: 'settings' };
    case 'not-paired': return { dot: 'off', label: status.team, detail: 'not paired', action: 'pair' };
  }
}

/** What Connect checks before it asks the server anything: an address and a 6-character code. */
export function connectProblem(address: string, code: string): string | null {
  if (!address.trim()) return 'Type the server\'s address, as skiller server pair printed it.';
  if (code.replace(/[\s-]/g, '').length !== 6) return 'The code is the 6 characters skiller server pair printed, like K7Q-4MX.';
  return null;
}
