// Fetching skills from a git repository: a repo, tree or blob URL, `owner/repo`, or a `file://` URL. The clone is
// pinned to one commit and nothing in it runs: no hooks (an empty template and hooksPath=/dev/null), no submodules,
// no filters or LFS, no system or global git config. Symbolic links in a skill are never followed or copied.
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { parseFrontmatter } from '../core/frontmatter.ts';
import { SKIP_DIRS } from '../core/locations.ts';
import { run } from '../lib/run.ts';
import { readMirrors, skillerDir } from './store.ts';
import { IS_MAC } from '../lib/platform.ts';

/** What a pasted address means: where to clone from, which ref, and which folder inside the repo. */
export type RepoAddress = { url: string; cloneUrl: string; display: string; ref: string | null; subpath: string };

/** Parses what a user pastes. Throws with a sentence a user can act on. */
export function parseRepoAddress(input: string): RepoAddress {
  const text = input.trim();
  if (!text) throw new Error('Paste a GitHub repository, a tree or blob URL, or owner/repo.');
  if (text.startsWith('file://')) return { url: text, cloneUrl: text, display: text.slice('file://'.length), ref: null, subpath: '' };
  const short = /^([\w.-]+)\/([\w.-]+)$/.exec(text);
  if (short?.[1] && short[2]) return github(short[1], short[2], null, '');
  const m = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(tree|blob)\/([^/]+)(?:\/(.*))?)?\/?$/.exec(text);
  if (!m?.[1] || !m[2]) throw new Error(`Not a GitHub address: ${text}. Use https://github.com/owner/repo, a tree or blob URL, or owner/repo.`);
  let subpath = (m[5] ?? '').replace(/\/+$/, '');
  // A blob URL names a file: the skill is its folder.
  if (m[3] === 'blob') subpath = subpath.split('/').slice(0, -1).join('/');
  // A folder inside the repository, never above it.
  if (subpath.split('/').some((part) => part === '..' || part === '.')) throw new Error(`Not a folder in the repository: ${subpath}.`);
  return github(m[1], m[2], m[4] ?? null, subpath);
}

function github(owner: string, repo: string, ref: string | null, subpath: string): RepoAddress {
  const url = `https://github.com/${owner}/${repo}`;
  return { url, cloneUrl: `${url}.git`, display: `${owner}/${repo}${subpath ? `/${subpath}` : ''}`, ref, subpath };
}

