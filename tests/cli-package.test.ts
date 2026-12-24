// The npm package `pnpm cli:build` makes: built, packed and unpacked as npm does it, then run with nothing beside it.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { WeekView } from '../src/cli/week.ts';
import { makeFixtureHome } from './fixture-home.ts';
import { claudeSession, prompt, skillTool } from './fixture-sessions.ts';

test('the packed command line runs by itself: no dependencies, no checkout', () => {
  const root = mkdtempSync(join(tmpdir(), 'skiller-pack-'));
  try {
    const [built, home] = [join(root, 'built'), join(root, 'home')];
    mkdirSync(home);
    execFileSync(process.execPath, [join(import.meta.dirname, '../scripts/build-cli.ts'), '--out', built], { stdio: 'pipe' });
    // --offline and its own cache: packing a folder needs no registry and nothing from this computer's npm.
    execFileSync('npm', ['pack', '--offline', '--ignore-scripts', '--cache', join(root, 'cache'), '--pack-destination', root], { cwd: built, stdio: 'pipe' });
    const tarball = readdirSync(root).find((f) => f.endsWith('.tgz'));
    assert.ok(tarball);
    execFileSync('tar', ['-xzf', join(root, tarball), '-C', root]);
    const unpacked = join(root, 'package');
    assert.deepEqual(readdirSync(unpacked).toSorted((a, b) => a.localeCompare(b)), ['LICENSE', 'package.json', 'README.md', 'skiller.mjs']);
    const manifest = JSON.parse(readFileSync(join(unpacked, 'package.json'), 'utf8')) as { bin: { skiller: string }; dependencies?: object; engines: { node: string } };
    assert.equal(manifest.dependencies, undefined);
    assert.match(readFileSync(join(unpacked, manifest.bin.skiller), 'utf8'), /^#!\/usr\/bin\/env node\n/);

    makeFixtureHome(home);
    claudeSession(home, { id: 'aa000001', offered: [{ name: 'tdd', description: 'Test first.' }], steps: [prompt('fix it test first'), skillTool('tdd')] });
    const run = (...args: string[]) => spawnSync(process.execPath, [join(unpacked, manifest.bin.skiller), ...args, '--home', home], { encoding: 'utf8', cwd: unpacked });
    const week = run('week', '--json');
    assert.equal(week.status, 0, week.stderr);
    const view = JSON.parse(week.stdout) as WeekView;
    assert.deepEqual([view.sessions.withSkill, view.loaded.map((s) => s.skill)], [1, ['tdd']]);
    // review gets as far as its question, or the reason it can't: it needs nothing the package leaves out.
    assert.match(run('review').stderr, /^[A-Z][^\n]*\n/);
    assert.doesNotMatch(run('review').stderr, /ENOENT|fixtures/);
    assert.equal(run('server', 'init', '--team', 'acme', '--owner', 'Ana').status, 0, 'the team server is in the bundle');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
