// Team evals in words: why Run on the server is off, and which of your suites can become a team suite. Pure.
import type { EvalsView, TeamView } from '../../../../src/engine/types.ts';

/** Why Run on <team> is off (offline, the agent kind, your role), or null. The server says the same. */
export function teamRunOff(team: TeamView): string | null {
  return team.offline ?? team.can?.runEvals ?? null;
}

/** The team's eval agent in words: "a subscription login (Claude): only the owner runs team deep checks". */
export function agentLine(team: TeamView): string {
  const s = team.settings;
  if (!s) return '';
  const label = s.agentLabel ? ` (${s.agentLabel})` : '';
  return s.agentKind === 'api-key'
    ? `The team's agent runs on an API key${label}: the owner and admins run team deep checks, and may allow others.`
    : `The team's eval agent runs on a subscription login${label}${s.agentKind === null ? ', as its kind isn\'t set' : ''}: only the owner runs team deep checks.`;
}

/** Your approved suites whose skills are all on the team and that the team doesn't have yet: they can be proposed. */
export function proposable(local: EvalsView | undefined, team: TeamView): { id: string; title: string }[] {
  if (!local || team.can?.share) return [];
  const teamSkills = new Set(team.skills.map((s) => s.name));
  const onTeam = new Set(team.evals?.suites.map((s) => s.id) ?? []);
  return local.suites
    .filter((s) => s.status === 'approved' && s.skills.length > 0 && s.skills.every((n) => teamSkills.has(n)) && !onTeam.has(s.id))
    .map((s) => ({ id: s.id, title: s.title }));
}
