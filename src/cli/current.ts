// `skiller session --current`: the session a command is running inside. An agent's shell says which session it is; when
// it doesn't, it is the newest log of a session that ran in this folder, or in one above it.
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

type Log = { id: string; at: number };

const newest = (logs: Log[]): string | null => logs.toSorted((a, b) => b.at - a.at)[0]?.id ?? null;

/** Claude Code keeps a folder per working directory: its path with everything but letters and digits as `-`. */
function claudeLogs(home: string, cwd: string): Log[] {
  const folder = join(home, '.claude/projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((f) => f.endsWith('.jsonl'))
    .map((f) => ({ id: `claude-code:${basename(f, '.jsonl')}`, at: statSync(join(folder, f)).mtimeMs }));
}

const CODEX_DAYS = 3;
const HEAD_BYTES = 64 * 1024;

function head(path: string): string {
  const fd = openSync(path, 'r');
  try {
    const bytes = Buffer.alloc(HEAD_BYTES);
    return bytes.toString('utf8', 0, readSync(fd, bytes, 0, HEAD_BYTES, 0));
  } finally {
    closeSync(fd);
  }
}

/** Codex files its logs by day; the first row says the folder. The newest few days hold any session still going. */
function codexLogs(home: string): (Log & { cwd: string })[] {
  const root = join(home, '.codex/sessions');
  if (!existsSync(root)) return [];
  const below = (dir: string): string[] => readdirSync(dir).filter((f) => /^\d+$/.test(f)).toSorted((a, b) => b.localeCompare(a)).map((f) => join(dir, f));
  const days = below(root).slice(0, 2).flatMap(below).slice(0, 2).flatMap(below).slice(0, CODEX_DAYS);
  return days.flatMap((day) => readdirSync(day).filter((f) => f.endsWith('.jsonl')).flatMap((f) => {
    const path = join(day, f);
    const first = head(path);
    const cwd = /"cwd":("(?:[^"\\]|\\.)*")/.exec(first)?.[1];
    const id = /([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl$/.exec(f)?.[1] ?? /"id":"([^"]+)"/.exec(first)?.[1];
    return cwd && id ? [{ id: `codex:${id}`, at: statSync(path).mtimeMs, cwd: String(JSON.parse(cwd)) }] : [];
  }));
}

/** The ids to try, best first. */
export function currentSessions(home: string, cwd: string, env: NodeJS.ProcessEnv): string[] {
  const ids: string[] = [];
  if (env.CODEX_THREAD_ID) ids.push(`codex:${env.CODEX_THREAD_ID}`);
  if (env.CLAUDE_CODE_SESSION_ID) ids.push(`claude-code:${env.CLAUDE_CODE_SESSION_ID}`);
  const codex = codexLogs(home);
  for (let dir = cwd; ; dir = dirname(dir)) {
    const id = newest([...claudeLogs(home, dir), ...codex.filter((l) => l.cwd === dir)]);
    if (id) { ids.push(id); break; }
    // Never past the home folder: a session there is not about this one.
    if (dir === home || dir === dirname(dir)) break;
  }
  return [...new Set(ids)];
}
