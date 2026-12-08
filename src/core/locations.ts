import type { Agent, InstallKind } from './types.ts';

/**
 * Where agents keep skills, relative to the home folder. `depth` is how deep below `path` a SKILL.md may sit:
 * 1 for a flat skills folder, more for plugin caches that nest skills under plugin and version folders.
 */
export type Location = { path: string; agent: Agent; kind: InstallKind; depth: number };

export const LOCATIONS: readonly Location[] = [
  { path: '.agents/skills', agent: 'shared', kind: 'user', depth: 1 },
  { path: '.claude/skills', agent: 'claude-code', kind: 'user', depth: 1 },
  { path: '.claude/skills/synced', agent: 'claude-code', kind: 'synced', depth: 6 },
  { path: '.claude/plugins/cache', agent: 'claude-code', kind: 'plugin', depth: 8 },
  { path: '.claude/plugins/synced', agent: 'claude-code', kind: 'plugin', depth: 8 },
  { path: '.claude/plugins/marketplaces', agent: 'claude-code', kind: 'catalog', depth: 8 },
  { path: '.codex/skills', agent: 'codex', kind: 'user', depth: 1 },
  { path: '.codex/skills/.system', agent: 'codex', kind: 'system', depth: 1 },
  { path: '.codex/plugins/cache', agent: 'codex', kind: 'plugin', depth: 8 },
  { path: '.codex/vendor_imports/skills', agent: 'codex', kind: 'catalog', depth: 8 },
  { path: '.cursor/skills', agent: 'cursor', kind: 'user', depth: 1 },
  { path: '.cursor/skills-cursor', agent: 'cursor', kind: 'system', depth: 1 },
  { path: '.cursor/plugins/cache', agent: 'cursor', kind: 'plugin', depth: 8 },
  { path: '.cursor/plugins/local', agent: 'cursor', kind: 'plugin', depth: 8 },
  { path: '.cursor/plugins/marketplaces', agent: 'cursor', kind: 'catalog', depth: 8 },
  // Antigravity: your skills in ~/.gemini/config/skills, plugins beside them, and each app's (IDE, CLI) own built-ins.
  { path: '.gemini/config/skills', agent: 'antigravity', kind: 'user', depth: 1 },
  { path: '.gemini/config/plugins', agent: 'antigravity', kind: 'plugin', depth: 8 },
  { path: '.gemini/antigravity/builtin/skills', agent: 'antigravity', kind: 'system', depth: 1 },
  { path: '.gemini/antigravity-cli/builtin/skills', agent: 'antigravity', kind: 'system', depth: 1 },
  { path: '.gemini/antigravity-ide/builtin/skills', agent: 'antigravity', kind: 'system', depth: 1 },
];

/** Folders that hold half-unpacked or deleted copies. Scanning them would report false drift. */
export const SKIP_DIRS: ReadonlySet<string> = new Set(['.git', '.trash', '.staging', '.tmp', 'node_modules']);
