import { createHash, type Hash } from 'node:crypto';
import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SKIP_DIRS } from './locations.ts';

const IGNORED_FILES = new Set(['.DS_Store']);
const MAX_FILES = 5000;
const READ_CHUNK = Buffer.allocUnsafe(64 * 1024);
const HASH_CACHE_MAX = 4000;
// Some volumes (FAT, SMB, older HFS+ copies) keep file times to the second: a write in the same second as the hash
// must not look unchanged.
const RACY_WINDOW_MS = 2000;

type CachedFolderHash = { fingerprint: string; hash: string; modifiedAt: string };
const folderHashCache = new Map<string, CachedFolderHash>();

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

function streamFileIntoHash(hash: Hash, full: string): void {
  const fd = openSync(full, 'r');
  try {
    let bytesRead: number;
    while ((bytesRead = readSync(fd, READ_CHUNK, 0, READ_CHUNK.length, null)) > 0) {
      hash.update(bytesRead === READ_CHUNK.length ? READ_CHUNK : READ_CHUNK.subarray(0, bytesRead));
    }
  } finally {
    closeSync(fd);
  }
}

/** sha256 over every file in a skill folder (relative path and bytes), sorted by path. Also returns the newest mtime. */
export function hashFolder(dir: string): { hash: string; modifiedAt: string } {
  const files = folderFiles(dir);
  let newest = 0;
  const parts: string[] = new Array(files.length);
  for (let i = 0; i < files.length; i++) {
    const rel = files[i]!;
    const st = statSync(join(dir, rel));
    if (st.mtimeMs > newest) newest = st.mtimeMs;
    parts[i] = `${rel}\0${st.size}\0${st.mtimeMs}\0${st.ctimeMs}\0${st.ino}`;
  }
  const fingerprint = parts.join('\n');
  const cached = folderHashCache.get(dir);
  if (cached && cached.fingerprint === fingerprint) {
    return { hash: cached.hash, modifiedAt: cached.modifiedAt };
  }

  const hashStart = Date.now();
  const hasher = createHash('sha256');
  for (const rel of files) {
    hasher.update(rel).update('\0');
    streamFileIntoHash(hasher, join(dir, rel));
    hasher.update('\0');
  }
  const result = { hash: hasher.digest('hex'), modifiedAt: new Date(newest).toISOString() };

  // Only cache folders whose newest file settled outside the racy-mtime window so a same-tick edit can never collide.
  if (files.length === 0 || hashStart - newest >= RACY_WINDOW_MS) {
    if (folderHashCache.size >= HASH_CACHE_MAX) {
      const oldest = folderHashCache.keys().next().value;
      if (oldest !== undefined) folderHashCache.delete(oldest);
    }
    folderHashCache.set(dir, { fingerprint, ...result });
  } else if (cached) {
    folderHashCache.delete(dir);
  }
  return result;
}
