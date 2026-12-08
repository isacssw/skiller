// `pnpm lint:private`: no personal information in the repository. Runs in `pnpm lint` (so `pnpm check`) and as its own
// CI step. gitleaks (.gitleaks.toml) looks for secrets; this looks for what identifies a person or their machines.
//
//   node scripts/scan-private.ts                       every file git would commit, text and binary (image metadata too)
//   node scripts/scan-private.ts --history             every blob, commit message and author line on any ref
//   node scripts/scan-private.ts --history --since <rev>   only what the commits in <rev>..HEAD added (CI)
//
// Two kinds of rule:
// - Shapes: a real home folder (/Users/<name>, /home/<name>; use /Users/you), an email outside the example domains,
//   a private or Tailscale IPv4 address, a Tailscale machine name, a UUID (T3 environment and thread ids are UUIDs).
// - Private words: names of people, machines and private repositories. They are never in the repository (a list here,
//   even hashed, would confirm them to anyone with a word list): one per line in `.private-terms` at the root
//   (git-ignored), and in CI the SKILLER_PRIVATE_TERMS secret, one per line. A word matches as a whole token,
//   case-insensitive (`Name's` matches `name`), and a hit names only its number in the list (comments and blank lines not counted).
// A line that has to show a shape (a documented example) goes in ALLOWED, with the reason.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
// `--root <dir>` scans another checkout (the tests use it); the default is this one.
const rootAt = args.indexOf('--root');
const root = (rootAt >= 0 ? args[rootAt + 1] : undefined) ?? fileURLToPath(new URL('..', import.meta.url));

const SHAPES: [string, RegExp][] = [
  ['home folder', /(?<![\w>.~-])\/(?:Users|home)\/(?!(?:you|me|Shared|runner)\b)[A-Za-z][\w.-]*/g],
  ['email', /\b[\w.+-]+@(?!(?:example\.(?:com|org|net)|(?:[\w-]+\.)*[\w-]+\.(?:test|invalid|localhost)|users\.noreply\.github\.com|anthropic\.com)(?![\w-]|\.[\w-]))[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi],
  ['private IPv4', /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}\.\d{1,3}\b/g],
  ['Tailscale name', /\b[\w-]+\.(?!example\b)[\w-]+\.ts\.net\b/g],
  ['UUID', /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi],
];

/** Hits a file may have, each with why it is not personal. */
const ALLOWED: [file: RegExp, hit: RegExp, why: string][] = [
  [/.*/, /^100\.101\.102\.103$/, "Tailscale's own documentation address, the example a team server address is typed as"],
  [/.*/, /^100\.64\.0\.0$/, 'the start of the Tailscale (CGNAT) range, named where the server decides where it may listen'],
  [/.*/, /^support@github\.com$/, "the address Dependabot signs its commits with, not a person"],
  [/.*/, /^noreply@github\.com$/, "GitHub's own committer address on web merges, not a person"],
  [/.*/, /^git@github\.com$/, "the SSH user of every GitHub remote (git@github.com:owner/repo), not a person's address"],
  [/^pnpm-lock\.yaml$/, /.*/, 'package integrity hashes and registry URLs, not people'],
  [/^(?:src\/engine\/evals\/sandbox\.ts|tests\/evals\.test\.ts)$/, /^\/Users\/?$/, 'the folder the sandbox protects, not a person'],
];

type Hit = { where: string; kind: string; text: string };

/** The private words, lowercased: `.private-terms` and SKILLER_PRIVATE_TERMS, one per line, `#` for a comment. */
function privateWords(): Set<string> {
  const file = join(root, '.private-terms');
  const text = `${existsSync(file) ? readFileSync(file, 'utf8') : ''}\n${process.env.SKILLER_PRIVATE_TERMS ?? ''}`;
  return new Set(text.split('\n').map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith('#')));
}

/**
 * `skip`: shapes not checked. A commit's author and committer lines skip them all, and its message skips emails: a
 * contributor's own address there (an author line, a Signed-off-by or Co-authored-by trailer, Dependabot's) is theirs to
 * publish. Private words and terms still count everywhere, so the maintainer's own addresses go in the private terms.
 */
