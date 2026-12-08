// ⌘K: jump to a screen, a skill or a workflow. Pure: the items and their ranking for a query.
import type { ScanResult } from '../../../src/core/types.ts';
import type { ToolSkillKind } from '../../../src/engine/types.ts';
import { shownSkill } from '../ui/tool-skills.logic.ts';
import { SCREENS, type Target } from './nav.logic.ts';

export type JumpItem = { id: string; kind: 'screen' | 'skill' | 'workflow'; label: string; detail: string; target: Target };

export const JUMP_MAX = 12;

/** Every place ⌘K can go: the screens, each skill shown (yours, and a tool's of a kind you turned on), and each workflow entry (a skill you installed). */
export function jumpItems(scan: ScanResult | undefined, toolKinds: readonly ToolSkillKind[] = []): JumpItem[] {
  const screens = SCREENS.map((s): JumpItem => ({ id: `screen:${s.id}`, kind: 'screen', label: s.label, detail: 'Screen', target: { screen: s.id } }));
  if (!scan) return screens;
  const skills = scan.skills.filter((s) => shownSkill(s, toolKinds)).map((s): JumpItem => ({
    id: `skill:${s.name}`, kind: 'skill', label: s.name, detail: 'Skill',
    target: { screen: 'skills', focus: { label: s.name, names: [s.name], select: s.name } },
  }));
  const workflows = scan.skills
    .filter((s) => s.copies.some((c) => c.installs.some((i) => i.kind === 'user')))
    .map((s): JumpItem => ({ id: `workflow:${s.name}`, kind: 'workflow', label: s.name, detail: 'Workflow', target: { screen: 'workflows', entry: s.name } }));
  return [...screens, ...skills, ...workflows];
}

/** Items matching `query`, best first: an exact name, then a prefix, then a word start, then anywhere. Screens first on ties. */
export function rankJump(items: JumpItem[], query: string): JumpItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.filter((i) => i.kind === 'screen');
  const score = (label: string): number => {
    const l = label.toLowerCase();
    if (l === q) return 0;
    if (l.startsWith(q)) return 1;
    if (l.split(/[-_\s]/).some((w) => w.startsWith(q))) return 2;
    return l.includes(q) ? 3 : -1;
  };
  const order = { screen: 0, skill: 1, workflow: 2 } as const;
  return items
    .map((item) => ({ item, s: score(item.label) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || order[a.item.kind] - order[b.item.kind] || a.item.label.localeCompare(b.item.label))
    .slice(0, JUMP_MAX)
    .map((x) => x.item);
}
