// Skill records from a scan: each skill you installed yourself becomes one private record.
import type { Copy, ScanResult, Skill } from '../core/types.ts';
import type { Provenance, SkillRecord } from './model.ts';
import type { Lock } from './store.ts';
import type { SkillLoading } from './types.ts';

/** A copy whose files are yours, not an agent's built-in one (claude.ai sync, a plugin, an agent's system skills). */
export const isYourCopy = (copy: Copy): boolean => !copy.builtIn;

/** A skill of yours: not built into an agent. */
export const isYours = (skill: Skill): boolean => !skill.builtIn;

/** `disable-model-invocation: true` keeps an agent from loading it by itself: it loads when you name it, or another skill calls it. */
export const loadingOf = (skill: Skill): SkillLoading =>
  (skill.copies.find(isYourCopy) ?? skill.copies[0])?.frontmatter['disable-model-invocation']?.trim() === 'true' ? 'asked' : 'automatic';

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
