// Which skills your agents actually loaded: a rough count from the session logs Claude Code and Codex keep on this
// computer. Read-only: it opens each log of the last `days` days, reads it line by line, and sends nothing anywhere.
//
// A use is one session that loaded the skill, however many times it did:
// - Claude Code (`~/.claude/projects/<project>/<session>.jsonl`): its Skill tool (`"name":"Skill"`), a Read of a
//   `skills/<name>/SKILL.md`, or the person typing `/<name>`;
// - Codex (`~/.codex/sessions/YYYY/MM/DD/*.jsonl`): a tool call whose arguments name `skills/<name>/SKILL.md`. Its
//   instructions list every skill's path too, so only tool calls count.
import { createReadStream, type Dirent } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

type UsageSource = 'claude-code' | 'codex';

/** One log file's uses: the skills it loaded and when the session last did. */
type LogUses = { skills: string[]; last: string | null };

/** What `readUsage` found: uses per skill (sessions), the last time each was loaded, and which logs it read. */
export type Usage = {
  days: number;
  since: string;
  sources: { source: UsageSource; sessions: number }[];
  skills: Record<string, { uses: number; last: string }>;
};

const SKILL_MD = /skills\/([A-Za-z0-9._-]+)\/SKILL\.md/g;
const COMMAND = /<command-name>\/([A-Za-z0-9._:-]+)<\/command-name>/g;
const READ_CONCURRENCY = 8;
const STREAM_CHUNK_BYTES = 256 * 1024;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The skills one Claude Code log line loaded. */
export function claudeLineSkills(line: string): string[] {
  const hasCommand = line.includes('<command-name>');
  const hasToolUse = line.includes('"tool_use"') && (line.includes('"Skill"') || line.includes('SKILL.md'));
  if (!hasCommand && !hasToolUse) return [];
  let row: unknown;
  try { row = JSON.parse(line); } catch { return []; }
  if (!isRecord(row) || !isRecord(row.message)) return [];
  const content = row.message.content;
  const out: string[] = [];
  if (row.type === 'user') {
    const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => (isRecord(c) ? str(c.text) : '')).join('\n') : '';
    for (const m of text.matchAll(COMMAND)) if (m[1]) out.push(m[1].replace(/^[\w-]+:/, ''));
    return out;
  }
  if (row.type !== 'assistant' || !Array.isArray(content)) return [];
  for (const c of content) {
    if (!isRecord(c) || c.type !== 'tool_use' || !isRecord(c.input)) continue;
    if (c.name === 'Skill') { const name = str(c.input.skill) || str(c.input.name); if (name) out.push(name.replace(/^[\w-]+:/, '')); }
    else if (c.name === 'Read') for (const m of str(c.input.file_path).matchAll(SKILL_MD)) if (m[1]) out.push(m[1]);
  }
  return out;
}

/** The skills one Codex log line loaded: only from a tool call, never the instructions that list them. */
export function codexLineSkills(line: string): string[] {
  if (!line.includes('SKILL.md') || !line.includes('call')) return [];
  let row: unknown;
  try { row = JSON.parse(line); } catch { return []; }
  if (!isRecord(row) || row.type !== 'response_item' || !isRecord(row.payload)) return [];
  const p = row.payload;
  if (p.type !== 'function_call' && p.type !== 'custom_tool_call' && p.type !== 'local_shell_call') return [];
  const text = `${str(p.arguments)} ${str(p.input)} ${isRecord(p.action) ? JSON.stringify(p.action) : ''}`;
  return [...text.matchAll(SKILL_MD)].map((m) => m[1] ?? '').filter(Boolean);
}

const timestampOf = (line: string): string | null => /"timestamp":"([^"]+)"/.exec(line)?.[1] ?? null;

/** One log's uses since `since` (ISO): each skill once, and the last time any loaded. */
async function readLog(path: string, source: UsageSource, since: string): Promise<LogUses> {
  const skills = new Set<string>();
  let last: string | null = null;
  const parse = source === 'claude-code' ? claudeLineSkills : codexLineSkills;
  const handleLine = (line: string): void => {
    if (!line) return;
    const found = parse(line);
    if (found.length === 0) return;
    const at = timestampOf(line);
    if (at && at < since) return;
    for (const s of found) skills.add(s);
    if (at && (!last || at > last)) last = at;
  };
  let carry = '';
  for await (const chunk of createReadStream(path, { encoding: 'utf8', highWaterMark: STREAM_CHUNK_BYTES })) {
    const text = carry + String(chunk);
    let start = 0;
    for (;;) {
      const nl = text.indexOf('\n', start);
      if (nl === -1) break;
      const end = nl > start && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
      handleLine(text.slice(start, end));
      start = nl + 1;
    }
    carry = text.slice(start);
  }
  if (carry) handleLine(carry.endsWith('\r') ? carry.slice(0, -1) : carry);
  return { skills: [...skills], last };
}

