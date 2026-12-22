// Skill records from a scan: each skill you installed yourself becomes one private record.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Agent, Copy, ScanResult, Skill } from '../core/types.ts';
import type { Provenance, SkillRecord } from './model.ts';
import type { Lock } from './store.ts';
import type { SkillLoading } from './types.ts';

/** A copy whose files are yours, not an agent's built-in one (claude.ai sync, a plugin, an agent's system skills). */
export const isYourCopy = (copy: Copy): boolean => !copy.builtIn;

/** A skill of yours: not built into an agent. */
export const isYours = (skill: Skill): boolean => !skill.builtIn;

const flagged = (copy: Copy): boolean => /^true(?:\s+#.*)?$/i.test(copy.frontmatter['disable-model-invocation']?.trim() ?? '');

/** Codex's own switch: `policy: allow_implicit_invocation: false` in the skill's agents/openai.yaml. */
function codexOff(copy: Copy): boolean {
  let text: string;
  try { text = readFileSync(join(copy.realPath, 'agents/openai.yaml'), 'utf8'); } catch { return false; }
  let inPolicy = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line) && !line.startsWith('#')) inPolicy = /^policy\s*:/.test(line);
    if (inPolicy && /^[^#]*\ballow_implicit_invocation\s*:\s*false\b/i.test(line)) return true;
  }
  return false;
}

/**
 * Whether an agent may load it by itself. Claude Code and Cursor read `disable-model-invocation: true` and know nothing
 * of Codex's switch; Codex lists a skill with that line all the same, and reads only its own. With no `agent`: `asked`
 * when you wrote the line, or when only Codex has the skill and its switch is off.
 */
export function loadingOf(skill: Skill, agent?: Agent): SkillLoading {
  const has = (copy: Copy, a: Agent): boolean => copy.installs.some((i) => i.kind !== 'catalog' && (i.agent === a || (i.agent === 'shared' && a === 'codex')));
  const copy = (agent && skill.copies.find((c) => has(c, agent))) ?? skill.copies.find(isYourCopy) ?? skill.copies[0];
  if (!copy) return 'automatic';
  if (agent) return (agent === 'codex' ? codexOff(copy) : flagged(copy)) ? 'asked' : 'automatic';
  const onlyCodex = skill.copies.every((c) => c.installs.every((i) => i.kind === 'catalog' || i.agent === 'codex' || i.agent === 'shared'));
  return flagged(copy) || (onlyCodex && codexOff(copy)) ? 'asked' : 'automatic';
}

function provenance(skill: Skill, lock: Lock): Provenance {
  const entry = lock[skill.name];
  if (entry) return entry.provenance;
  const source = skill.source;
  if (source?.kind === 'plugin') return { kind: 'plugin', name: skill.copies[0]?.lineage ?? skill.name };
  if (source?.url) return { kind: 'github', url: source.url, ...(source.commit ? { commit: source.commit } : {}), ...(source.skillPath ? { path: source.skillPath } : {}) };
  return { kind: 'local' };
}

/** Your skills as private records. The revision is the folder hash of the copy your agents load first. */
function localRecords(scan: ScanResult, lock: Lock): SkillRecord[] {
  return scan.skills.filter(isYours).map((skill) => {
    const copy = skill.copies.find(isYourCopy) ?? skill.copies[0];
    return {
      id: `local:${skill.name}`,
      scope: 'private',
      owner: null,
      name: skill.name,
      description: skill.description,
      provenance: provenance(skill, lock),
      revision: copy?.hash ?? '',
    };
  });
}

/** Your private records, then the team's (from the last sync). Skiller's lock says where a skill it installed came from. */
export function allRecords(scan: ScanResult, team: SkillRecord[], lock: Lock = {}): SkillRecord[] {
  return [...localRecords(scan, lock), ...team];
}
