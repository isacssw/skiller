// Sync, said plainly: the links a sync would add, grouped per agent, so you pick agents before anything is written.
// Pure, so tests import it.
import type { Destination } from '../../../../src/engine/agents.ts';
import type { AgentCoverage, Plan, PlannedOp } from '../../../../src/engine/types.ts';

export type SyncGroup = { dest: Destination; label: string; folder: string; links: { skill: string; path: string; to: string }[] };

/** The links a sync plan adds, one group per agent, in plan order; what it leaves alone is counted apart. */
export function syncGroups(plan: Pick<Plan, 'ops'>): { groups: SyncGroup[]; left: PlannedOp[] } {
  const groups = new Map<Destination, SyncGroup>();
  const left: PlannedOp[] = [];
  for (const op of plan.ops) {
    if (op.kind !== 'link' || op.effect?.type !== 'install') { left.push(op); continue; }
    const dest = op.effect.dest;
    const g = groups.get(dest) ?? { dest, label: op.target, folder: op.path.slice(0, op.path.lastIndexOf('/')), links: [] };
    g.links.push({ skill: op.skill, path: op.path, to: op.to });
    groups.set(dest, g);
  }
  return { groups: [...groups.values()], left };
}

/** The button on Skills: which agents miss how many of your skills, "Add 2 skills to Codex"; null when none does. */
export function syncButton(agents: readonly Pick<AgentCoverage, 'label' | 'missing'>[]): string | null {
  const short = agents.filter((a) => a.missing.length > 0);
  const n = new Set(short.flatMap((a) => a.missing)).size;
  return n === 0 ? null : `Add ${n} skill${n === 1 ? '' : 's'} to ${short.length === 1 ? short[0]?.label ?? '' : `${short.length} agents`}`;
}

/** The confirm button: how many links for the agents picked. */
export const syncConfirm = (n: number): string => (n === 0 ? 'Pick an agent' : `Add ${n} link${n === 1 ? '' : 's'}`);
