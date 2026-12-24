// The text of a skill as a session got it when you typed its command or the agent's Skill tool ran. Claude Code and
// Codex put it in the log beside that load, in a message of their own that a transcript leaves out. Read-only: it reads
// one log up to that message, and takes no other: a later load may have sent another text, and another plugin may have a
// skill of the same name. A skill the agent read from its file is in what that read printed (followed.logic.ts).
import { createReadStream } from 'node:fs';
import { basename } from 'node:path';
import { createInterface } from 'node:readline';
import { bareSkill, type SessionAgent, type SkillLoad } from '../core/sessions.ts';
import { isRecord, isString } from '../lib/guards.ts';

const rec = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});
const str = (v: unknown): string => (isString(v) ? v : '');
const blocks = (content: unknown): Record<string, unknown>[] => (isString(content) ? [{ type: 'text', text: content }] : Array.isArray(content) ? content.filter(isRecord) : []);
const texts = (content: unknown): string[] => blocks(content).map((b) => str(b.text)).filter(Boolean);

type Body = { dir: string; text: string };
const CLAUDE_MARK = 'Base directory for this skill: ';

/** Claude Code: "Base directory for this skill: <folder>", then the instructions. What you typed around it may be a block of its own. */
function claudeBody(row: Record<string, unknown>, skill: string): Body | null {
  if (row.type !== 'user' || row.isMeta !== true) return null;
  for (const block of texts(rec(row.message).content)) {
    const [, dir, text] = /^Base directory for this skill: ([^\n]+)\n([\s\S]*)$/.exec(block.trimStart()) ?? [];
    if (dir && text?.trim() && basename(dir.trim()) === skill) return { dir: dir.trim(), text: text.trim() };
  }
  return null;
}

/** Codex: `<skill><name>…</name><path>…</path>`, then the file. The message is the load. */
function codexBody(row: Record<string, unknown>, skill: string): Body | null {
  const p = rec(row.payload);
  if (row.type !== 'response_item' || p.type !== 'message') return null;
  for (const block of texts(p.content)) {
    const [, name, path, text] = /^\s*<skill>\s*<name>([^<]+)<\/name>\s*(?:<path>([^<]*)<\/path>\s*)?([\s\S]*?)\s*<\/skill>\s*$/.exec(block) ?? [];
    if (name && text && bareSkill(name.trim()) === skill) return { dir: path?.trim() ?? '', text };
  }
  return null;
}

/** The full name (`plugin:skill`) a row loads by its Skill tool or a typed command, with the call's id; null when it loads another or none. */
function claudeCall(row: Record<string, unknown>, { skill, via }: SkillLoad): { id: string; name: string } | null {
  const content = rec(row.message).content;
  if (via === 'tool') {
    if (row.type !== 'assistant') return null;
    for (const b of blocks(content)) {
      if (b.type !== 'tool_use' || b.name !== 'Skill') continue;
      const input = rec(b.input);
      const name = (str(input.skill) || str(input.name)).replace(/^\//, '');
      if (bareSkill(name) === skill) return { id: str(b.id), name };
    }
    return null;
  }
  if (row.type !== 'user' || row.isMeta === true) return null;
  const name = /<command-name>\/?([^<\s]+)<\/command-name>/.exec(texts(content).join('\n'))?.[1];
  return name && bareSkill(name) === skill ? { id: '', name } : null;
}

/** A message in the user's turn that is no tool's result and nothing the agent's own program put there: the load before it is over. */
const isTurn = (row: Record<string, unknown>): boolean => row.type === 'user' && row.isMeta !== true && !blocks(rec(row.message).content).some((b) => b.type === 'tool_result');

/** The skill's text the log holds for exactly this load; null when it holds none, or can't say which load a text belongs to. */
export async function skillInLog(path: string, agent: SessionAgent, load: SkillLoad): Promise<string | null> {
  const { skill, at } = load;
  if (load.via === 'file') return null;
  const file = createReadStream(path, { encoding: 'utf8' });
  const rows = createInterface({ input: file, crlfDelay: Infinity });
  /** The load, once its row went by: its body comes after it. */
  let call: { id: string; name: string } | null = null;
  /** The same skill name was loaded again before a body came. */
  let two = false;
  const itsOwn = ({ dir }: Body): boolean => {
    const plugin = call?.name.includes(':') ? call.name.replace(/:[^:]*$/, '') : load.plugin;
    return !plugin || !dir || dir.split('/').includes(plugin);
  };
  try {
    for await (const line of rows) {
      const marked = line.includes(agent === 'codex' ? '<skill>' : CLAUDE_MARK);
      if (!marked && (agent === 'codex' || (!call && !line.includes('"Skill"') && !line.includes('<command-name>')))) continue;
      let row: unknown;
      try { row = JSON.parse(line); } catch { continue; }
      if (!isRecord(row)) continue;
      const here = at === null || row.timestamp === at;
      const body = marked ? (agent === 'codex' ? codexBody : claudeBody)(row, skill) : null;
      if (!call) {
        if (!here) continue;
        // The row is the load itself.
        if (body && itsOwn(body)) return body.text;
        if (agent === 'claude-code') call = claudeCall(row, load);
        continue;
      }
      if (body) {
        const by = str(row.sourceToolUseID);
        // The log says which call sent it; without that, its folder must be the plugin's, and no other call in between.
        if (by && call.id ? by === call.id : !two && itsOwn(body)) return body.text;
        continue;
      }
      if (isTurn(row) || (load.via === 'command' && row.type === 'assistant')) return null;
      if (claudeCall(row, load)) two = true;
    }
    return null;
  } finally {
    rows.close();
    file.destroy();
  }
}
