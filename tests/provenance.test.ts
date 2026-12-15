// Git provenance lookup: dirty vs clean skills in one repo, prefix isolation, untracked subtrees, and folders outside any repo.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createGitLookup } from '../src/core/provenance.ts';

const temps: string[] = [];
const makeTemp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'skiller-prov-'));
  temps.push(dir);
  return dir;
};
after(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'ignore' });
}

test('createGitLookup distinguishes dirty and clean skills in one repo and skills outside any repo', () => {
  const root = makeTemp();
  const repo = join(root, 'repo');
  const outside = join(root, 'outside', 'plain-skill');
  mkdirSync(join(repo, 'skills', 'alpha'), { recursive: true });
  mkdirSync(join(repo, 'skills', 'alpha-two'), { recursive: true });
  mkdirSync(join(repo, 'skills', 'moved-from'), { recursive: true });
  mkdirSync(join(repo, 'skills', 'moved-to'), { recursive: true });
  mkdirSync(outside, { recursive: true });

  writeFileSync(join(repo, 'skills', 'alpha', 'SKILL.md'), '---\nname: alpha\n---\n');
  writeFileSync(join(repo, 'skills', 'alpha-two', 'SKILL.md'), '---\nname: alpha-two\n---\n');
  writeFileSync(join(repo, 'skills', 'moved-from', 'SKILL.md'), '---\nname: moved-from\n---\n');
  writeFileSync(join(repo, 'skills', 'moved-from', 'note.txt'), 'move me\n');
  writeFileSync(join(repo, 'skills', 'moved-to', 'SKILL.md'), '---\nname: moved-to\n---\n');
  writeFileSync(join(outside, 'SKILL.md'), '---\nname: plain\n---\n');

  git(repo, 'init');
  git(repo, 'config', 'user.email', 'fixture@example.com');
  git(repo, 'config', 'user.name', 'Ana');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'init');

  // Dirty alpha, leave alpha-two clean (prefix check), stage a rename between moved-from and moved-to,
  // and add an untracked skill under an untracked parent directory.
  writeFileSync(join(repo, 'skills', 'alpha', 'SKILL.md'), '---\nname: alpha\n---\nedited\n');
  git(repo, 'mv', 'skills/moved-from/note.txt', 'skills/moved-to/note.txt');
  const untracked = join(repo, 'untracked-parent', 'brand-new');
  mkdirSync(untracked, { recursive: true });
  writeFileSync(join(untracked, 'SKILL.md'), '---\nname: brand-new\n---\n');

  const lookup = createGitLookup();
  const alpha = lookup(join(repo, 'skills', 'alpha'));
  const alphaTwo = lookup(join(repo, 'skills', 'alpha-two'));
  const movedFrom = lookup(join(repo, 'skills', 'moved-from'));
  const movedTo = lookup(join(repo, 'skills', 'moved-to'));
  const brandNew = lookup(untracked);
  const repoRoot = lookup(repo);

  assert.ok(alpha && alphaTwo && movedFrom && movedTo && brandNew && repoRoot);
  assert.equal(alpha.root, repo);
  assert.equal(alpha.dirty, true, 'modified skill is dirty');
  assert.equal(alphaTwo.dirty, false, 'clean sibling sharing a name prefix stays clean');
  assert.equal(movedFrom.dirty, true, 'rename origin folder is dirty');
  assert.equal(movedTo.dirty, true, 'rename destination folder is dirty');
  assert.equal(brandNew.dirty, true, 'skill inside an untracked parent folder is dirty');
  assert.equal(repoRoot.dirty, true, 'repo root is dirty when any child is dirty');

  // Outside any git repo (called twice to exercise negative root memoisation)
  assert.equal(lookup(outside), undefined);
  assert.equal(lookup(outside), undefined);
});