function scan(where: string, file: string, text: string, words: Set<string>, skip: string[] = []): Hit[] {
  const hits: Hit[] = [];
  const allowed = (hit: string): boolean => ALLOWED.some(([f, h]) => f.test(file) && h.test(hit));
  // A hit names the term by its line in the list, never by its letters: CI logs are public.
  const nth = (term: string): string => `#${[...words].indexOf(term) + 1} in your private terms`;
  for (const [kind, shape] of SHAPES.filter(([k]) => !skip.includes(k))) {
    for (const match of text.matchAll(shape)) if (!allowed(match[0])) hits.push({ where, kind, text: match[0] });
  }
  for (const token of new Set(text.toLowerCase().match(/[a-z0-9]+/g) ?? [])) {
    if (words.has(token) && !allowed(token)) hits.push({ where, kind: 'private word', text: nth(token) });
  }
  // A private term with more than letters and digits (an email, a host.domain) matches anywhere in the text.
  const lower = text.toLowerCase();
  for (const term of words) {
    if (/[^a-z0-9]/.test(term) && lower.includes(term)) hits.push({ where, kind: 'private term', text: nth(term) });
  }
  return hits;
}

const git = (...args: string[]): Buffer => execFileSync('git', ['-C', root, ...args], { maxBuffer: 1 << 30 });

function scanTree(words: Set<string>): Hit[] {
  const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').toString('utf8').split('\0').filter(Boolean);
  return files.flatMap((file) => {
    const path = join(root, file);
    if (!existsSync(path)) return [];
    // A tracked symlink is its target path.
    return scan(file, file, lstatSync(path).isSymbolicLink() ? readlinkSync(path) : readFileSync(path).toString('latin1'), words);
  });
}

/** `since`: a commit; only what `since..HEAD` added is read. Without it (or with git's all-zero sha), every ref. */
function scanHistory(words: Set<string>, since: string | undefined): Hit[] {
  // A force push leaves `before` out of the clone: then every ref is read, as on a first push.
  const known = since && !/^0+$/.test(since) && spawnSync('git', ['-C', root, 'cat-file', '-e', `${since}^{commit}`]).status === 0;
  if (since && !known && !/^0+$/.test(since)) console.error(`scan:private: ${since} is not in this clone; reading every ref`);
  const range = known ? [`${since}..HEAD`] : ['--all'];
  const hits: Hit[] = [];
  const meta = git('log', ...range, '--format=%H%x00%an <%ae>%x00%cn <%ce>%x00%B%x01').toString('utf8');
  for (const entry of meta.split('\x01')) {
    const [sha, author, committer, message] = entry.trim().split('\0');
    if (!sha) continue;
    hits.push(...scan(`commit ${sha.slice(0, 8)} metadata`, '', `${author}\n${committer}`, words, SHAPES.map(([k]) => k)));
    hits.push(...scan(`commit ${sha.slice(0, 8)} message`, '', message ?? '', words, ['email']));
  }
  // Every blob those commits had, each read once, through one `git cat-file --batch`.
  const objects = git('rev-list', '--objects', ...range).toString('utf8');
  const listed = execFileSync('git', ['-C', root, 'cat-file', '--batch-check=%(objecttype) %(objectname) %(rest)'], { input: objects, maxBuffer: 1 << 30 }).toString('utf8');
  const blobs = new Map<string, string>();
  for (const line of listed.split('\n')) {
    const [type, sha, ...rest] = line.split(' ');
    if (type === 'blob' && sha && !blobs.has(sha)) blobs.set(sha, rest.join(' '));
  }
  if (!blobs.size) return hits;
  const out = execFileSync('git', ['-C', root, 'cat-file', '--batch'], { input: [...blobs.keys()].join('\n') + '\n', maxBuffer: 2 ** 31 });
  let at = 0;
  while (at < out.length) {
    const eol = out.indexOf(10, at);
    const [sha = '', , size = '0'] = out.subarray(at, eol).toString('utf8').split(' ');
    const body = out.subarray(eol + 1, eol + 1 + Number(size)).toString('latin1');
    at = eol + 1 + Number(size) + 1;
    const file = blobs.get(sha) ?? '';
    hits.push(...scan(`${file} @ blob ${sha.slice(0, 8)}`, file, body, words));
  }
  return hits;
}

const words = privateWords();
const history = args.includes('--history');
const sinceAt = args.indexOf('--since');
const hits = history ? scanHistory(words, sinceAt >= 0 ? args[sinceAt + 1] : undefined) : scanTree(words);
for (const hit of hits) console.error(`${hit.where}: ${hit.kind}: ${hit.text}`);
if (hits.length) {
  console.error(`scan:private: ${hits.length} hit(s). Use a generic example (/Users/you, you@example.com, a sample name), or add an ALLOWED line with the reason.`);
  process.exit(1);
}
console.log(`scan:private: no personal information in ${history ? 'the history' : 'tracked files'}${words.size ? ` (${words.size} private words checked)` : ''}`);
