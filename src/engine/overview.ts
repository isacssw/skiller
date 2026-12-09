// The Overview (plan section 3a), computed from a scan and the team store. Pure: no disk, no clock.
import type { ScanResult, Skill } from '../core/types.ts';
import { isYourCopy, isYours } from './records.ts';
import type { SkillRecord } from './model.ts';
import { AGENTS } from './agents.ts';
import type { AgentCoverage, EvalsSummary, NeedRow, Overview, TeamStatus } from './types.ts';

/** The Overview's team part: the team's records, who you are, the Team tile, the Inbox count, updates to apply. */
export type TeamOverview = { records: SkillRecord[]; member: string | null; status: TeamStatus; inbox: number; updates: NeedRow[] };

export const NEEDS_YOU_MAX = 5;

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Copies of `skill` that differ in content: the versions a drifted skill has. */
const versions = (skill: Skill): number => new Set(skill.copies.map((c) => c.hash)).size;
const lineages = (skill: Skill): number => new Set(skill.copies.map((c) => c.lineage)).size;

/**
 * Builds the Overview. `team` is the team as last synced: its records, who you are (to tell your shared skills from
 * the rest), the Inbox count and updates. A clash you chose to keep (`keptClashes`) no longer needs you. `evals` is
 * what the evals say: evidence per skill, failing and errored runs, the workflows' scores.
 */
export function buildOverview(scan: ScanResult, team: TeamOverview | null, keptClashes: string[] = [], evals: EvalsSummary | null = null): Overview {
  const yours = scan.skills.filter(isYours);
  const teamSkills = team?.records ?? [];
  const member = team?.member ?? null;
  const sharedByYou = teamSkills.filter((r) => member !== null && r.owner === member);
  // A copy of a team skill here (Get a copy, or the one you shared) counts once, as the team's.
  const teamNames = new Set(teamSkills.map((r) => r.name));
  const priv = yours.filter((s) => !teamNames.has(s.name)).length;
  const total = priv + teamSkills.length;

  const agents: AgentCoverage[] = AGENTS
    .filter((a) => scan.locations.some((l) => l.agent === a.agent && l.exists))
    .map((a) => {
      // Only your own copies count: Codex's built-in skill-creator is not the claude.ai one you installed.
      const missing = yours.filter((s) => !s.copies.some((c) => isYourCopy(c) && c.installs.some(a.loads))).map((s) => s.name);
      return { agent: a.agent, label: a.label, reads: a.reads, state: 'in-use', loadable: yours.length - missing.length, total: yours.length, missing };
    });
  const checked = agents.filter((a) => a.state === 'in-use');
  const gaps = new Set(checked.flatMap((a) => a.missing));
  const loadable = checked.length === 0 ? 0 : yours.length - gaps.size;

  // Evidence per skill of yours. Missing evidence is untested, which is not bad health.
  const states = new Map((evals?.evidence ?? []).map((e) => [e.skill, e.state]));
  const count = (state: string): number => yours.filter((s) => states.get(s.name) === state).length;
  const pass = count('pass');
  const fail = count('fail');
  const stale = count('stale');
  const tested = pass + fail + stale;
  const untested = total - tested;

  const all: NeedRow[] = [
    ...(evals?.needs ?? []),
    ...yours.filter((s) => s.drift).map((s): NeedRow => ({ kind: 'drift', skill: s.name, text: `${versions(s)} versions on disk` })),
    ...yours.filter((s) => s.clash && !s.drift && !keptClashes.includes(s.name)).map((s): NeedRow => ({ kind: 'clash', skill: s.name, text: `${lineages(s)} different skills share this name` })),
    ...(team && team.inbox > 0 ? [{ kind: 'inbox', count: team.inbox, text: `${team.inbox} waiting in the Inbox` } satisfies NeedRow] : []),
    ...(team?.updates ?? []),
    ...(untested > 0 ? [{ kind: 'untested', count: untested, text: `${plural(untested, 'skill has', 'skills have')} no deep check yet` } satisfies NeedRow] : []),
  ];

  return {
    home: scan.home,
    scannedAt: scan.scannedAt,
    folders: { checked: scan.locations.length, found: scan.locations.filter((l) => l.exists).length },
    skills: { total, private: priv, shared: sharedByYou.length, team: teamSkills.length - sharedByYou.length },
    evidence: { tested, pass, fail, stale, untested, suites: evals?.suites ?? 0, models: evals?.models ?? [] },
    reach: { loadable, total: yours.length, agents },
    needsYou: { rows: all.slice(0, NEEDS_YOU_MAX), more: Math.max(0, all.length - NEEDS_YOU_MAX), urgent: all.filter((r) => r.kind !== 'untested').length },
    inbox: team?.inbox ?? 0,
    workflows: evals?.workflows ?? [],
    team: team?.status ?? { state: 'unpaired' },
  };
}
