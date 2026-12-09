// What leaves this Mac when you share a skill or suggest a change: exactly the files of the copy your agents load, by
// their path inside the skill (never an absolute path), with warnings for files that look like secrets and for text
// that names your home folder. Links are never shared. Pure reads, plus the file diff the Inbox and Update show.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hashEntries } from '../../core/hash.ts';
import { SKIP_DIRS } from '../../core/locations.ts';
import { SHARE_LIMITS } from '../../server/protocol.ts';
import type { FileDiff, ManifestFile } from '../types.ts';
import { HERE } from '../../lib/platform.ts';

export type SkillFile = { path: string; data: Buffer };


const SECRET_NAMES: [RegExp, string][] = [
  [/(^|\/)\.env(\.[\w-]+)?$/, 'an .env file usually holds secrets'],
  [/\.(pem|key|p12|pfx|keystore|jks|ppk)$/i, 'looks like a key or certificate file'],
  [/(^|\/)id_(rsa|ed25519|ecdsa|dsa)$/, 'looks like an SSH private key'],
  [/(^|\/)(credentials|secrets?|tokens?)(\.[\w-]+)?$/i, 'its name says it holds secrets'],
  [/(^|\/)\.(npmrc|netrc|pypirc)$/, 'often holds a login token'],
];

const SECRET_TEXT: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'contains a private key'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'contains what looks like an AWS access key'],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}\b/, 'contains what looks like a GitHub token'],
  [/\bxox[abpr]-[A-Za-z0-9-]{10,}/, 'contains what looks like a Slack token'],
  [/\bsk-[A-Za-z0-9_-]{20,}/, 'contains what looks like an API key (sk-…)'],
  [/\b[\w-]*?(api[_-]?key|secret|token|password|passwd)\s*[:=]\s*["']?[A-Za-z0-9_\-/+=]{12,}/i, 'assigns what looks like a secret'],
];

/** The files of a skill folder, as they would be shared, and what is left out (links). */
export function readSkillFiles(dir: string): { files: SkillFile[]; links: string[] } {
  const files: SkillFile[] = [];
  const links: string[] = [];
  const walk = (rel: string): void => {
    for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink() || lstatSync(join(dir, child)).isSymbolicLink()) { links.push(child); continue; }
      if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) walk(child); }
      else if (entry.isFile() && entry.name !== '.DS_Store') files.push({ path: child, data: readFileSync(join(dir, child)) });
    }
  };
  walk('');
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files, links };
}

/** The share's manifest: each file with its warnings, and warnings about the whole (size, links). */
export function manifest(files: SkillFile[], links: string[], homes: string[]): { files: ManifestFile[]; warnings: string[]; blocked: string | null; revision: string } {
  const out = files.map((f): ManifestFile => {
    const warnings = SECRET_NAMES.filter(([re]) => re.test(f.path)).map(([, why]) => why);
    const binary = f.data.includes(0);
    if (binary) warnings.push(`a binary file: check what it is before it leaves ${HERE}`);
    else {
      const text = f.data.toString('utf8');
      for (const [re, why] of SECRET_TEXT) if (re.test(text)) warnings.push(why);
      if (homes.some((h) => h && text.includes(h))) warnings.push('names your home folder: other people would see where things are on your Mac');
    }
    if (f.data.length > SHARE_LIMITS.fileBytes) warnings.push(`over ${SHARE_LIMITS.fileBytes / 1_000_000} MB: the team server refuses it`);
    return { path: f.path, size: f.data.length, warnings };
  });
  const total = files.reduce((n, f) => n + f.data.length, 0);
  const warnings = [
    ...(links.length ? [`${links.length} link${links.length === 1 ? '' : 's'} left out: links are never shared (${links.slice(0, 3).join(', ')}).`] : []),
    ...out.filter((f) => f.warnings.length).map((f) => `${f.path}: ${f.warnings.join('; ')}`),
  ];
  const blocked = !files.some((f) => f.path === 'SKILL.md') ? 'It has no SKILL.md.'
    : files.length > SHARE_LIMITS.files ? `It has ${files.length} files; a share holds at most ${SHARE_LIMITS.files}.`
    : total > SHARE_LIMITS.totalBytes ? `It is ${(total / 1_000_000).toFixed(1)} MB; a share is at most ${SHARE_LIMITS.totalBytes / 1_000_000} MB.`
    : out.some((f) => f.size > SHARE_LIMITS.fileBytes) ? 'A file is too large to share.'
    : null;
  return { files: out, warnings, blocked, revision: hashEntries(files) };
}


/** What changed from `before` to `after`, file by file; files that stayed the same are left out. */
export function diffFiles(before: SkillFile[], after: SkillFile[]): FileDiff[] {
  const a = new Map(before.map((f) => [f.path, f.data]));
  const b = new Map(after.map((f) => [f.path, f.data]));
  const text = (d: Buffer | undefined): string | null => (d === undefined || d.includes(0) ? null : d.toString('utf8'));
  const out: FileDiff[] = [];
  for (const path of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const x = a.get(path);
    const y = b.get(path);
    if (x && y && x.equals(y)) continue;
    out.push({ path, change: !x ? 'added' : !y ? 'removed' : 'modified', before: text(x), after: text(y), binary: Boolean(x?.includes(0) || y?.includes(0)) });
  }
  return out;
}
