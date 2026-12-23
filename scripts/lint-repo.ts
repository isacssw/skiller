// `pnpm lint:repo`: rules about the repository itself that a type checker or oxlint can't express, as in Serra.
// Runs in `pnpm lint`, so in `pnpm check` and CI. Each check names the rule it holds.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isVersion, packageVersion } from './release.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const filesUnder = (folder: string, match: (file: string) => boolean): string[] =>
  readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' }).filter(match).map((file) => join(folder, file));

const checks: [string, () => void][] = [
  ['release: package.json has a semver version and CHANGELOG.md an Unreleased section', () => {
    const version = packageVersion(read('package.json'));
    assert.ok(version && isVersion(version), 'package.json version is semver');
    assert.match(read('CHANGELOG.md'), /^## Unreleased$/m);
  }],
  ['packaging: an arm64 .dmg and x64 + arm64 AppImages with the chosen icon, named as the updater expects', () => {
    const builder = read('electron-builder.yml');
    const appId = /^appId:\s*(\S+)$/m.exec(builder)?.[1];
    assert.ok(appId, 'electron-builder.yml has an appId');
    assert.match(read('app/main/app-updater.ts'), new RegExp(`const BUNDLE_ID = '${appId.replaceAll('.', '\\.')}'`), 'app-updater BUNDLE_ID matches appId');
    assert.match(builder, /target: dmg\s+arch: \[arm64\]/, 'the mac target is an arm64 dmg');
    assert.match(builder, /^\s+icon: assets\/brand\/icon\.icns$/m, 'the mac icon is assets/brand/icon.icns');
    assert.match(builder, /^\s+- assets\/brand\/icon\.png$/m, 'the packaged app ships icon.png for the Dock');
    assert.doesNotMatch(builder, /^\s*extraMetadata:[\s\S]*?^\s+version:/m, 'no version override: the app reports package.json');
    // Linux: the AppImage, named <productName>-<version>-<arch>, which src/app-updates.ts `assetFor` matches by suffix.
    assert.match(builder, /^linux:\n  target:\n    - AppImage$/m, 'the linux target is an AppImage');
    assert.match(builder, /^  artifactName: \$\{productName\}-\$\{version\}-\$\{arch\}\.\$\{ext\}$/m, 'AppImages are named Skiller-<version>-<arch>.AppImage');
    assert.match(builder, /^  icon: assets\/brand\/icons$/m, 'the linux icon is the PNG set in assets/brand/icons');
    assert.match(builder, /^  appimage: "1\.0\.3"$/m, 'the static AppImage runtime, which needs no libfuse2');
    assert.match(read('src/app-updates.ts'), /x64: 'x86_64', arm64: 'arm64'/, 'the updater maps both Linux architectures');
  }],
  ['brand: icon.png, icon.icns and the Linux icons exist and are newer than the logo they are rendered from (pnpm brand:icons)', () => {
    const svg = statSync(join(root, 'assets/brand/logo-chosen/skiller-bold-grave-nodrop.svg')).mtimeMs;
    const linux = [16, 24, 32, 48, 64, 128, 256, 512].map((size) => `assets/brand/icons/${size}x${size}.png`);
    for (const file of ['assets/brand/icon.png', 'assets/brand/icon.icns', ...linux]) {
      assert.ok(existsSync(join(root, file)), `${file} exists`);
      // Git checkouts set every mtime to the checkout time, so only a clearly older file fails.
      assert.ok(statSync(join(root, file)).mtimeMs >= svg - 1000, `${file} is older than the SVG: run pnpm brand:icons`);
    }
    const png = readFileSync(join(root, 'assets/brand/icon.png'));
    assert.equal(png.readUInt32BE(16), 1024, 'icon.png is 1024 wide');
    for (const file of linux) {
      const size = Number(/(\d+)x/.exec(file)?.[1]);
      assert.equal(readFileSync(join(root, file)).readUInt32BE(16), size, `${file} is ${size} wide`);
    }
  }],
  ['style: renderer colours come from the theme in styles.css (docs/design/style.md), not hex literals', () => {
    for (const file of filesUnder('app/renderer', (f) => f.endsWith('.tsx'))) {
      const lines = read(file).split('\n').filter((line) => /#[0-9a-fA-F]{3,8}\b/.test(line) && !/^const C = /.test(line));
      assert.deepEqual(lines, [], `${file} uses a hex colour outside its palette constant`);
    }
  }],
  ['style: the @theme colours in styles.css are Slasher\'s in ui/theme.logic.ts (the first paint matches the default look)', () => {
    const css = read('app/renderer/styles.css');
    const logic = read('app/renderer/ui/theme.logic.ts');
    const slasher = logic.slice(logic.indexOf('const SLASHER'), logic.indexOf('export const THEMES'));
    const tokens = [...slasher.matchAll(/'?([a-z-]+)'?: '(#[0-9a-f]{6,8})'/g)].map((m) => [m[1], m[2]]);
    const named = [...(logic.match(/export const TOKENS = \[([^\]]*)\]/)?.[1] ?? '').matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
    assert.ok(named.length > 0, 'theme.logic.ts lists its TOKENS');
    assert.deepEqual(tokens.map(([name]) => name).toSorted((a, b) => String(a).localeCompare(String(b))), named.toSorted((a, b) => String(a).localeCompare(String(b))), 'Slasher names every token, and only those');
    for (const [name, hex] of tokens) assert.match(css, new RegExp(`--color-${name}: ${hex};`), `styles.css --color-${name} is ${hex}, as in Slasher`);
  }],
  ['words: one name per concept in what the app shows (docs/design/style.md, Words)', () => {
    // Retired names, each with the one name that replaced it. Comments may still use plain English.
    const retired: [RegExp, string][] = [
      [/\b[Bb]efore and after\b/, 'Before / after'],
      [/\b[Pp]assed every check\b/, 'Trials passed'],
      [/Trials passed \(all checks\)/, 'Trials passed'],
      [/\b(Helped|Hurt):/, 'vs last run ▲ / ▼'],
      [/(label=|>|['"`])Evidence\b/, 'Does it do the job? (WORK_NAME)'],
      [/(label=|>|['"`])Evals?\b/, 'Does it do the job? (WORK_NAME)'],
      [/\b(Eval Studio|Draft eval|Run eval)\b/, 'Does it do the job? (WORK_NAME)'],
      [/(label=|>|['"`])Overview\b/, 'Skills (its strip)'],
      [/>\s*Does it fire\?/, 'CHECK_NAME (ui/check.logic.ts)'],
      [/label="Quiet"|>\s*quiet\s*<|: 'quiet'\}/, 'Not used'],
      [/label="Checked"|>\s*Check\s*<\/th>/, 'Tested, Test'],
      [/\bsource differs\b/, 'source changed'],
      [/\bLink to all agents\b/, 'Add 2 skills to Codex (syncButton)'],
      [/\bFix the skill\b/, 'Make the skill clearer'],
    ];
    for (const file of filesUnder('app/renderer', (f) => /\.tsx?$/.test(f))) {
      const code = read(file).split('\n').filter((line) => !/^\s*(\/\/|\/?\*)/.test(line)).map((line) => line.replace(/\s\/\/ .*$/, ''));
      for (const [word, name] of retired) {
        const hits = code.filter((line) => word.test(line));
        assert.deepEqual(hits, [], `${file} says ${word.source}; the app's name for it is "${name}"`);
      }
    }
  }],
  ['hygiene: images and videos live under assets/; proof, drive output and screenshots stay out of the repository', () => {
    const files = execFileSync('git', ['-C', root, 'ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\n');
    const stray = files.filter((f) => /\.(png|jpe?g|gif|webp|mp4|webm|mov)$/i.test(f) && !f.startsWith('assets/'));
    assert.deepEqual(stray, [], 'upload screenshots to the PR instead (CONTRIBUTING.md)');
  }],
  ['layout: screens import shared parts from ui/, never from another screen', () => {
    for (const file of filesUnder('app/renderer/screens', (f) => /\.tsx?$/.test(f))) {
      const screen = file.split('/')[3];
      for (const [, path] of read(file).matchAll(/from '([^']+)'/g)) {
        const other = /^\.\.\/(\w+)\//.exec(path ?? '')?.[1];
        assert.ok(!other || other === screen, `${file} imports from the ${other} screen`);
      }
    }
  }],
];

let failed = 0;
for (const [name, run] of checks) {
  try { run(); } catch (error) {
    failed++;
    console.error(`FAIL ${name}\n  ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
  }
}
if (failed) process.exit(1);
console.log(`lint:repo: ${checks.length} rules hold`);
