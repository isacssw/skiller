// Release helpers, as in Serra. See docs/releasing.md. Nothing here publishes: it edits files and prints text.
//
//   node scripts/release.ts prepare <version>   set package.json's version and date the changelog's Unreleased section
//   node scripts/release.ts notes <version>     print the release notes: that version's changelog section
//   node scripts/release.ts sums [dir]          write SHA256SUMS for the .dmg and .AppImage files in dir (default release/)
//   node scripts/release.ts should-publish      print `publish=…`, `version=…`, `tag=…`, `prerelease=…` for $GITHUB_OUTPUT
//
// package.json's `version` is the last version released. The changelog keeps unreleased changes under `## Unreleased`.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareVersions, isPrerelease } from '../src/app-updates.ts';
import { isRecord } from '../src/lib/guards.ts';

const UNRELEASED = '## Unreleased';

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/** `major.minor.patch[-pre]`, without a leading `v`, leading zeros or build metadata. */
export const isVersion = (value: string): boolean => SEMVER.test(value);

/** The `version` field of a package.json's text, or null. */
export const packageVersion = (json: string): string | null => {
  let value: unknown;
  try { value = JSON.parse(json); } catch { return null; }
  return isRecord(value) && typeof value.version === 'string' ? value.version : null;
};

/** package.json with `version` replaced. Keeps the file's formatting. */
export const setPackageVersion = (json: string, version: string): string => {
  const pattern = /^(\s*"version":\s*)"[^"]*"/m;
  if (!pattern.test(json)) throw new Error('package.json has no "version" field');
  return json.replace(pattern, `$1"${version}"`);
};

const sectionAt = (lines: string[], heading: number): string => {
  let end = lines.findIndex((line, i) => i > heading && line.startsWith('## '));
  if (end < 0) end = lines.length;
  return lines.slice(heading + 1, end).join('\n').trim();
};

/** The changelog with `## Unreleased` renamed to the version and date, and a new empty `## Unreleased` above it. */
export const dateChangelog = (changelog: string, version: string, date: string): string => {
  const lines = changelog.split('\n');
  const at = lines.findIndex((line) => line.trim() === UNRELEASED);
  if (at < 0) throw new Error(`CHANGELOG.md has no "${UNRELEASED}" section`);
  if (lines.some((line) => line.startsWith(`## ${version} `) || line.trim() === `## ${version}`)) throw new Error(`CHANGELOG.md already has ${version}`);
  if (!sectionAt(lines, at)) throw new Error(`The "${UNRELEASED}" section in CHANGELOG.md is empty: nothing to release`);
  lines.splice(at, 1, UNRELEASED, '', `## ${version} (${date})`);
  return lines.join('\n');
};

/** The body of a version's changelog section, without its heading. */
export const changelogSection = (changelog: string, version: string): string => {
  const lines = changelog.split('\n');
  const at = lines.findIndex((line) => line.startsWith(`## ${version} `) || line.trim() === `## ${version}`);
  if (at < 0) throw new Error(`CHANGELOG.md has no section for ${version}`);
  return sectionAt(lines, at);
};

/** Publish only when the commit raised package.json's version (what a release commit does). */
export const shouldPublish = (before: string | null, after: string | null): boolean =>
  before !== null && after !== null && isVersion(before) && isVersion(after) && compareVersions(after, before) > 0;

const versionAt = (rev: string): string | null => {
  try { return packageVersion(execFileSync('git', ['show', `${rev}:package.json`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return null; }
};

const main = (args: string[]): void => {
  const [command, arg] = args;
  if (command === 'prepare') {
    if (!arg || !isVersion(arg)) throw new Error(`Usage: release.ts prepare <version>, like 0.1.0-alpha.1 (got ${arg ?? 'nothing'})`);
    const pkg = readFileSync('package.json', 'utf8');
    const current = packageVersion(pkg);
    if (!current) throw new Error('package.json has no version');
    if (compareVersions(arg, current) <= 0) throw new Error(`${arg} isn't newer than the current version ${current}`);
    writeFileSync('CHANGELOG.md', dateChangelog(readFileSync('CHANGELOG.md', 'utf8'), arg, new Date().toISOString().slice(0, 10)));
    writeFileSync('package.json', setPackageVersion(pkg, arg));
    console.log(`Prepared ${arg} (was ${current}).`);
  } else if (command === 'notes') {
    if (!arg) throw new Error('Usage: release.ts notes <version>');
    console.log(changelogSection(readFileSync('CHANGELOG.md', 'utf8'), arg));
  } else if (command === 'sums') {
    const dir = arg ?? 'release';
    const builds = readdirSync(dir).filter((name) => name.endsWith('.dmg') || name.endsWith('.AppImage')).sort();
    if (!builds.length) throw new Error(`No .dmg or .AppImage in ${dir}. Run pnpm app:package (or app:package:linux) first.`);
    const lines = builds.map((name) => `${createHash('sha256').update(readFileSync(join(dir, name))).digest('hex')}  ${name}`);
    writeFileSync(join(dir, 'SHA256SUMS'), `${lines.join('\n')}\n`);
    console.log(lines.join('\n'));
  } else if (command === 'should-publish') {
    const after = versionAt('HEAD');
    console.log(`publish=${shouldPublish(versionAt('HEAD^'), after)}`);
    console.log(`version=${after ?? ''}`);
    console.log(`tag=${after ? `v${after}` : ''}`);
    console.log(`prerelease=${after ? isPrerelease(after) : false}`);
  } else {
    throw new Error('Usage: release.ts prepare <version> | notes <version> | sums [dir] | should-publish');
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