/** Conservative upper bound (UTC ms, +1 day timezone cushion) for a Codex `YYYY[/MM[/DD]]` folder, or null if not a date folder. */
function codexFolderEndMs(parts: readonly string[]): number | null {
  const y = parts[0];
  if (!y || !/^\d{4}$/.test(y)) return null;
  const year = Number(y);
  if (parts.length === 1) return Date.UTC(year + 1, 0, 2);
  const m = parts[1];
  if (!m || !/^(0[1-9]|1[0-2])$/.test(m)) return null;
  const month = Number(m);
  if (parts.length === 2) return Date.UTC(year, month, 2);
  const d = parts[2];
  if (!d || !/^(0[1-9]|[12]\d|3[01])$/.test(d)) return null;
  return Date.UTC(year, month - 1, Number(d) + 2);
}

type LogFile = { path: string; mtimeMs: number; size: number };

async function mapConcurrent<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

/** Every `.jsonl` under `dir` changed since `sinceMs`, with its size and time (the cache key). */
async function logFiles(dir: string, sinceMs: number, source: UsageSource, depth = 4, dateParts: readonly string[] = []): Promise<LogFile[]> {
  let entries: Dirent[];
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return []; }
  const out: LogFile[] = [];
  const subdirs: { path: string; parts: readonly string[] }[] = [];
  const candidates: string[] = [];
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory() && depth > 0) subdirs.push({ path: p, parts: [...dateParts, e.name] });
    else if (e.isFile() && e.name.endsWith('.jsonl')) candidates.push(p);
  }
  const stats = await mapConcurrent(candidates, READ_CONCURRENCY, async (p): Promise<LogFile | null> => {
    try {
      const s = await stat(p);
      return s.mtimeMs >= sinceMs ? { path: p, mtimeMs: s.mtimeMs, size: s.size } : null;
    } catch {
      return null;
    }
  });
  for (const s of stats) if (s) out.push(s);

  const nested = await mapConcurrent(subdirs, READ_CONCURRENCY, async (sub): Promise<LogFile[]> => {
    if (source === 'codex') {
      const endMs = codexFolderEndMs(sub.parts);
      if (endMs !== null && endMs < sinceMs) {
        try {
          const dirStat = await stat(sub.path);
          if (dirStat.mtimeMs < sinceMs) return [];
        } catch {
          return [];
        }
      }
    }
    return logFiles(sub.path, sinceMs, source, depth - 1, sub.parts);
  });
  for (const list of nested) out.push(...list);
  return out;
}

const USAGE_DIRS: { source: UsageSource; dir: (home: string) => string }[] = [
  { source: 'claude-code', dir: (home) => join(home, '.claude', 'projects') },
  { source: 'codex', dir: (home) => join(home, '.codex', 'sessions') },
];

/** A log already read, kept by its path, size and time so the next read skips it. */
export type UsageCacheEntry = { mtimeMs: number; size: number; uses: LogUses };
export type UsageCache = Map<string, UsageCacheEntry>;

/** Uses per skill over the last `days` days, from every agent's logs on this computer. */
export async function readUsage(home: string, { days = 30, now = new Date(), cache }: { days?: number; now?: Date; cache?: UsageCache } = {}): Promise<Usage> {
  const sinceMs = now.getTime() - days * 86_400_000;
  const since = new Date(sinceMs).toISOString();
  const skills: Usage['skills'] = {};
  const sources: Usage['sources'] = [];
  const seen = new Set<string>();

  for (const { source, dir } of USAGE_DIRS) {
    const files = await logFiles(dir(home), sinceMs, source);
    const toRead: LogFile[] = [];
    const results = new Map<string, LogUses>();
    for (const f of files) {
      seen.add(f.path);
      const hit = cache?.get(f.path);
      // An unchanged log is not read again (its window moves by hours at most).
      if (hit && hit.mtimeMs === f.mtimeMs && hit.size === f.size) results.set(f.path, hit.uses);
      else toRead.push(f);
    }
    const read = await mapConcurrent(toRead, READ_CONCURRENCY, async (f) => {
      const uses = await readLog(f.path, source, since).catch((): LogUses => ({ skills: [], last: null }));
      return { f, uses };
    });
    for (const { f, uses } of read) {
      cache?.set(f.path, { mtimeMs: f.mtimeMs, size: f.size, uses });
      results.set(f.path, uses);
    }
    for (const f of files) {
      const uses = results.get(f.path);
      if (!uses) continue;
      for (const s of uses.skills) {
        const row = skills[s] ?? { uses: 0, last: '' };
        row.uses += 1;
        if (uses.last && uses.last > row.last) row.last = uses.last;
        skills[s] = row;
      }
    }
    if (files.length > 0) sources.push({ source, sessions: files.length });
  }

  if (cache) {
    for (const path of [...cache.keys()]) if (!seen.has(path)) cache.delete(path);
  }
  return { days, since, sources, skills };
}
