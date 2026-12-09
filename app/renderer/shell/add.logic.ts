// The Add sheet's choices. Pure: which skills start ticked, what goes to planAdd, and the name rule.
import type { Destination } from '../../../src/engine/agents.ts';
import type { FetchResult } from '../../../src/engine/types.ts';

export type Pick = { on: boolean; as: string };

/** The four places a skill can be installed for, in the order the sheet shows them. */
export const ADD_DESTS: { dest: Destination; label: string }[] = [
  { dest: 'shared', label: '~/.agents' },
  { dest: 'claude-code', label: 'Claude Code' },
  { dest: 'codex', label: 'Codex' },
  { dest: 'cursor', label: 'Cursor' },
];

export const isSkillName = (name: string): boolean => /^[a-z0-9][a-z0-9-]{0,63}$/.test(name);

/**
 * You pick what to install: a repository of one skill starts with it ticked, one of many with none (you came for one
 * or two, not twenty). A name you already have is never ticked, so yours stays.
 */
export function defaultTicks(f: FetchResult): Record<string, Pick> {
  const repo = f.display.split('/')[1] ?? 'new';
  const one = f.skills.length === 1;
  return Object.fromEntries(f.skills.map((s) => [s.name, { on: one && s.problem === null && s.clash === null, as: s.clash ? `${s.name}-${repo}` : '' }]));
}

/** The ticked skills for planAdd; a clash goes under its new name. */
export function addPicks(f: FetchResult, picks: Record<string, Pick>): { name: string; as?: string }[] {
  return f.skills.flatMap((s) => {
    const p = picks[s.name];
    if (!p?.on) return [];
    return [s.clash ? { name: s.name, as: p.as.trim() } : { name: s.name }];
  });
}
