// Skills that came with a tool (a plugin, the tool itself, claude.ai's sync, a catalog) rather than from you. Skiller
// shows only yours unless you turn a kind on in Settings › Folders; then they show read-only, marked as a tool's.
import type { InstallKind, Skill } from '../../../src/core/types.ts';
import type { ToolSkillKind } from '../../../src/engine/types.ts';

/** The kinds of tool skill, in the order Settings lists them. */
export const TOOL_KINDS: readonly ToolSkillKind[] = ['plugin', 'system', 'synced', 'catalog'];

/** In words a newcomer reads, by folder kind. */
export const KIND_WORDS: Record<InstallKind, string> = {
  user: 'yours', plugin: 'plugin', system: 'built into the tool', synced: 'synced from claude.ai', catalog: 'catalog, not loaded',
};

/** The kinds of tool folder a built-in skill sits in. Empty for your own skill. */
export const toolKindsOf = (s: Pick<Skill, 'builtIn' | 'copies'>): ToolSkillKind[] =>
  s.builtIn ? [...new Set(s.copies.flatMap((c) => c.installs.map((i) => i.kind)).filter((k): k is ToolSkillKind => k !== 'user'))] : [];

/** Whether a skill shows: yours always; a tool's only when one of its kinds is turned on. */
export const shownSkill = (s: Pick<Skill, 'builtIn' | 'copies'>, kinds: readonly ToolSkillKind[]): boolean =>
  !s.builtIn || toolKindsOf(s).some((k) => kinds.includes(k));
