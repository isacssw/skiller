import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SKIP_DIRS } from './locations.ts';

const IGNORED_FILES = new Set(['.DS_Store']);
const MAX_FILES = 5000;

/**
 * sha256 over files as (relative path, bytes) pairs, sorted by path: a skill folder's revision. The team server
 * hashes a shared skill's files with it, so a revision there and the folder it came from have the same id.
 */
export function hashEntries(entries: { path: string; data: Buffer }[]): string {
  const hash = createHash('sha256');
  for (const e of [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) hash.update(e.path).update('\0').update(e.data).update('\0');
  return hash.digest('hex');
}

/** The files a folder hash covers, as relative paths with `/`, sorted. Skips SKIP_DIRS and .DS_Store; never follows links. */
export function folderFiles(dir: string): string[] {
  const files: string[] = [];
  const walk = (rel: string): void => {
    if (files.length >= MAX_FILES) return;
    for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(child);
      } else if (entry.isFile() && !IGNORED_FILES.has(entry.name)) {
        files.push(child);
      }
    }
  };
  walk('');
  return files.sort();
}

/** sha256 over every file in a skill folder (relative path and bytes), sorted by path. Also returns the newest mtime. */
export function hashFolder(dir: string): { hash: string; modifiedAt: string } {
  const files = folderFiles(dir);
  let newest = 0;
  const entries = files.map((rel) => {
    const full = join(dir, rel);
    newest = Math.max(newest, statSync(full).mtimeMs);
    return { path: rel, data: readFileSync(full) };
  });
  return { hash: hashEntries(entries), modifiedAt: new Date(newest).toISOString() };
}
