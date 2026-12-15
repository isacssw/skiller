// Streaming folder hashing matches buffered hashEntries byte-for-byte, and cross-scan memoisation invalidates on edits.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { folderFiles, hashEntries, hashFolder } from '../src/core/hash.ts';

const temps: string[] = [];
const makeTemp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'skiller-hash-'));
  temps.push(dir);
  return dir;
};
after(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });

test('hashFolder matches hashEntries for nested, empty, binary, and multi-chunk (>64 KB) files', () => {
  const dir = makeTemp();
  mkdirSync(join(dir, 'nested', 'deep'), { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), '---\nname: sample\n---\nHello\n');
  writeFileSync(join(dir, 'empty.txt'), '');
  writeFileSync(join(dir, '.DS_Store'), 'ignored');
  writeFileSync(join(dir, 'nested', 'large.bin'), Buffer.alloc(150_000, 0xab));
  writeFileSync(join(dir, 'nested', 'deep', 'note.md'), 'deep content\0with\0nulls');

  const expected = hashEntries(folderFiles(dir).map((rel) => ({ path: rel, data: readFileSync(join(dir, rel)) })));
  const actual = hashFolder(dir);
  assert.equal(actual.hash, expected);

  // Settle mtimes into the past so the cross-scan memoisation caches the folder, then verify cache hit and edit invalidation.
  const past = new Date(Date.now() - 5000);
  for (const rel of folderFiles(dir)) utimesSync(join(dir, rel), past, past);
  const first = hashFolder(dir);
  const second = hashFolder(dir);
  assert.equal(first.hash, expected);
  assert.deepEqual(second, first);

  // Edit a file (same byte length, different content): hash must change immediately.
  writeFileSync(join(dir, 'SKILL.md'), '---\nname: sample\n---\nWorld\n');
  const edited = hashFolder(dir);
  const expectedEdited = hashEntries(folderFiles(dir).map((rel) => ({ path: rel, data: readFileSync(join(dir, rel)) })));
  assert.equal(edited.hash, expectedEdited);
  assert.notEqual(edited.hash, expected);
});
