// Which skills your agents actually loaded: a rough count from the session logs Claude Code and Codex keep on this
// computer. Read-only: it opens each log of the last `days` days, reads it line by line, and sends nothing anywhere.
//
// A use is one session that loaded the skill, however many times it did:
// - Claude Code (`~/.claude/projects/<project>/<session>.jsonl`): its Skill tool (`"name":"Skill"`), a Read of a
//   `skills/<name>/SKILL.md`, or the person typing `/<name>`;
// - Codex (`~/.codex/sessions/YYYY/MM/DD/*.jsonl`): a tool call whose arguments name `skills/<name>/SKILL.md`. Its
//   instructions list every skill's path too, so only tool calls count.
import { createReadStream, readdirSync, statSync, type Dirent } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export type UsageSource = 'claude-code' | 'codex';

/** One log file's uses: the skills it loaded and when the session last did. */
export type LogUses = { skills: string[]; last: string | null };

/** What `readUsage` found: uses per skill (sessions), the last time each was loaded, and which logs it read. */
export type Usage = {
  days: number;
  since: string;
  sources: { source: UsageSource; sessions: number }[];
  skills: Record<string, { uses: number; last: string }>;
};

const SKILL_MD = /skills\/([A-Za-z0-9._-]+)\/SKILL\.md/g;
const COMMAND = /<command-name>\/([A-Za-z0-9._:-]+)<\/command-name>/g;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The skills one Claude Code log line loaded. */
export function claudeLineSkills(line: string): string[] {
  if (!line.includes('"tool_use"') && !line.includes('<command-name>')) return [];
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
export async function readLog(path: string, source: UsageSource, since: string): Promise<LogUses> {
  const skills = new Set<string>();
  let last: string | null = null;
  const lines = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    const found = source === 'claude-code' ? claudeLineSkills(line) : codexLineSkills(line);
    if (found.length === 0) continue;
    const at = timestampOf(line);
    if (at && at < since) continue;
    for (const s of found) skills.add(s);
    if (at && (!last || at > last)) last = at;
  }
  return { skills: [...skills], last };
}

/** Every `.jsonl` under `dir` changed since `sinceMs`, with its size and time (the cache key). */
export function logFiles(dir: string, sinceMs: number, depth = 4): { path: string; mtimeMs: number; size: number }[] {
  let entries: Dirent[];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const out: { path: string; mtimeMs: number; size: number }[] = [];
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory() && depth > 0) out.push(...logFiles(p, sinceMs, depth - 1));
    else if (e.isFile() && e.name.endsWith('.jsonl')) {
      try { const s = statSync(p); if (s.mtimeMs >= sinceMs) out.push({ path: p, mtimeMs: s.mtimeMs, size: s.size }); } catch { /* gone */ }
    }
  }
  return out;
}

export const USAGE_DIRS: { source: UsageSource; dir: (home: string) => string }[] = [
  { source: 'claude-code', dir: (home) => join(home, '.claude', 'projects') },
  { source: 'codex', dir: (home) => join(home, '.codex', 'sessions') },
];

/** A log already read, kept by its path, size and time so the next read skips it. */
export type UsageCache = Map<string, { key: string; uses: LogUses }>;

/** Uses per skill over the last `days` days, from every agent's logs on this computer. */
export async function readUsage(home: string, { days = 30, now = new Date(), cache }: { days?: number; now?: Date; cache?: UsageCache } = {}): Promise<Usage> {
  const sinceMs = now.getTime() - days * 86_400_000;
  const since = new Date(sinceMs).toISOString();
  const skills: Usage['skills'] = {};
  const sources: Usage['sources'] = [];
  for (const { source, dir } of USAGE_DIRS) {
    const files = logFiles(dir(home), sinceMs);
    let sessions = 0;
    for (const f of files) {
      const key = `${f.mtimeMs}:${f.size}`;
      const hit = cache?.get(f.path);
      // An unchanged log is not read again while the app is open (its window moves by hours at most).
      const uses = hit && hit.key === key ? hit.uses : await readLog(f.path, source, since).catch((): LogUses => ({ skills: [], last: null }));
      cache?.set(f.path, { key, uses });
      sessions += 1;
      for (const s of uses.skills) {
        const row = skills[s] ?? { uses: 0, last: '' };
        row.uses += 1;
        if (uses.last && uses.last > row.last) row.last = uses.last;
        skills[s] = row;
      }
    }
    if (files.length > 0) sources.push({ source, sessions });
  }
  return { days, since, sources, skills };
}
