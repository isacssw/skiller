// ⌘K: jump to a screen, a view (Deep checks, Maps, Inbox) or a skill. Pure: the items and their ranking for a query.
import type { ScanResult } from '../../../src/core/types.ts';
import type { ToolSkillKind } from '../../../src/engine/types.ts';
import { shownSkill } from '../ui/tool-skills.logic.ts';
import { SCREENS, type Target } from './nav.logic.ts';

export type JumpItem = { id: string; kind: 'screen' | 'view' | 'skill'; label: string; detail: string; target: Target };

export const JUMP_MAX = 12;

/** Every place ⌘K can go: the screens, and each skill shown (yours, and a tool's of a kind you turned on). */
export function jumpItems(scan: ScanResult | undefined, toolKinds: readonly ToolSkillKind[] = []): JumpItem[] {
  const screens = SCREENS.map((s): JumpItem => ({ id: `screen:${s.id}`, kind: 'screen', label: s.label, detail: 'Screen', target: { screen: s.id } }));
  // The views a skill opens, for when you know where you're going: typed, never listed on an empty query.
  const views: JumpItem[] = [
    { id: 'view:evals', kind: 'view', label: 'Deep checks', detail: 'All suites and runs', target: { screen: 'evals' } },
    { id: 'view:workflows', kind: 'view', label: 'Maps', detail: 'Skills that call other skills', target: { screen: 'workflows' } },
    { id: 'view:inbox', kind: 'view', label: 'Inbox', detail: 'What needs you', target: { screen: 'inbox' } },
  ];
  if (!scan) return [...screens, ...views];
  const skills = scan.skills.filter((s) => shownSkill(s, toolKinds)).map((s): JumpItem => ({
    id: `skill:${s.name}`, kind: 'skill', label: s.name, detail: 'Skill',
    target: { screen: 'skills', focus: { label: s.name, names: [s.name], select: s.name } },
  }));
  return [...screens, ...views, ...skills];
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
  const order = { screen: 0, view: 1, skill: 2 } as const;
  return items
    .map((item) => ({ item, s: score(item.label) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || order[a.item.kind] - order[b.item.kind] || a.item.label.localeCompare(b.item.label))
    .slice(0, JUMP_MAX)
    .map((x) => x.item);
}
