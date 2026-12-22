// Which of your agents load a skill, from the scan. Pure.
import type { Agent, ScanResult, Skill } from '../../../src/core/types.ts';

/** Each agent, and the folders it loads your skills from, its own first (src/engine/agents.ts). */
export const LOADERS = [
  { agent: 'claude-code', label: 'Claude Code', reads: ['claude-code'] },
  { agent: 'codex', label: 'Codex', reads: ['codex', 'shared'] },
  { agent: 'cursor', label: 'Cursor', reads: ['cursor', 'shared', 'claude-code', 'codex'] },
  { agent: 'antigravity', label: 'Antigravity', reads: ['antigravity'] },
] as const satisfies readonly { agent: Agent; label: string; reads: Agent[] }[];

const activeLoadersCache = new WeakMap<ScanResult['locations'], (typeof LOADERS)[number][]>();
/** The agents with a folder on this computer. */
export const agentsHere = (locations: ScanResult['locations']) => {
  const hit = activeLoadersCache.get(locations);
  if (hit) return hit;
  const active = LOADERS.filter((l) => locations.some((loc) => loc.agent === l.agent && loc.exists));
  activeLoadersCache.set(locations, active);
  return active;
};

export function loadedByActive(skill: Skill, active: readonly (typeof LOADERS)[number][]): string[] {
  const installs = skill.copies.flatMap((c) => c.installs);
  return active
    .filter((l) => installs.some((i) => (i.agent === l.agent && i.kind !== 'catalog') || (i.kind === 'user' && (l.reads as readonly Agent[]).includes(i.agent))))
    .map((l) => l.label);
}

/**
 * The agents on this Mac that load a skill, by name: an agent loads its own folder's copies (catalog entries aside), and your
 * (user) installs in the folders it also reads (src/engine/agents.ts). Agents with no folder on this Mac are left out.
 */
export function loadedBy(skill: Skill, locations: ScanResult['locations']): string[] {
  return loadedByActive(skill, agentsHere(locations));
}
