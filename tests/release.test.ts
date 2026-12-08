import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { changelogSection, dateChangelog, isVersion, packageVersion, setPackageVersion, shouldPublish } from '../scripts/release.ts';

// Ported from Serra's tests/release.test.ts.

test('versions: only plain semver, no leading v or leading zeros', () => {
  assert.ok(isVersion('0.1.0-alpha.2') && isVersion('1.0.0'));
  assert.ok(!isVersion('v0.1.0') && !isVersion('0.1') && !isVersion('01.0.0') && !isVersion('1.0.0+build'));
});

test('package.json: the version changes and nothing else does', () => {
  const before = '{\n  "name": "skiller",\n  "version": "0.0.0",\n  "private": true\n}\n';
  assert.equal(setPackageVersion(before, '0.1.0-alpha.1'), before.replace('0.0.0', '0.1.0-alpha.1'));
  assert.equal(packageVersion(before), '0.0.0');
  assert.equal(packageVersion('{'), null);
  assert.throws(() => setPackageVersion('{\n  "name": "skiller"\n}\n', '1.0.0'), /no "version" field/);
});

test('changelog: Unreleased becomes the dated version, a new Unreleased goes above it, and its notes are found', () => {
  const log = '# Changelog\n\nIntro.\n\n## Unreleased\n\n- New thing.\n- Fix.\n\n## 0.1.0-alpha.1 (2026-11-01)\n\n- First.\n';
  const dated = dateChangelog(log, '0.1.0-alpha.2', '2026-11-20');
  assert.equal(dated, '# Changelog\n\nIntro.\n\n## Unreleased\n\n## 0.1.0-alpha.2 (2026-11-20)\n\n- New thing.\n- Fix.\n\n## 0.1.0-alpha.1 (2026-11-01)\n\n- First.\n');
  assert.equal(changelogSection(dated, '0.1.0-alpha.2'), '- New thing.\n- Fix.');
  assert.throws(() => dateChangelog(dated, '0.1.0-alpha.3', '2026-11-21'), /empty: nothing to release/);
  assert.throws(() => dateChangelog(log, '0.1.0-alpha.1', '2026-11-21'), /already has 0\.1\.0-alpha\.1/);
  assert.throws(() => dateChangelog('# Changelog\n', '1.0.0', '2026-11-21'), /no "## Unreleased" section/);
});

test('publish: only a commit that raises package.json version publishes', () => {
  assert.equal(shouldPublish('0.0.0', '0.1.0-alpha.1'), true);
  assert.equal(shouldPublish('0.1.0-alpha.1', '0.1.0-alpha.1'), false, 'an ordinary commit');
  assert.equal(shouldPublish(null, '0.0.0'), false, 'the commit that adds the field');
  assert.equal(shouldPublish('0.1.0', '0.1.0-rc.1'), false, 'never backwards');
});

test('sums: SHA256SUMS lists every .dmg and AppImage in the folder, in the format the updater reads', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skiller-sums-'));
  try {
    writeFileSync(join(dir, 'Skiller-0.1.0-arm64.dmg'), 'disk image');
    writeFileSync(join(dir, 'Skiller-0.1.0-arm64.dmg.blockmap'), 'not listed');
    writeFileSync(join(dir, 'Skiller-0.1.0-x86_64.AppImage'), 'x64 image');
    writeFileSync(join(dir, 'Skiller-0.1.0-arm64.AppImage'), 'arm64 image');
    execFileSync(process.execPath, [join(import.meta.dirname, '../scripts/release.ts'), 'sums', dir], { stdio: 'pipe' });
    const hash = (text: string) => createHash('sha256').update(text).digest('hex');
    assert.equal(readFileSync(join(dir, 'SHA256SUMS'), 'utf8'), [
      `${hash('arm64 image')}  Skiller-0.1.0-arm64.AppImage`,
      `${hash('disk image')}  Skiller-0.1.0-arm64.dmg`,
      `${hash('x64 image')}  Skiller-0.1.0-x86_64.AppImage`,
    ].join('\n') + '\n');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
