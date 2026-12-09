// Team rows in Skills, in words: what the team has, what is here, and which actions you have, with the reason when
// one is off. Pure. The server checks every write again; these are the same reasons it gives.
import type { TeamSkillRow, TeamView } from '../../../../src/engine/types.ts';
import type { Scope } from './skills.logic.ts';
import { MAC, type PlatformWords } from '../../ui/platform.logic.ts';

export type TeamAction = 'get' | 'update' | 'suggest' | 'undo' | 'stop';

/** The row's badge and its local line: AVAILABLE, INSTALLED v3, UPDATE v4, SHARED BY YOU, PRIVATE FORK. */
export function teamBadge(r: TeamSkillRow, w: PlatformWords = MAC): { badge: string; tone: 'blood' | 'handle' | 'outline'; here: string } {
  switch (r.local.state) {
    case 'available': return { badge: 'AVAILABLE', tone: 'outline', here: `not on ${w.here}` };
    case 'installed': return { badge: `INSTALLED v${r.local.version}`, tone: 'handle', here: r.local.edits ? `v${r.local.version} here, with local edits` : `v${r.local.version} here` };
    case 'update': return { badge: `UPDATE v${r.version}`, tone: 'blood', here: `v${r.local.version} here${r.local.edits ? ', with local edits' : ''}` };
    case 'yours':
      if (r.local.forked) return { badge: 'PRIVATE FORK', tone: 'outline', here: 'your fork: it no longer follows the team' };
      return { badge: r.sharedByYou ? 'SHARED BY YOU' : 'YOURS', tone: 'handle', here: r.local.same ? `your copy is v${r.version}` : 'your copy differs from the team version' };
  }
}

/** Every action on a team row, each with null (go) or why it is off. Actions that don't apply are left out. */
export function teamActions(r: TeamSkillRow, team: Pick<TeamView, 'offline' | 'can' | 'me'>): { action: TeamAction; label: string; off: string | null }[] {
  const out: { action: TeamAction; label: string; off: string | null }[] = [];
  const off = team.offline;
  const write = off ?? team.can?.share ?? null;
  if (r.local.state === 'available') out.push({ action: 'get', label: 'Get a copy', off });
  if (r.local.state === 'update') out.push({ action: 'update', label: 'Diff & update', off: null });
  const changed = (r.local.state === 'installed' || r.local.state === 'update') ? r.local.edits : r.local.state === 'yours' && !r.local.same && !r.local.forked;
  if (changed) out.push({ action: 'suggest', label: 'Suggest change', off: write });
  if (r.version > 1) out.push({ action: 'undo', label: `Undo to v${r.version - 1}`, off: write });
  if (r.sharedByYou || team.me?.role === 'owner') out.push({ action: 'stop', label: 'Stop sharing', off });
  return out;
}

/** The team rows Skills lists: none in Private; in All and Team, every team skill matching the search. */
export const teamRowsFor = (team: TeamView | undefined, scope: Scope, query: string): TeamSkillRow[] => {
  if (!team || scope === 'private') return [];
  const q = query.trim().toLowerCase();
  return team.skills.filter((r) => !q || r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q));
};

/** Why Share is off in the drawer before any preview: not connected, offline, your role, already on the team. */
export function shareOff(name: string, team: TeamView | undefined): string | null {
  if (!team || team.status.state === 'unpaired') return 'Connect to a team first, from the Team tile.';
  if (team.offline) return team.offline;
  if (team.can?.share) return team.can.share;
  if (team.skills.some((s) => s.name === name)) return `${team.status.team} already has ${name}: suggest a change from its team row.`;
  return null;
}