/** git without the user's config, prompts or hooks. */
const git = (args: string[]): Promise<string> => run('git', [
  '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'protocol.file.allow=always',
  '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.process=', '-c', 'filter.lfs.required=false', '-c', 'submodule.recurse=false',
  ...args,
], { timeoutMs: 120_000, env: { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1' } });

type FetchedSkill = { name: string; description: string; dir: string; path: string; skillMd: string; files: number; links: number; problem: string | null };
export type Fetched = { id: string; address: RepoAddress; commit: string; dir: string; skills: FetchedSkill[] };

export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Clones `address` into `<home>/.skiller/cache/<id>` at one commit and lists the skills under its subpath. */
export async function fetchRepo(home: string, address: RepoAddress): Promise<Fetched> {
  const id = randomUUID();
  const dir = join(skillerDir(home), 'cache', id);
  mkdirSync(join(skillerDir(home), 'cache'), { recursive: true });
  const from = readMirrors(home)[address.url] ?? address.cloneUrl;
  const branch = address.ref ? ['--branch', address.ref] : [];
  // A failed fetch leaves nothing behind in the cache.
  try {
    try {
      await git(['clone', '--quiet', '--template=', '--no-recurse-submodules', '--depth', '1', ...branch, '--', from, dir]);
    } catch (error) {
      if (!address.ref) throw cloneError(address, error);
      // A commit, not a branch or tag: a full clone, then check that commit out.
      rmSync(dir, { recursive: true, force: true });
      try {
        await git(['clone', '--quiet', '--template=', '--no-recurse-submodules', '--no-checkout', '--', from, dir]);
        await git(['-C', dir, 'checkout', '--quiet', '--detach', address.ref]);
      } catch (second) {
        throw cloneError(address, second);
      }
    }
    const commit = (await git(['-C', dir, 'rev-parse', 'HEAD'])).trim();
    const root = join(dir, address.subpath);
    let stat;
    try { stat = lstatSync(root); } catch { throw new Error(`${address.subpath} is not in ${address.display} at ${commit.slice(0, 7)}.`); }
    if (!stat.isDirectory()) throw new Error(`${address.subpath} is not a folder in the repository.`);
    // A link in the repository on the way to the subpath must not lead out of it.
    const real = realpathSync(root);
    const top = realpathSync(dir);
    if (real !== top && !real.startsWith(top + sep)) throw new Error(`${address.subpath} is not a folder in the repository.`);
    return { id, address, commit, dir, skills: findSkills(dir, root) };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

function cloneError(address: RepoAddress, error: unknown): Error {
  return new Error(cloneProblem(address, error instanceof Error ? error.message : String(error)));
}

/**
 * A failed clone in a sentence a user can act on, from git's output: git missing, the network, a repository that
 * isn't there (or is private), a ref it doesn't have, a timeout. Anything else keeps git's last line, without the command that ran.
 */
export function cloneProblem(address: Pick<RepoAddress, 'url' | 'display' | 'ref'>, output: string): string {
  const repo = address.display;
  const host = /^https?:\/\/([^/]+)/.exec(address.url)?.[1] ?? 'the server';
  if (/could not start|xcrun: error|invalid active developer path/.test(output)) {
    return IS_MAC ? 'Fetching needs git, which isn\'t set up on this Mac. Run xcode-select --install, then try again.'
      : 'Fetching needs git, which isn\'t installed on this computer. Install it with your package manager, then try again.';
  }
  if (/timed out after/.test(output)) return `Fetching ${repo} took too long. Check your connection and try again.`;
  if (/Could not resolve host|Failed to connect|Couldn't connect|Connection (refused|timed out)|Network is unreachable|Operation timed out/i.test(output)) {
    return `Couldn't reach ${host}. Check your connection and try again.`;
  }
  if (address.url.startsWith('file://') && /does not appear to be a git repository/.test(output)) return `${repo} isn't a git repository.`;
  if (/Repository not found|repository '.*' not found|could not read Username|Authentication failed|does not appear to be a git repository/i.test(output)) {
    return `${repo} isn't there, or it's private. Check the address.`;
  }
  if (address.ref && /Remote branch .* not found|pathspec|did not match|does not take a path argument|reference is not a tree|unknown revision/i.test(output)) {
    return `${repo} has no branch, tag or commit ${address.ref}.`;
  }
  const last = output.trim().split('\n').at(-1) ?? '';
  const detail = last.replace(/^\S+(?: \S+){0,2} exited \d+: /, '').replace(/^(fatal|error): /, '');
  return `Could not fetch ${repo}${address.ref ? ` at ${address.ref}` : ''}${detail ? `: ${detail}` : '.'}`;
}

/** Every folder under `root` with a SKILL.md (a regular file), up to six levels down. */
function findSkills(repo: string, root: string): FetchedSkill[] {
  const out: FetchedSkill[] = [];
  const walk = (dir: string, depth: number): void => {
    const md = join(dir, 'SKILL.md');
    if (isFile(md)) {
      out.push(describe(repo, dir, md));
      return;
    }
    if (depth >= 6) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name), depth + 1);
    }
  };
  walk(root, 0);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const isFile = (path: string): boolean => {
  try { return lstatSync(path).isFile(); } catch { return false; }
};

function describe(repo: string, dir: string, md: string): FetchedSkill {
  const skillMd = readFileSync(md, 'utf8');
  const fm = parseFrontmatter(skillMd);
  const name = fm.name?.trim() || (relative(repo, dir).split('/').pop() ?? '');
  const description = fm.description?.trim() ?? '';
  let files = 0;
  let links = 0;
  const count = (d: string): void => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) links++;
      else if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) count(join(d, entry.name)); }
      else if (entry.isFile()) files++;
    }
  };
  count(dir);
  const problem = !SKILL_NAME.test(name) ? `"${name}" is not a skill name (lowercase letters, digits and dashes)`
    : !description ? 'its SKILL.md has no description' : null;
  return { name, description, dir, path: relative(repo, dir) || '.', skillMd, files, links, problem };
}
