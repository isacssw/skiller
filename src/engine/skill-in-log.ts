// The text of a skill as a session got it. Claude Code and Codex put it in the log beside the load, in a message of
// their own that a transcript leaves out. Read-only: it reads one log up to that message.
import { createReadStream } from 'node:fs';
import { basename } from 'node:path';
import { createInterface } from 'node:readline';
import type { SessionAgent } from '../core/sessions.ts';
import { isRecord, isString } from '../lib/guards.ts';

const rec = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});

function firstText(content: unknown): string {
  if (isString(content)) return content;
  const first: unknown = Array.isArray(content) ? content.find((c) => isRecord(c) && isString(c.text)) : null;
  return isRecord(first) && isString(first.text) ? first.text : '';
}

/** Claude Code: "Base directory for this skill: <folder>", then the instructions. */
function fromClaude(row: Record<string, unknown>, skill: string): string | null {
  if (row.type !== 'user' || row.isMeta !== true) return null;
  const [, dir, text] = /^Base directory for this skill: ([^\n]+)\n([\s\S]*)$/.exec(firstText(rec(row.message).content).trimStart()) ?? [];
  return dir && text?.trim() && basename(dir.trim()) === skill ? text.trim() : null;
}

/** Codex: `<skill><name>…</name><path>…</path>`, then the file. */
function fromCodex(row: Record<string, unknown>, skill: string): string | null {
  const p = rec(row.payload);
  if (row.type !== 'response_item' || p.type !== 'message') return null;
  const [, name, text] = /^\s*<skill>\s*<name>([^<]+)<\/name>\s*(?:<path>[^<]*<\/path>\s*)?([\s\S]*?)\s*<\/skill>\s*$/.exec(firstText(p.content)) ?? [];
  return name && text && name.trim() === skill ? text : null;
}

/** The skill's text the log holds for the load at `at` (the first one when it doesn't say); null when it holds none. */
export async function skillInLog(path: string, agent: SessionAgent, skill: string, at: string | null): Promise<string | null> {
  const mark = agent === 'codex' ? '<skill>' : 'Base directory for this skill: ';
  const file = createReadStream(path, { encoding: 'utf8' });
  const rows = createInterface({ input: file, crlfDelay: Infinity });
  try {
    for await (const line of rows) {
      if (!line.includes(mark)) continue;
      let row: unknown;
      try { row = JSON.parse(line); } catch { continue; }
      if (!isRecord(row) || (at !== null && isString(row.timestamp) && row.timestamp < at)) continue;
      const text = agent === 'codex' ? fromCodex(row, skill) : fromClaude(row, skill);
      if (text) return text;
    }
    return null;
  } finally {
    rows.close();
    file.destroy();
  }
}
