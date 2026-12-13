import type { ScanResult } from '../../../src/core/types.ts';
import type { ToolSkillKind } from '../../../src/engine/types.ts';
import { shownSkill } from '../ui/tool-skills.logic.ts';
import { SCREENS, type Target } from './nav.logic.ts';

export type JumpItem = { id: string; kind: 'screen' | 'view' | 'skill'; label: string; detail: string; target: Target };

export const JUMP_MAX = 12;

/** Every place ⌘K can go: the screens, and each skill shown (yours, and a tool's of a kind you turned on). */
export function jumpItems(scan: ScanResult | undefined, toolKinds: readonly ToolSkillKind[] = [], paired = false): JumpItem[] {
  const screens = SCREENS.map((s): JumpItem => ({ id: `screen:${s.id}`, kind: 'screen', label: s.label, detail: 'Screen', target: { screen: s.id } }));
  if (paired) screens.push({ id: 'view:inbox', kind: 'view', label: 'Inbox', detail: 'What needs you', target: { screen: 'inbox' } });
  if (!scan) return screens;
  const skills = scan.skills.filter((s) => shownSkill(s, toolKinds)).map((s): JumpItem => ({
    id: `skill:${s.name}`, kind: 'skill', label: s.name, detail: 'Skill',
    target: { screen: 'skills', focus: { label: s.name, names: [s.name], select: s.name } },
  }));
  return [...screens, ...skills];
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

/** The letters of `label` that `query` matched, as rankJump found them: [start, end), or null for none. */
export function jumpMatch(label: string, query: string): [number, number] | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const l = label.toLowerCase();
  if (l.startsWith(q)) return [0, q.length];
  let at = 0;
  for (const word of l.split(/([-_\s])/)) {
    if (!/^[-_\s]$/.test(word) && word.startsWith(q)) return [at, at + q.length];
    at += word.length;
  }
  const i = l.indexOf(q);
  return i < 0 ? null : [i, i + q.length];
}

export type JumpGroup = { title: string; items: { item: JumpItem; index: number }[] };

/** Results in titled groups (places, then skills, in the order their best hit ranked), each item keeping its index. */
export function jumpGroups(results: JumpItem[]): JumpGroup[] {
  const title = (i: JumpItem) => (i.kind === 'skill' ? 'Skills' : 'Go to');
  const groups: JumpGroup[] = [];
  results.forEach((item, index) => {
    const t = title(item);
    const g = groups.find((x) => x.title === t) ?? (groups.push({ title: t, items: [] }), groups.at(-1));
    g?.items.push({ item, index });
  });
  return groups;
}
