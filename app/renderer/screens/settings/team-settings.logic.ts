// Settings › Team in words: the status line, and what you may change for each member. Pure.
import type { TeamMemberView } from '../../../../src/engine/model.ts';
import type { TeamView } from '../../../../src/engine/types.ts';

/** How to set up `skiller server`, on GitHub: someone using the installed app has no checkout to read it in. */
export const SERVER_DOCS_URL = 'https://github.com/isacssw/skiller/blob/main/docs/server.md';

/** "acme · up · you are Ana, owner · synced 3m ago" */
export function teamStatusLine(team: TeamView, ago: (iso: string | null) => string): string {
  const s = team.status;
  if (s.state === 'unpaired') return 'Not connected to a team.';
  const who = team.me ? ` · you are ${team.me.name}, ${team.me.role}` : '';
  const word = s.state === 'not-paired' ? 'not paired' : s.state === 'mismatch' ? 'other version' : s.state;
  return `${s.team} at ${s.address} · ${word}${who} · synced ${ago(s.syncedAt)}`;
}

/** For one member: whether you may change their role, and their eval access, each with the reason when not. */
export function memberControls(m: TeamMemberView, team: TeamView): { role: string | null; evals: string | null; allowed: boolean } {
  const off = team.offline;
  const role = off ?? team.can?.manage ?? (m.role === 'owner' ? 'The owner stays the owner.' : m.id === team.me?.id ? 'You can\'t change your own role.' : null);
  const allowed = team.settings?.evalRunners.includes(m.id) ?? false;
  const evals = off ?? team.can?.allowEvals ?? (m.role !== 'member' ? 'Owners and admins run team deep checks already.' : null);
  return { role, evals, allowed };
}

/** The team skills you may stop sharing: yours, or every one as the owner. */
export const stoppable = (team: TeamView): string[] =>
  team.skills.filter((s) => s.sharedByYou || team.me?.role === 'owner').map((s) => s.name);
