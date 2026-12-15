// Which built-in skill folders an agent actually loads today. Agent folders keep leftovers beside what is live: the
// claude.ai sync of an account you signed out of, plugin versions a newer one replaced, plugins you turned off, and
// catalogs of skills you could install. The scan counts those as not loaded instead of as installed skills.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Location } from './locations.ts';
import { readClaudePlugins } from './provenance.ts';

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

/** `<organizationUuid>_<accountUuid>` of the claude.ai account Claude Code is signed in to: the synced folder it loads. */
function claudeAccountFolder(home: string): string | undefined {
  const json = readJson(join(home, '.claude.json'));
  if (typeof json !== 'object' || json === null || !('oauthAccount' in json)) return undefined;
  const account = json.oauthAccount;
  if (typeof account !== 'object' || account === null) return undefined;
  const org = 'organizationUuid' in account ? account.organizationUuid : undefined;
  const id = 'accountUuid' in account ? account.accountUuid : undefined;
  return typeof org === 'string' && typeof id === 'string' ? `${org}_${id}` : undefined;
}

/** `plugin@marketplace` → enabled, from the `[plugins."…"]` tables in `~/.codex/config.toml`. Undefined when it has none. */
function codexPlugins(home: string): Map<string, boolean> | undefined {
  let text: string;
  try {
    text = readFileSync(join(home, '.codex/config.toml'), 'utf8');
  } catch {
    return undefined;
  }
  const out = new Map<string, boolean>();
  for (const m of text.matchAll(/^\[plugins\."([^"]+)"\]\s*\n(?:[^[]*?^enabled\s*=\s*(true|false))?/gm)) {
    if (m[1]) out.set(m[1], m[2] !== 'false');
  }
  return out.size ? out : undefined;
}

function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map(Number);
  const pb = b.split(/[.-]/).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (Number.isNaN(x) || Number.isNaN(y)) return a.localeCompare(b);
    if (x !== y) return x - y;
  }
  return 0;
}

function newest(dir: string): string | undefined {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort(compareVersions).at(-1);
  } catch {
    return undefined;
  }
}

/** Why a folder the agent does not load is there, or null when it loads it. */
export type Inactive = 'catalog' | 'signed-out account' | 'plugin not installed' | 'plugin not enabled' | 'older plugin version';

/**
 * Returns, for a skill folder found under a location, why its agent does not load it (null: it does). Unknown
 * state counts as loaded: with no account file or plugin list, every folder is live.
 */
export function createActiveCheck(home: string): (loc: Location, dir: string) => Inactive | null {
  const account = claudeAccountFolder(home);
  const claudePlugins = readClaudePlugins(home).map((p) => p.installPath);
  const hasClaudePluginList = claudePlugins.length > 0 || readJson(join(home, '.claude/plugins/installed_plugins.json')) !== undefined;
  const codex = codexPlugins(home);
  const newestCache = new Map<string, string | undefined>();
  const newestIn = (pluginDir: string): string | undefined => {
    if (newestCache.has(pluginDir)) return newestCache.get(pluginDir);
    const result = newest(pluginDir);
    newestCache.set(pluginDir, result);
    return result;
  };
  return (loc, dir) => {
    if (loc.kind === 'catalog') return 'catalog';
    const parts = relative(join(home, loc.path), dir).split(sep);
    if ((loc.path === '.claude/skills/synced' || loc.path === '.claude/plugins/synced') && account && parts[0] !== account) return 'signed-out account';
    if (loc.path === '.claude/plugins/cache' && hasClaudePluginList && !claudePlugins.some((p) => dir === p || dir.startsWith(p + sep))) return 'plugin not installed';
    if (loc.path === '.codex/plugins/cache' && parts.length >= 4) {
      const [marketplace, plugin, version] = parts;
      if (codex && marketplace && plugin && codex.get(`${plugin}@${marketplace}`) !== true) return 'plugin not enabled';
      if (marketplace && plugin && version !== newestIn(join(home, loc.path, marketplace, plugin))) return 'older plugin version';
    }
    return null;
  };
}
