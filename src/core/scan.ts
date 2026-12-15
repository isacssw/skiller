import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { createActiveCheck } from './active.ts';
import { parseFrontmatter } from './frontmatter.ts';
import { hashFolder } from './hash.ts';
import { LOCATIONS, SKIP_DIRS, type Location } from './locations.ts';
import { createGitLookup, readClaudePlugins, readSkillLock, webUrl } from './provenance.ts';
import type { Copy, Install, LocationReport, ScanResult, Skill, Source } from './types.ts';

/** Every folder under `loc` that holds a SKILL.md, as it appears in the agent's folder (before resolving links). */
function findSkillDirs(root: string, loc: Location): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const child = join(dir, entry.name);
      // Top-level links are how skills get installed. Deeper links in plugin caches are not followed, to avoid loops.
      const isDir = entry.isDirectory() || (entry.isSymbolicLink() && depth === 1 && isDirectory(child));
      if (!isDir) continue;
      if (existsSync(join(child, 'SKILL.md'))) found.push(child);
      else if (depth < loc.depth) walk(child, depth + 1);
    }
  };
  walk(root, 1);
  return found;
}

/** macOS privacy or file permissions can hide a folder that is there: it lists as a folder but can't be read. */
function isReadable(path: string): boolean {
  try {
    readdirSync(path);
    return true;
  } catch {
    return false;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Reads every skill location under `home` and groups what it finds into skills. Read-only: it never writes
 * under `home`. Folders an agent does not load (see `createActiveCheck`) are counted per location, not listed,
 * unless one of your own installs links to them.
 */
export function scan(home: string): ScanResult {
  const copies = new Map<string, Copy>();
  const locations: LocationReport[] = [];
  const gitLookup = createGitLookup();
  const inactive = createActiveCheck(home);
  const builtInRoots = LOCATIONS.flatMap((l) => (l.kind === 'user' || l.agent === 'shared' ? [] : [{ root: realOrSelf(join(home, l.path)) + sep, agent: l.agent }]))
    .sort((a, b) => b.root.length - a.root.length);

  for (const loc of LOCATIONS) {
    const root = join(home, loc.path);
    const exists = isDirectory(root);
    const denied = exists && !isReadable(root);
    const dirs = exists ? findSkillDirs(root, loc) : [];
    const live = dirs.filter((dir) => loc.kind === 'user' || inactive(loc, dir) === null);
    locations.push({ path: root, agent: loc.agent, kind: loc.kind, exists, skills: live.length, notLoaded: dirs.length - live.length, ...(denied ? { denied: true as const } : {}) });
    for (const dir of live) {
      let realPath: string;
      try {
        realPath = realpathSync(dir);
      } catch {
        continue;
      }
      const install: Install = { path: dir, agent: loc.agent, kind: loc.kind, via: lstatSync(dir).isSymbolicLink() ? 'symlink' : 'folder' };
      let copy = copies.get(realPath);
      if (!copy) {
        const text = readFileSync(join(realPath, 'SKILL.md'), 'utf8');
        const { hash, modifiedAt } = hashFolder(realPath);
        copy = { realPath, hash, modifiedAt, frontmatter: parseFrontmatter(text), lineage: '', installs: [] };
        const builtIn = builtInRoots.find((r) => realPath.startsWith(r.root))?.agent;
        if (builtIn) copy.builtIn = builtIn;
        const repo = gitLookup(realPath);
        if (repo) copy.repo = repo;
        copies.set(realPath, copy);
      }
      copy.installs.push(install);
    }
  }

  // A folder inside an agent's own folder is that agent's only while the agent loads it from there. One that only your
  // own installs link to (a signed-out account's claude.ai sync you linked into Codex, say) is yours.
  for (const copy of copies.values()) {
    if (copy.builtIn && copy.installs.every((i) => i.kind === 'user')) delete copy.builtIn;
  }
  return { home, scannedAt: new Date().toISOString(), locations, skills: group([...copies.values()], home) };
}

const KIND_RANK: Record<Install['kind'], number> = { user: 0, synced: 1, plugin: 2, system: 3, catalog: 4 };

function rank(copy: Copy): number {
  return Math.min(...copy.installs.map((i) => KIND_RANK[i.kind]));
}

/**
 * Groups copies into skills: yours by frontmatter `name` (folder name when missing), each agent's built-in ones by
 * agent and name. Drift and clash are only worked out for yours: a built-in skill is the agent's, not yours to merge.
 */
/** A path under the home folder as ~/…, so a sentence shown on screen never carries a user's folder name. */
function underHome(path: string, home: string): string {
  for (const h of new Set([home, realOrSelf(home)])) if (path.startsWith(h + sep)) return `~${path.slice(h.length)}`;
  return path;
}

function group(copies: Copy[], home: string): Skill[] {
  const byName = new Map<string, Copy[]>();
  for (const copy of copies) {
    const name = copy.frontmatter.name?.trim() || basename(copy.realPath);
    const id = copy.builtIn ? `${copy.builtIn}/${name}` : name;
    byName.set(id, [...(byName.get(id) ?? []), copy]);
  }
  const lock = readSkillLock(home);
  const plugins = readClaudePlugins(home).map((p) => ({ ...p, realInstallPrefix: realOrSelf(p.installPath) + '/' }));
  const lookupPluginName = createPluginNameLookup();
  const skills: Skill[] = [];
  for (const [id, list] of byName) {
    assignLineages(list, home, lookupPluginName);
    list.sort((a, b) => rank(a) - rank(b) || a.realPath.localeCompare(b.realPath));
    const hashesByLineage = new Map<string, Set<string>>();
    for (const c of list) hashesByLineage.set(c.lineage, (hashesByLineage.get(c.lineage) ?? new Set<string>()).add(c.hash));
    const primary = list[0];
    if (!primary) continue;
    const name = primary.frontmatter.name?.trim() || basename(primary.realPath);
    const builtIn = primary.builtIn;
    const skill: Skill = {
      id,
      name,
      ...(builtIn ? { builtIn } : {}),
      description: primary.frontmatter.description ?? '',
      copies: list,
      drift: !builtIn && [...hashesByLineage.values()].some((hashes) => hashes.size > 1),
      clash: !builtIn && hashesByLineage.size > 1,
    };
    const lockEntry = builtIn ? undefined : lock.get(name);
    const lockedCopy = lockEntry && list.find((c) => c.installs.some((i) => i.path === join(home, '.agents/skills', name) && i.via === 'folder'));
    if (lockEntry && lockedCopy) {
      skill.source = { kind: 'github', url: lockEntry.sourceUrl?.replace(/\.git$/, '') ?? `https://github.com/${lockEntry.source}`, skillPath: lockEntry.skillPath, recordedBy: 'skill-lock' };
    } else {
      const source = gitSource(primary) ?? pluginSource(primary, plugins);
      if (source) skill.source = source;
      if (lockEntry) {
        skill.staleLock = {
          lockedSource: lockEntry.source,
          reason: primary.repo ? `on disk it comes from ${underHome(primary.repo.root, home)}` : 'the locked folder is no longer in ~/.agents/skills',
        };
      }
    }
    skills.push(skill);
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name) || Number(!!a.builtIn) - Number(!!b.builtIn) || a.id.localeCompare(b.id));
}

const MANIFESTS = ['.claude-plugin/plugin.json', '.cursor-plugin/plugin.json', '.codex-plugin/plugin.json'];

/** The `name` in the nearest plugin manifest above a skill folder, if the skill ships in a plugin. Memoised per directory for one scan. */
function createPluginNameLookup(): (realPath: string) => string | undefined {
  const dirManifest = new Map<string, string | null>();
  const readDirManifest = (dir: string): string | null => {
    const cached = dirManifest.get(dir);
    if (cached !== undefined) return cached;
    for (const manifest of MANIFESTS) {
      try {
        const json: unknown = JSON.parse(readFileSync(join(dir, manifest), 'utf8'));
        if (typeof json === 'object' && json !== null && 'name' in json && typeof json.name === 'string') {
          dirManifest.set(dir, json.name);
          return json.name;
        }
      } catch {
        // No manifest here; keep looking.
      }
    }
    dirManifest.set(dir, null);
    return null;
  };
  return (realPath) => {
    let dir = dirname(realPath);
    for (let i = 0; i < 4; i++) {
      const name = readDirManifest(dir);
      if (name !== null) return name;
      dir = dirname(dir);
    }
    return undefined;
  };
}

/** Words of three or more letters, for comparing descriptions. */
function words(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
}

function similar(a: string, b: string): boolean {
  const x = words(a);
  const y = words(b);
  if (x.size === 0 && y.size === 0) return true;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / (x.size + y.size - shared) >= 0.5;
}

/**
 * Splits copies that share a name into lineages: groups that are one skill in several versions. Two copies are one
 * skill when they are identical, or when they do not sit in two differently named plugins and their descriptions
 * are similar. Two plugins with different names always ship different skills (`access` in discord and telegram).
 * A lineage is named after its plugin, or else claude.ai (synced), the agent (system or catalog), or user.
 */
function assignLineages(copies: Copy[], home: string, lookupPluginName: (realPath: string) => string | undefined): void {
  const plugins = copies.map((c) => lookupPluginName(c.realPath));
  const parent = copies.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] ?? i;
    return i;
  };
  for (let i = 0; i < copies.length; i++) {
    for (let j = i + 1; j < copies.length; j++) {
      const a = copies[i];
      const b = copies[j];
      if (!a || !b) continue;
      const pa = plugins[i];
      const pb = plugins[j];
      const samePlugin = pa !== undefined && pa === pb;
      const differentPlugins = pa !== undefined && pb !== undefined && pa !== pb;
      const same = a.hash === b.hash || samePlugin || (!differentPlugins && similar(a.frontmatter.description ?? '', b.frontmatter.description ?? ''));
      if (same) parent[find(j)] = find(i);
    }
  }
  const names = new Map<number, string>();
  copies.forEach((_copy, i) => {
    const root = find(i);
    const plugin = plugins[i];
    if (plugin && !names.has(root)) names.set(root, plugin);
  });
  copies.forEach((copy, i) => {
    copy.lineage = names.get(find(i)) ?? fallbackLineage(copies.filter((_, j) => find(j) === find(i)));
  });
  // Two different skills of yours with the same name both fall back to "user": name each by its folder instead.
  const roots = new Map<string, Set<number>>();
  copies.forEach((copy, i) => roots.set(copy.lineage, (roots.get(copy.lineage) ?? new Set<number>()).add(find(i))));
  copies.forEach((copy, i) => {
    if ((roots.get(copy.lineage)?.size ?? 0) < 2) return;
    const first = copies.find((_, j) => find(j) === find(i));
    const at = first?.repo ? basename(first.repo.root) : dirname(first?.installs[0]?.path ?? copy.realPath).replace(home, '~');
    copy.lineage = `${copy.lineage} (${at})`;
  });
}

function fallbackLineage(group: Copy[]): string {
  const best = group.flatMap((c) => c.installs).sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind])[0];
  if (!best || best.kind === 'user') return 'user';
  if (best.kind === 'synced') return 'claude.ai';
  return best.agent;
}

function gitSource(copy: Copy): Source | undefined {
  if (!copy.repo) return undefined;
  const skillPath = copy.realPath.slice(copy.repo.root.length + 1) + '/SKILL.md';
  return { kind: 'local-repo', url: copy.repo.remote ? webUrl(copy.repo.remote) : copy.repo.root, skillPath, commit: copy.repo.commit, recordedBy: 'git' };
}

function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function pluginSource(copy: Copy, plugins: (ReturnType<typeof readClaudePlugins>[number] & { realInstallPrefix: string })[]): Source | undefined {
  const plugin = plugins.find((p) => copy.realPath.startsWith(p.realInstallPrefix));
  if (!plugin) return undefined;
  return { kind: 'plugin', url: plugin.plugin, commit: plugin.commit, recordedBy: 'plugin-manifest' };
}
