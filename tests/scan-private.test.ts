import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

// `pnpm lint:private` on a scratch repository. The personal-looking strings are built from parts, so this file itself
// passes the scan it tests.
const script = join(import.meta.dirname, '..', 'scripts', 'scan-private.ts');
const env = { ...process.env, GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'fixture@example.com', GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'fixture@example.com' };
const git = (dir: string, ...args: string[]): void => { spawnSync('git', ['-C', dir, ...args], { env, stdio: 'ignore' }); };
const run = (dir: string, ...args: string[]) => spawnSync(process.execPath, [script, '--root', dir, ...args], { encoding: 'utf8' });
const home = ['/Us', 'ers/jane'].join('');
const mail = ['jane', 'mail.test.com'].join('@');

function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'skiller-scan-'));
  git(dir, 'init', '-q');
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

test('scan: generic examples pass; a real home folder, an email and a private address fail, each named', () => {
  const clean = repo({ 'a.md': 'Skills live in /Users/you/.claude/skills; mail fixture@example.com; serve on 127.0.0.1 or 100.101.102.103.\n' });
  const dirty = repo({ 'a.md': `Skills live in ${home}/.claude/skills.\n`, 'b.md': `Write to ${mail}, or reach 192.168.${1}.20.\n` });
  try {
    const ok = run(clean);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /no personal information/);
    const bad = run(dirty);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, new RegExp(`a\\.md: home folder: ${home}`));
    assert.match(bad.stderr, /b\.md: email: /);
    assert.match(bad.stderr, /b\.md: private IPv4: 192\.168\.1\.20/);
  } finally {
    rmSync(clean, { recursive: true, force: true });
    rmSync(dirty, { recursive: true, force: true });
  }
});

test('scan: words in .private-terms or SKILLER_PRIVATE_TERMS count, and a hit never prints the word', () => {
  const dir = repo({ 'a.md': 'Deployed to the Zanzibar box.\n' });
  try {
    assert.equal(run(dir).status, 0);
    writeFileSync(join(dir, '.git', 'info', 'exclude'), '.private-terms\n');
    writeFileSync(join(dir, '.private-terms'), '# my own words\nzanzibar\n');
    const local = run(dir);
    assert.equal(local.status, 1);
    assert.match(local.stderr, /a\.md: private word: #1 in your private terms/);
    assert.doesNotMatch(local.stderr, /zanzibar|za…/i);
    rmSync(join(dir, '.private-terms'));
    const ci = spawnSync(process.execPath, [script, '--root', dir], { encoding: 'utf8', env: { ...process.env, SKILLER_PRIVATE_TERMS: 'other\nZanzibar' } });
    assert.equal(ci.status, 1);
    assert.match(ci.stderr, /private word: #2 in your private terms/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scan --history: a home folder removed in a later commit is still found in the earlier one; --since reads only newer commits', () => {
  const dir = repo({ 'a.md': `Notes from ${home}.\n` });
  try {
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'first');
    writeFileSync(join(dir, 'a.md'), 'Notes from /Users/you.\n');
    git(dir, 'commit', '-q', '-am', 'second');
    assert.equal(run(dir).status, 0);
    const history = run(dir, '--history');
    assert.equal(history.status, 1);
    assert.match(history.stderr, new RegExp(`a\\.md @ blob [0-9a-f]{8}: home folder: ${home}`));
    // CI reads only what a push or PR adds: the clean second commit passes on its own.
    assert.equal(run(dir, '--history', '--since', 'HEAD~1').status, 0);
    assert.equal(run(dir, '--history', '--since', '0000000000000000000000000000000000000000').status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scan --history: authors keep their own emails and GitHub merges pass; an email listed as private fails', () => {
  const dir = repo({ 'a.md': 'Nothing personal.\n' });
  const contributor = ['jo', 'mail.test.com'].join('@').replace('.test', '');
  const as = (name: string, email: string): NodeJS.ProcessEnv => ({ ...env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: 'GitHub', GIT_COMMITTER_EMAIL: 'noreply@github.com' });
  try {
    git(dir, 'add', '.');
    spawnSync('git', ['-C', dir, 'commit', '-q', '-m', 'merge'], { env: as('Jo', contributor) });
    assert.equal(run(dir, '--history').status, 0, run(dir, '--history').stderr);
    writeFileSync(join(dir, '.git', 'info', 'exclude'), '.private-terms\n');
    writeFileSync(join(dir, '.private-terms'), `${contributor}\n`);
    const listed = run(dir, '--history');
    assert.equal(listed.status, 1);
    assert.match(listed.stderr, /metadata: private term: #1 in your private terms/);
    assert.doesNotMatch(listed.stderr, new RegExp(contributor));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scan --history --since: a commit missing from the clone (after a force push) reads every ref instead', () => {
  const dir = repo({ 'a.md': `Notes from ${home}.\n` });
  try {
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'first');
    const gone = run(dir, '--history', '--since', '1234567890abcdef1234567890abcdef12345678');
    assert.equal(gone.status, 1);
    assert.match(gone.stderr, /not in this clone; reading every ref/);
    assert.match(gone.stderr, /home folder/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scan --history: email trailers in commit messages pass (Dependabot, Co-authored-by, Signed-off-by); a home folder there fails', () => {
  const dir = repo({ 'a.md': 'Nothing personal.\n' });
  const kim = ['kim', 'fastmail.com'].join('@');
  try {
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', `fix(deps): bump a\n\nSigned-off-by: dependabot[bot] <support@github.com>\nCo-authored-by: Kim <${kim}>`);
    const trailers = run(dir, '--history');
    assert.equal(trailers.status, 0, trailers.stderr);
    git(dir, 'commit', '-q', '--allow-empty', '-m', `docs: notes\n\nCopied from ${home}/notes.md`);
    const path = run(dir, '--history');
    assert.equal(path.status, 1);
    assert.match(path.stderr, /message: home folder/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
