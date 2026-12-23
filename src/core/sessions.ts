// What happened with skills in each session, read from the logs Claude Code and Codex keep on this computer.
// Read-only: it opens the logs, and sends nothing anywhere. The parsers live here; src/engine/receipts.ts turns the
// facts into receipts, and keeps the history that outlives the logs.
//
// A month of logs is gigabytes, almost all of it tool output, so a log is scanned as bytes: each row's first bytes say
// what it is, and only the few rows that matter are decoded and parsed.
//
// Who started a session comes from structure where the log has it: a Claude Code subagent (`isSidechain`), a message
// from another session (`origin.kind: peer`), `claude -p` (`entrypoint: sdk-cli`), Codex's `thread_source: subagent`,
// `source: exec`. Tools that drive an agent through its SDK (T3 Code, an editor, a script) all look alike there, so
// for them, and only then: the line T3 Code puts on a message a person didn't type, a folder the system makes for
// temporary files, and the same opening words in several sessions. Skiller's own turns say so themselves: their brief
// opens with `[skiller:…]`, and they run in a folder of Skiller's.
import { createHash } from 'node:crypto';
import { realpathSync, type Dirent } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { isRecord } from '../lib/guards.ts';
import { printedFiles } from './shell-prints.ts';

export type SessionAgent = 'claude-code' | 'codex';

/** you: a person typed the first prompt. agent: another agent started it (a delegated task, a subagent, a script). */
export type StartedBy = 'you' | 'agent';

/**
 * How a skill got in. command: you typed `/name` (or `$name`). tool: the agent's Skill tool. file: the agent opened
 * its SKILL.md, with a read tool or a shell command (`cat`, `sed -n`, …) that prints it.
 */
export type LoadVia = 'command' | 'tool' | 'file';

/** `from`: the log shows it came from a project's own skills folder, or from a plugin (`plugin`: which one). Absent: your home, or not said. */
export type SkillLoad = { skill: string; via: LoadVia; at: string | null; from?: 'project' | 'plugin'; plugin?: string };

/** One prompt a person typed, whole, as it is in the log. Never written to Skiller's history. */
export type SessionPrompt = { turn: number; text: string; at: string | null; /** The log marks it as a command, not words that start with a slash. */ command?: true };

/** What one log says. `prompts` holds only what the session's user turns said, with injected context removed. */
export type SessionFacts = {
  /** `<agent>:<session id>`: stable across reads, safe in a file name after the colon is replaced. */
  id: string;
  agent: SessionAgent;
  /** The log file. */
  path: string;
  /** The folder the session ran in; null when the log doesn't say. */
  cwd: string | null;
  startedAt: string | null;
  endedAt: string | null;
  startedBy: StartedBy;
  prompts: SessionPrompt[];
  /** The skills the agent was shown (name, and the description it saw; '' for a name alone). null: the log doesn't record it. */
  offered: { name: string; description: string }[] | null;
  /** Every load in order. The same skill loaded twice is two entries. */
  loads: SkillLoad[];
};

export type OfferedSkill = NonNullable<SessionFacts['offered']>[number];

/**
 * One log, read. Beyond the facts: `parent`, the session a subagent worked for; `reached`, skills whose folder a tool
 * call named, loaded or not; and what deciding `startedBy` across logs needs.
 */
export type SessionLog = {
  facts: SessionFacts;
  parent: string | null;
  reached: string[];
  /** Driven through the agent's SDK, which doesn't say whether a person typed. */
  sdk: boolean;
  /** A hash of the first prompt's opening words; null for a short one or a command, which people do repeat. */
  opening: string | null;
  /** Where each prompt's row is in the file, so a cache can keep the place and not the words. */
  spots: [start: number, length: number][];
};

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const rec = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const parse = (line: string): Record<string, unknown> => {
  try { const row: unknown = JSON.parse(line); return rec(row); } catch { return {}; }
};
const SKILL_NAME = /^[A-Za-z0-9._-]+$/;
/** The name without its plugin (`anthropic-skills:pdf` is `pdf`). */
export const bareSkill = (name: string): string => name.replace(/^.*:/, '');
/** Where a skill named `acme:pdf` came from: the plugin `acme`. */
const pluginOf = (name: string): Pick<SkillLoad, 'from' | 'plugin'> => (name.includes(':') ? { from: 'plugin', plugin: name.replace(/:[^:]*$/, '') } : {});

// --- What a person typed

/** Whole messages a tool wrote in the user's turn. */
const NOT_TYPED = [
  /^\[T3 Code: [^\]]*\bnot (?:from )?the user\b[^\]]*\]/,
  /^Delegated task node:/,
  /^Background command completed \(exit /,
  /^Update on pull request #\d+ \(/,
  /^Pull request #\d+ \([^)]*\) was [^\n]*T3 Code stopped watching/,
  /^The thread you launched, \[/,
  /^Context handoff \(/,
  /^This session is being continued from a previous conversation/,
  /^\[Request interrupted by user/,
  /^Caveat: The messages below were generated by the user while running local commands/,
  /^# AGENTS\.md instructions for /,
  /^<(?:task-notification|local-command-(?:stdout|stderr|caveat)|bash-(?:input|stdout|stderr)|user_instructions|environment_context|turn_aborted|subagent_notification|skill|INSTRUCTIONS|cross-session-message|teammate-message)\b/,
];
const INJECTED = [
  /<system-reminder>[\s\S]*?<\/system-reminder>/g,
  /<t3_context\b[\s\S]*?<\/t3_context>/g,
  /<environment_context>[\s\S]*?<\/environment_context>/g,
  /<ide_(?:opened_file|selection)>[\s\S]*?<\/ide_(?:opened_file|selection)>/g,
  /\[Attached (?:image|file) "[^"\n]*" is saved at: [^\]\n]*\]/g,
  /\[(?:Image|File|Attachment): [^\]\n]*; ref=[^\]\n]*\]/g,
  /\[Image #\d+\]/g,
  /\[Image: source: [^\]\n]*\]/g,
  /\[User attached one or more files without additional text\.[^\]]*\]/g,
];
/** The line that says another agent or a schedule wrote the message, not the person whose session it is. */
const FROM_AGENT = /^\s*\[T3 Code: [^\]]*\bnot (?:from )?the user\b[^\]]*\]/;
/**
 * A whole message another agent, a schedule or a program put in the user's turn: a delegated task's report, a finished
 * command, a pull request that changed. Not the person's words, and it can show that something was done.
 */
const REPORT = /^\s*(?:\[T3 Code: [^\]]*\bnot (?:from )?the user\b[^\]]*\]|Delegated task node:|Background command completed \(exit |Update on pull request #\d+ \(|Pull request #\d+ \([^)]*\) was |The thread you launched, \[|<(?:task-notification|subagent_notification|cross-session-message|teammate-message|agent-message)\b)/;
/** A handoff opens a thread's next session; the thread's own id says who opened the thread. */
const HANDED_ON_BY_AGENT = /^\s*Context handoff \([^\n]*\n[^\n]*Thread: (?:mcp|thread):/;

/** The tag Skiller opens every brief of its own with, whichever agent runs it. */
const FROM_SKILLER = /^\[skiller:/;

const COMMAND = /<command-name>\/?([^<\s]+)<\/command-name>/;

/** What the person typed in one user message: `/name args` for a command, '' when they typed none of it. */
export function typedText(raw: string): string {
  const command = COMMAND.exec(raw);
  if (command && /^\s*<command-/.test(raw)) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(raw)?.[1] ?? '';
    return `/${command[1] ?? ''} ${typedText(args)}`.trim();
  }
  let text = raw;
  for (const pattern of INJECTED) text = text.replace(pattern, '');
  text = text.trim();
  return NOT_TYPED.some((pattern) => pattern.test(text)) ? '' : text;
}

/** The text of a message, and its blocks apart: a loaded skill's body arrives as one more block. */
function blocks(content: unknown): string[] {
  if (typeof content === 'string') return [content];
  return list(content).map((c) => str(rec(c).text)).filter(Boolean);
}

// --- Which folder a SKILL.md is in

const untemp = (path: string): string => path.replace(/^\/private(?=\/(?:var|tmp)\/)/, '');
/** Folders the system or an agent makes for temporary work, not ones a person opens a project in. */
const isScratch = (path: string): boolean => /^\/(?:var\/folders|tmp\/claude-\d+)\//.test(untemp(path));
const isTemp = (path: string): boolean => /^\/(?:var\/folders|tmp|var\/tmp)\//.test(untemp(path));
/** The folders Skiller makes for its own agent turns (`trialFolder` in src/engine/evals/trial.ts). No person works in one. */
const isSkillers = (path: string): boolean => isTemp(path) && /\/skiller-(?:review|check|answer|edit|draft|trial|ref)(?:-[^/]+)?-[A-Za-z0-9]{6}(?:\/|$)/.test(path);
const within = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}/`);

const homes = new Map<string, ReadonlySet<string>>();
/** Your home, and where its agent folders really are: a `~/.agents` linked from a dotfiles repository is still yours. */
function homeFolders(home: string): ReadonlySet<string> {
  const known = homes.get(home);
  if (known) return known;
  const all = new Set([untemp(home)]);
  for (const agent of ['.claude', '.agents', '.codex', '.cursor']) {
    try { const real = realpathSync(join(home, agent)); if (basename(real) === agent) all.add(untemp(dirname(real))); } catch { /* not here */ }
  }
  homes.set(home, all);
  return all;
}

const LOADED_FROM = /^(.*)\/\.(?:claude|agents|codex|cursor)\/(?:skills\/(?:\.system\/|synced\/[^/]+\/)?|(plugins)\/(?:cache\/[^/]+\/([^/]+)|synced)\/.*?\/skills\/(?:\.[^/]+\/)?)([^/]+)\/SKILL\.md$/;

/**
 * The skill a SKILL.md is, when it sits where an agent loads skills from: your home, a project, a plugin. A skill's
 * source in some checkout, or a copy in a temporary folder the session doesn't run in, is work on it, not use of it.
 */
export function loadedSkill(path: string, { cwd, home }: { cwd: string | null; home: string }): Pick<SkillLoad, 'skill' | 'from' | 'plugin'> | null {
  const m = LOADED_FROM.exec(untemp(path));
  const skill = m?.[4] ?? '';
  if (!m || !SKILL_NAME.test(skill)) return null;
  const base = m[1] ?? '';
  if (homeFolders(home).has(base)) return m[2] ? { skill, from: 'plugin', ...(m[3] ? { plugin: m[3] } : {}) } : { skill };
  if (m[2]) return null;
  const here = cwd === null ? null : untemp(cwd);
  if (isTemp(path) && !(here && (within(here, base) || within(base, here)))) return null;
  return { skill, from: 'project' };
}

// --- One log

const HEAD_BYTES = 700;
const CHUNK_BYTES = 1024 * 1024;
const TAIL_BYTES = 128 * 1024;
const OPENING_CHARS = 60;

type Pending = { loads: SkillLoad[]; quiet: boolean };
type Row = { head: string; text: () => string; has: (needle: string) => boolean; spot: [number, number] };

/** Everything one log's rows add up to. Each parser below feeds it. */
class Reading {
  cwd: string | null = null;
  startedBy: StartedBy | null = null;
  sdk = false;
  id: string | null = null;
  readonly prompts: SessionPrompt[] = [];
  readonly spots: [number, number][] = [];
  readonly loads: (SkillLoad & { tag?: 'call' | 'item' })[] = [];
  readonly offered = new Map<string, OfferedSkill>();
  readonly pending = new Map<string, Pending>();
  readonly reached = new Set<string>();
  private readonly calls = new Set<string>();
  sawListing = false;
  sawItems = false;
  readonly home: string;

  constructor(home: string) { this.home = home; }

  /** A user message. Only the first says who started the session. */
  message(raw: string, at: string | null, spot: [number, number], command = false): void {
    const text = typedText(raw);
    if (this.startedBy === null) {
      if (FROM_AGENT.test(raw) || HANDED_ON_BY_AGENT.test(raw) || FROM_SKILLER.test(text)) this.startedBy = 'agent';
      else if (text) this.startedBy = 'you';
    }
    if (!text) return;
    this.prompts.push({ turn: this.prompts.length + 1, text, at, ...(command ? { command } : {}) });
    this.spots.push(spot);
  }

  offer(skills: OfferedSkill[]): void {
    this.sawListing = true;
    for (const s of skills) if (s.description || !this.offered.has(s.name)) this.offered.set(s.name, s);
  }

  /** Counts loads now, and takes them back if the call's result says it failed. A log copied into itself counts once. */
  call(id: string, loads: SkillLoad[], { tag, command = '' }: { tag?: 'call' | 'item'; command?: string } = {}): void {
    if (loads.length === 0 || (id && this.calls.has(id))) return;
    if (id) this.calls.add(id);
    const added = loads.map((l) => (tag ? { ...l, tag } : l));
    this.loads.push(...added);
    if (id) this.pending.set(id, { loads: added, quiet: /2>\s*(?:\/dev\/null|&-)|&>\s*\/dev\/null/.test(command) });
  }

  result(id: string, output: string, failed: boolean): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    for (const l of pending.loads) if (!shown(output, { failed, quiet: pending.quiet, skill: l.skill })) this.drop(l);
  }

  private drop(load: SkillLoad): void {
    const at = this.loads.indexOf(load);
    if (at !== -1) this.loads.splice(at, 1);
  }

  /** The skills a shell command showed the agent, and every skill folder it named. */
  shell(command: string, cwd: string | null, at: string | null): SkillLoad[] {
    this.mentions(command);
    if (!command.includes('SKILL.md')) return [];
    const out = new Map<string, SkillLoad>();
    for (const path of printedFiles(command, { cwd, home: this.home })) {
      const skill = loadedSkill(path, { cwd: cwd ?? this.cwd, home: this.home });
      if (skill) out.set(skill.skill, { ...skill, via: 'file', at });
    }
    return [...out.values()];
  }

  mentions(text: string): void {
    for (const m of text.matchAll(/skills\/(?:\.system\/)?([A-Za-z0-9._-]+)/g)) if (m[1]) this.reached.add(m[1]);
    for (const m of text.matchAll(/([A-Za-z0-9._-]+)\/SKILL\.md/g)) if (m[1]) this.reached.add(m[1]);
  }
}

/**
 * Whether a call's output shows the skill. A failed call can have shown it (`cat SKILL.md; grep …` ends in 1), and one
 * that passed can have missed it (`cat gone/SKILL.md 2>/dev/null`). `quiet`: the command hides its errors.
 */
function shown(output: string, { failed, quiet, skill }: { failed: boolean; quiet: boolean; skill: string }): boolean {
  const names = [...output.matchAll(/^\s*(?:\d+\s+)?name:\s*["']?([^"'\s]+)/gm)].map((m) => m[1]);
  if (names.includes(skill)) return true;
  if (failed) return names.length > 0 || /^---\s*$/m.test(output);
  if (quiet && !/persisted-output|Output too large|truncated/i.test(output)) return false;
  return !output.split('\n').some((l) => l.includes(`${skill}/SKILL.md`) && /No such file|Permission denied|Operation not permitted/.test(l));
}

/** `- name: description` lines, split at the names the listing says it has, because a description may hold its own list. */
function listing(content: string, names: string[]): OfferedSkill[] {
  const out: OfferedSkill[] = [];
  let next = 0;
  for (const line of content.split('\n')) {
    const name = names[next];
    if (name !== undefined ? line === `- ${name}` || line.startsWith(`- ${name}:`) : names.length === 0 && /^- [A-Za-z0-9._:-]+(?::|$)/.test(line)) {
      const m = name === undefined ? /^- ([A-Za-z0-9._:-]*[A-Za-z0-9._-])(?::\s*(.*))?$/.exec(line) : null;
      const found = name ?? m?.[1] ?? '';
      out.push({ name: found, description: name === undefined ? m?.[2] ?? '' : line.slice(name.length + 3).trim() });
      next++;
    } else {
      const last = out.at(-1);
      if (last && line) last.description += `\n${line}`;
    }
  }
  const have = new Set(out.map((s) => s.name));
  return [...out, ...names.filter((n) => !have.has(n)).map((name) => ({ name, description: '' }))];
}

function claudeRow(read: Reading, row: Row): void {
  const { head } = row;
  // Bookkeeping rows open with their type; the ones of a conversation carry a parent first.
  const type = /^\{"type":"([a-z-]+)"/.exec(head)?.[1];
  if (type && !['user', 'assistant', 'attachment', 'system'].includes(type)) return;
  const attachment = /"attachment":\{"type":"([a-z_]+)"/.exec(head)?.[1];
  if (attachment && attachment !== 'skill_listing' && attachment !== 'queued_command') return;
  const isUser = !attachment && head.includes('"type":"user"');
  if (isUser && head.includes('"tool_result"')) {
    if (read.pending.size === 0) return;
    const id = /"tool_use_id":"([^"]+)"/.exec(head)?.[1];
    if (id && !read.pending.has(id)) return;
  } else if (!isUser && !attachment && read.cwd !== null && !row.has('SKILL.md') && !row.has('"Skill"') && !row.has('skills/') && !row.has('Unknown s')) return;
  const d = parse(row.text());
  const at = str(d.timestamp) || null;
  if (read.cwd === null && typeof d.cwd === 'string') {
    read.cwd = d.cwd;
    const entrypoint = str(d.entrypoint);
    // `sdk-cli` is `claude -p`: a script, or an agent's shell. The others may have a person behind them.
    if (d.isSidechain === true || entrypoint === 'sdk-cli') read.startedBy = 'agent';
    read.sdk = entrypoint !== '' && entrypoint !== 'cli' && !/^claude-(?:vscode|desktop|jetbrains)/.test(entrypoint);
  }
  const cwd = typeof d.cwd === 'string' ? d.cwd : read.cwd;
  const content = rec(d.message).content;

  if (d.type === 'attachment') {
    const a = rec(d.attachment);
    if (a.type === 'skill_listing') read.offer(listing(str(a.content), list(a.names).filter((n) => typeof n === 'string')));
    // Typed while the agent was working: the only place the log keeps it.
    else if (a.commandMode === 'prompt' && a.isMeta !== true && !isRecord(a.origin)) for (const text of blocks(a.prompt).slice(0, 1)) read.message(text, at, row.spot);
    return;
  }
  if (d.type === 'user') {
    if (d.isCompactSummary === true) return;
    let results = false;
    for (const c of list(content)) {
      const b = rec(c);
      if (b.type !== 'tool_result') continue;
      results = true;
      const output = typeof b.content === 'string' ? b.content : blocks(b.content).join('\n');
      read.result(str(b.tool_use_id), output, b.is_error === true);
    }
    if (results) return;
    const texts = blocks(content);
    const text = texts.join('\n');
    if (d.isMeta === true) {
      // The skill's own body, sent after `/name` or after its Skill tool. It can arrive with what was typed around it.
      const from = /(?:^|\n)Base directory for this skill: ([^\n]+)/.exec(text)?.[1]?.trim();
      if (!from) return;
      const skill = loadedSkill(`${from}/SKILL.md`, { cwd, home: read.home }) ?? { skill: basename(from) };
      const last = read.loads.findLast((l) => l.skill === skill.skill);
      const prompt = read.prompts.at(-1);
      if (last && (typeof d.sourceToolUseID === 'string' || last.at === null || prompt?.at === null || last.at >= (prompt?.at ?? ''))) {
        if (skill.from) last.from = skill.from;
        if (skill.plugin) last.plugin ??= skill.plugin;
      } else read.loads.push({ ...skill, via: typeof d.sourceToolUseID === 'string' ? 'tool' : 'command', at });
      const typed = texts.filter((t) => !t.trimStart().startsWith('Base directory for this skill:')).map(typedText).filter(Boolean).join('\n');
      if (typed && prompt && prompt.text === `/${skill.skill}`) { prompt.text = `${prompt.text} ${typed}`; read.spots.push(row.spot); }
      return;
    }
    const unknown = /^<local-command-stdout>Unknown (?:skill|slash command|command): \/?([^\s<]+)/.exec(text)?.[1];
    if (unknown) {
      const i = read.loads.findLastIndex((l) => l.via === 'command' && l.skill === bareSkill(unknown));
      if (i !== -1) read.loads.splice(i, 1);
      return;
    }
    if (rec(d.origin).kind === 'peer') { read.startedBy ??= 'agent'; return; }
    const command = /^\s*<command-/.test(text) ? COMMAND.exec(text)?.[1] : undefined;
    // Several blocks are one message, except the pasted files and pictures, which hold no text.
    read.message(text, at, row.spot, command !== undefined);
    if (command) read.loads.push({ skill: bareSkill(command), via: 'command', at, ...pluginOf(command) });
    return;
  }
  if (d.type !== 'assistant') return;
  for (const c of list(content)) {
    const b = rec(c);
    if (b.type !== 'tool_use') continue;
    const input = rec(b.input);
    const id = str(b.id);
    if (b.name === 'Skill') {
      const name = str(input.skill) || str(input.name);
      if (name) read.call(id, [{ skill: bareSkill(name.replace(/^\//, '')), via: 'tool', at, ...pluginOf(name) }]);
    } else if (b.name === 'Bash') read.call(id, read.shell(str(input.command), cwd, at), { command: str(input.command) });
    else {
      const path = str(input.file_path);
      if (path) read.mentions(path);
      if (b.name !== 'Read' || !path.endsWith('/SKILL.md')) continue;
      const slice = Number(input.offset ?? 0) > 10 || (input.limit !== undefined && Number(input.limit) < 20);
      const skill = slice ? null : loadedSkill(path, { cwd, home: read.home });
      if (skill) read.call(id, [{ ...skill, via: 'file', at }]);
    }
  }
}

/** Codex's "Available skills" block: `- name: description (file: r1/name/SKILL.md)`. */
function codexListing(text: string): OfferedSkill[] | null {
  const from = text.indexOf('### Available skills');
  if (from === -1) return null;
  const block = text.slice(from).split('\n').slice(1);
  const out: OfferedSkill[] = [];
  for (const line of block) {
    if (/^(?:#|<\/)/.test(line)) break;
    const m = /^- (.+?): (.*)$/.exec(line);
    if (m?.[1]) out.push({ name: m[1], description: (m[2] ?? '').replace(/\s*\(file: [^)]*\)\s*$/, '') });
  }
  return out;
}

/** The commands in a Codex tool call: shell arguments, or a script that calls `exec_command({ cmd: "…" })`. */
function codexCommands(p: Record<string, unknown>): { command: string; cwd: string | null }[] {
  const shellWords = (v: unknown): string => (typeof v === 'string' ? v : str(list(v).at(-1)));
  if (isRecord(p.action)) return [{ command: shellWords(p.action.command), cwd: str(p.action.working_directory) || null }];
  if (p.type === 'function_call') {
    const a = parse(str(p.arguments));
    return [{ command: shellWords(a.cmd ?? a.command), cwd: str(a.workdir) || null }];
  }
  const script = str(p.input);
  return [...script.matchAll(/\bcmd"?\s*:\s*("(?:[^"\\]|\\.)*")/g)].map((m) => {
    try { const command: unknown = JSON.parse(m[1] ?? '""'); return { command: str(command), cwd: null }; } catch { return { command: '', cwd: null }; }
  });
}

function codexRow(read: Reading, row: Row): void {
  const { head } = row;
  const isMessage = head.includes('"type":"message"');
  const isCall = /"type":"(?:function_call|custom_tool_call|local_shell_call)"/.test(head);
  const isResult = /"type":"(?:function|custom_tool)_call_output"/.test(head);
  const isItem = head.includes('"CommandExecution"');
  if (isItem) read.sawItems = true;
  if (head.includes('"session_meta"')) { /* always read */ }
  else if (isMessage) { if (!head.includes('"role":"user"') && !(head.includes('"role":"developer"') && row.has('### Available skills'))) return; }
  else if (isCall || isItem) { if (!row.has('SKILL.md') && !row.has('skills/')) return; }
  else if (!isResult || read.pending.size === 0) return;
  const d = parse(row.text());
  const p = rec(d.payload);
  const at = str(d.timestamp) || null;
  if (d.type === 'session_meta') {
    read.id ??= str(p.id) || null;
    read.cwd ??= str(p.cwd) || null;
    if (p.thread_source === 'subagent' || isRecord(p.source) || p.source === 'exec' || p.originator === 'codex_exec') read.startedBy ??= 'agent';
    const shownThere = codexListing(str(p.instructions) || str(rec(p.base_instructions).text));
    if (shownThere) read.offer(shownThere);
    return;
  }
  if (isItem) {
    const item = rec(p.item);
    const command = Array.isArray(item.command) ? str(item.command.at(-1)) : str(item.command);
    const cwd = str(item.cwd).replace(/^file:\/\//, '') || read.cwd;
    const id = `item:${str(item.id)}`;
    read.call(id, read.shell(command, cwd, at), { tag: 'item', command });
    read.result(id, str(item.aggregated_output), item.status === 'failed' || (typeof item.exit_code === 'number' && item.exit_code !== 0));
    return;
  }
  if (isCall) {
    const commands = codexCommands(p);
    read.call(str(p.call_id), commands.flatMap((c) => read.shell(c.command, c.cwd ?? read.cwd, at)), { tag: 'call', command: commands.map((c) => c.command).join('\n') });
    return;
  }
  if (isResult) {
    const output = typeof p.output === 'string' ? p.output : blocks(p.output).join('\n');
    const code = /exited with code (\d+)|"exit_code":\s*(\d+)/.exec(output);
    read.result(str(p.call_id), output.replaceAll('\\n', '\n'), Number(code?.[1] ?? code?.[2] ?? 0) !== 0);
    return;
  }
  const text = blocks(p.content).join('\n');
  const shownHere = codexListing(text);
  if (shownHere) read.offer(shownHere);
  if (p.role !== 'user') return;
  // `$name` makes Codex send the skill's text itself.
  const sent = /^\s*<skill>\s*<name>([^<]+)<\/name>(?:\s*<path>([^<]+)<\/path>)?/.exec(text);
  const name = sent?.[1]?.trim();
  if (name) {
    const { from, plugin } = { ...pluginOf(name), ...loadedSkill(sent?.[2]?.trim() ?? '', { cwd: read.cwd, home: read.home }) };
    read.loads.push({ skill: bareSkill(name), via: 'command', at, ...(from ? { from } : {}), ...(plugin ? { plugin } : {}) });
    return;
  }
  read.message(text, at, row.spot);
}

/** A copy. A short piece V8 cuts from a long text keeps all of that text in memory, and thousands of logs add up. */
const own = (text: string): string => Buffer.from(text).toString();

const isoIn = (text: string, last: boolean): string | null => {
  const all = [...text.matchAll(/"timestamp":\s*"(\d{4}-\d\d-\d\dT[^"]+)"/g)];
  const found = (last ? all.at(-1) : all[0])?.[1];
  return found ? own(found) : null;
};

const openingOf = (prompts: SessionPrompt[]): string | null => {
  const text = prompts[0]?.text.replace(/\s+/g, ' ') ?? '';
  return text.length < OPENING_CHARS || text.startsWith('/') ? null : createHash('sha256').update(text.slice(0, OPENING_CHARS)).digest('hex').slice(0, 16);
};

const fallbackId = (path: string, agent: SessionAgent): string => {
  const name = basename(path, '.jsonl');
  return agent === 'codex' ? /[0-9a-f]{8}-[0-9a-f-]{27}$/.exec(name)?.[0] ?? name.replace(/^rollout-(?:\d{4}-\d\d-\d\dT[\d-]{8}-)?/, '') : name;
};

/** Buffers no read is using: thousands of logs share a few, so a cold read stays small. */
const spare: Buffer[] = [];

/** Runs `onRow` on each line of a file, without decoding it. The bytes are only good during the call. Returns the file's two ends as text, and when it was last written. */
async function eachLine(path: string, onRow: (buffer: Buffer, start: number, end: number, offset: number) => void): Promise<{ first: string; last: string; writtenAt: string | null }> {
  const file = await open(path, 'r');
  let buffer = spare.pop() ?? Buffer.allocUnsafe(CHUNK_BYTES);
  try {
    let held = 0;
    let offset = 0;
    for (;;) {
      if (held === buffer.length) { const bigger = Buffer.allocUnsafe(buffer.length * 2); buffer.copy(bigger, 0, 0, held); buffer = bigger; }
      const { bytesRead } = await file.read(buffer, held, buffer.length - held, offset + held);
      const size = held + bytesRead;
      const filled = buffer.subarray(0, size);
      let start = 0;
      for (let nl = filled.indexOf(10, held); nl !== -1; nl = filled.indexOf(10, start)) {
        if (nl > start) onRow(buffer, start, nl, offset + start);
        start = nl + 1;
      }
      if (bytesRead === 0) {
        if (size > start) onRow(buffer, start, size, offset + start);
        offset += size;
        break;
      }
      buffer.copyWithin(0, start, size);
      offset += start;
      held = size - start;
    }
    const end = async (from: number): Promise<string> => buffer.toString('utf8', 0, (await file.read(buffer, 0, TAIL_BYTES, from)).bytesRead);
    return { first: await end(0), last: await end(Math.max(0, offset - TAIL_BYTES)), writtenAt: offset > 0 ? (await file.stat()).mtime.toISOString() : null };
  } finally {
    if (buffer.length <= 8 * CHUNK_BYTES && spare.length < READ_CONCURRENCY) spare.push(buffer);
    await file.close();
  }
}

/** Reads one log. Throws when the file can't be read. */
export async function readSessionLog(path: string, agent: SessionAgent, home: string): Promise<SessionLog> {
  const read = new Reading(home);
  const onRow = agent === 'claude-code' ? claudeRow : codexRow;
  const ends = await eachLine(path, (buffer, start, end, offset) => {
    const bytes = buffer.subarray(start, end);
    onRow(read, {
      head: buffer.toString('latin1', start, Math.min(end, start + HEAD_BYTES)),
      text: () => buffer.toString('utf8', start, end),
      has: (needle) => bytes.includes(needle),
      spot: [offset, end - start],
    });
  });
  // A script that works in a scratch folder is an agent's; a person opens a project.
  if (read.cwd !== null && (isSkillers(read.cwd) || (read.sdk && isScratch(read.cwd)))) read.startedBy = 'agent';
  const loads = read.loads.filter((l) => !read.sawItems || l.tag !== 'call').map(({ skill, via, at, from, plugin }): SkillLoad => ({ skill: own(skill), via, at, ...(from ? { from } : {}), ...(plugin ? { plugin: own(plugin) } : {}) }));
  const inSubagents = /^(.*)\/([^/]+)\/subagents\//.exec(path);
  return {
    facts: {
      id: `${agent}:${read.id ?? fallbackId(path, agent)}`, agent, path, cwd: read.cwd,
      // A last row longer than the tail read hides its own time: the file's is as good.
      startedAt: isoIn(ends.first, false), endedAt: isoIn(ends.last, true) ?? ends.writtenAt, startedBy: read.startedBy ?? 'you',
      prompts: read.prompts.map((p) => ({ ...p, text: own(p.text) })), offered: read.sawListing ? [...read.offered.values()] : null, loads,
    },
    parent: agent === 'claude-code' && inSubagents ? `claude-code:${inSubagents[2] ?? ''}` : null,
    reached: [...read.reached].map(own), sdk: read.sdk, opening: openingOf(read.prompts), spots: read.spots,
  };
}

/** Reads the prompts back from the places a cache kept. */
export async function readPrompts(path: string, agent: SessionAgent, home: string, spots: SessionLog['spots']): Promise<SessionPrompt[]> {
  const read = new Reading(home);
  const file = await open(path, 'r');
  try {
    for (const spot of spots) {
      const bytes = Buffer.alloc(spot[1]);
      await file.read(bytes, 0, spot[1], spot[0]);
      const line = bytes.toString('utf8');
      (agent === 'claude-code' ? claudeRow : codexRow)(read, { head: bytes.toString('latin1', 0, HEAD_BYTES), text: () => line, has: (n) => line.includes(n), spot });
    }
  } finally {
    await file.close();
  }
  return read.prompts;
}

// --- Every log

type LogFile = { path: string; agent: SessionAgent; mtimeMs: number; size: number };

const READ_CONCURRENCY = 8;
const LOG_DIRS: { agent: SessionAgent; dir: string[] }[] = [
  { agent: 'claude-code', dir: ['.claude', 'projects'] },
  { agent: 'codex', dir: ['.codex', 'sessions'] },
  // Where Codex moves a session you archive: it happened all the same.
  { agent: 'codex', dir: ['.codex', 'archived_sessions'] },
];

export async function mapConcurrent<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let i = next++; i < items.length; i = next++) {
      const item = items[i];
      if (item !== undefined) results[i] = await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

/** Every `.jsonl` under `dir`. Every folder is walked: a resumed Codex session appends to its first day's file. */
async function logsIn(dir: string, agent: SessionAgent, depth = 4): Promise<LogFile[]> {
  let entries: Dirent[];
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return []; }
  const files = entries.filter((e) => e.isFile() && e.name.endsWith('.jsonl')).map((e) => join(dir, e.name));
  const found = await mapConcurrent(files, READ_CONCURRENCY, async (path): Promise<LogFile[]> => {
    try {
      const s = await stat(path);
      return [{ path, agent, mtimeMs: s.mtimeMs, size: s.size }];
    } catch { return []; }
  });
  const folders = depth > 0 ? entries.filter((e) => e.isDirectory()).map((e) => join(dir, e.name)) : [];
  const nested = await mapConcurrent(folders, READ_CONCURRENCY, (sub) => logsIn(sub, agent, depth - 1));
  return [...found.flat(), ...nested.flat()];
}

/** Every session log in `home`. */
async function sessionLogFiles(home: string): Promise<LogFile[]> {
  const lists = await Promise.all(LOG_DIRS.map(({ agent, dir }) => logsIn(join(home, ...dir), agent)));
  return lists.flat();
}

const SUBAGENTS = /\/([^/]+)\/subagents\//;

/** The ids of every session on disk, however old, whose own id starts with `start`: from the files' names, without reading them. */
export async function sessionIdsFrom(home: string, start: string): Promise<string[]> {
  const files = await sessionLogFiles(home);
  return [...new Set(files.filter((f) => !SUBAGENTS.test(f.path)).map((f) => ({ agent: f.agent, id: fallbackId(f.path, f.agent) })).filter((s) => s.id.startsWith(start)).map((s) => `${s.agent}:${s.id}`))];
}

/** A log already read, good while the file keeps its size and time. `hasPrompts` is false for one that came from disk. */
export type CachedLog = { mtimeMs: number; size: number; log: SessionLog; hasPrompts: boolean };

/** Logs already read, by path. Thousands of sessions are shown the same few listings, so each is kept once. */
export class SessionCache {
  readonly logs = new Map<string, CachedLog>();
  private readonly skills = new Map<string, OfferedSkill>();
  private readonly listings = new Map<string, OfferedSkill[]>();

  keep(path: string, entry: CachedLog): void {
    const { facts } = entry.log;
    if (facts.offered) facts.offered = this.shared(facts.offered);
    this.logs.set(path, entry);
  }

  private shared(offered: OfferedSkill[]): OfferedSkill[] {
    const digest = createHash('sha256').update(JSON.stringify(offered)).digest('hex');
    const known = this.listings.get(digest);
    if (known) return known;
    const kept = offered.map((s) => {
      const key = own(`${s.name}\n${s.description}`);
      const same = this.skills.get(key) ?? { name: own(s.name), description: own(s.description) };
      this.skills.set(key, same);
      return same;
    });
    this.listings.set(digest, kept);
    return kept;
  }
}

/**
 * Reads every log in `home` changed since `sinceMs`, taking what `cache` already has; with `id`, only that session's and
 * its subagents'. A log that can't be read is left out, and tried again next time. `changed`: the cache is worth writing
 * again. It keeps every log that is still on disk, so a short look back doesn't throw away what a long one read.
 */
export async function readSessions(home: string, { sinceMs, cache, id }: { sinceMs: number; cache: SessionCache; id?: string }): Promise<{ logs: SessionLog[]; files: number; changed: boolean }> {
  const onDisk = await sessionLogFiles(home);
  const bare = id?.slice(id.indexOf(':') + 1);
  const files = onDisk.filter((f) => f.mtimeMs >= sinceMs && (bare === undefined || fallbackId(f.path, f.agent) === bare || SUBAGENTS.exec(f.path)?.[1] === bare));
  let changed = false;
  const read = await mapConcurrent(files, READ_CONCURRENCY, async (f): Promise<SessionLog | null> => {
    const hit = cache.logs.get(f.path);
    if (hit && hit.mtimeMs === f.mtimeMs && hit.size === f.size) return hit.log;
    try {
      const log = await readSessionLog(f.path, f.agent, home);
      cache.keep(f.path, { mtimeMs: f.mtimeMs, size: f.size, log, hasPrompts: true });
      changed = true;
      return log;
    } catch {
      cache.logs.delete(f.path);
      return null;
    }
  });
  const seen = new Set(onDisk.map((f) => f.path));
  for (const path of cache.logs.keys()) if (!seen.has(path)) { cache.logs.delete(path); changed = true; }
  // The same session in two places (archived while Skiller looked, a moved project): the longer log has all of it.
  const byId = new Map<string, { log: SessionLog; size: number }>();
  read.forEach((log, i) => {
    const size = files[i]?.size ?? 0;
    if (log && size >= (byId.get(log.facts.id)?.size ?? -1)) byId.set(log.facts.id, { log, size });
  });
  return { logs: withScripts([...byId.values()].map((v) => v.log)), files: files.length, changed };
}

/** A person rarely opens this many sessions with the same long sentence. */
const SAME_OPENING = 5;

/** Sessions a script started through the SDK: nothing in one log says so, but their first words are all the same. */
function withScripts(logs: SessionLog[]): SessionLog[] {
  const openings = new Map<string, number>();
  for (const l of logs) if (l.sdk && l.opening) openings.set(l.opening, (openings.get(l.opening) ?? 0) + 1);
  return logs.map((l) => (l.sdk && l.opening && l.facts.startedBy === 'you' && (openings.get(l.opening) ?? 0) >= SAME_OPENING
    ? { ...l, facts: { ...l.facts, startedBy: 'agent' } } : l));
}

// --- The whole session, for a judge

/** One step of a session, for the judge: what a person or the agent said, or a tool call with a short result. */
export type TranscriptStep = { index: number; role: 'you' | 'agent' | 'tool'; text: string; at: string | null };

const STEP_CHARS = 2000;
/** In a tool step, between the call and what came back. */
export const RESULT = '\n→ ';
/** Who the log says sent a message, when no person did. */
const SENT_BY = new Set(['peer', 'coordinator', 'task-notification']);
const sentByOther = (origin: unknown): boolean => SENT_BY.has(str(rec(origin).kind));

/** The session's steps, each text cut to `maxChars`, in order. Reads the log again. */
export async function readTranscript(path: string, agent: SessionAgent, { maxChars = STEP_CHARS }: { maxChars?: number } = {}): Promise<TranscriptStep[]> {
  const steps: TranscriptStep[] = [];
  const calls = new Map<string, { step: TranscriptStep; call: string }>();
  const cut = (text: string, chars = maxChars): string => (text.length > chars ? `${text.slice(0, Math.max(0, chars - 1))}…` : text);
  const add = (role: TranscriptStep['role'], text: string, at: string | null): TranscriptStep | null => {
    if (!text.trim()) return null;
    const step = { index: steps.length, role, text: cut(text.trim()), at };
    steps.push(step);
    return step;
  };
  const call = (id: string, text: string, at: string | null): void => {
    const step = add('tool', text, at);
    if (step && id) calls.set(id, { step, call: text.trim() });
  };
  // The call keeps at most half, so a long command never hides what came back.
  const result = (id: string, output: string, failed: boolean): void => {
    const made = calls.get(id);
    if (!made) return;
    calls.delete(id);
    const said = cut(made.call, Math.max(1, Math.floor(maxChars / 2)));
    made.step.text = cut(`${said}${RESULT}${failed ? 'failed: ' : ''}${output.trim() || '(no output)'}`);
  };
  /**
   * A message in the user's turn. `you` is a person, or the agent that opened the session: its brief is what the session
   * was asked to do. What another agent or a program sends later is a tool step: `sent` says the log marks it as such.
   */
  const said = (text: string, at: string | null, sent = false): void => {
    const opens = !steps.some((s) => s.role !== 'tool');
    if ((sent || REPORT.test(text)) && !(opens && FROM_AGENT.test(text))) { add('tool', `Message from another agent or a tool, not the person${RESULT}${text.trim()}`, at); return; }
    add('you', typedText(text) || (FROM_AGENT.test(text) ? text : ''), at);
  };

  await eachLine(path, (buffer, start, end) => {
    const head = buffer.toString('latin1', start, Math.min(end, start + HEAD_BYTES));
    if (agent === 'claude-code' && /^\{"type":"(?!user|assistant|attachment)/.test(head)) return;
    if (/"attachment":\{"type":"(?!queued_command)/.test(head)) return;
    const d = parse(buffer.toString('utf8', start, end));
    const at = str(d.timestamp) || null;
    if (agent === 'claude-code') {
      const content = rec(d.message).content;
      if (d.type === 'attachment') { const a = rec(d.attachment); if (sentByOther(a.origin)) said(blocks(a.prompt).join('\n'), at, true); else if (a.commandMode === 'prompt' && a.isMeta !== true && !isRecord(a.origin)) said(blocks(a.prompt)[0] ?? '', at); return; }
      if (d.type === 'user') {
        if (d.isCompactSummary === true) return;
        for (const c of list(content)) { const b = rec(c); if (b.type === 'tool_result') result(str(b.tool_use_id), typeof b.content === 'string' ? b.content : blocks(b.content).join('\n'), b.is_error === true); }
        const text = blocks(content).join('\n');
        const from = d.isMeta === true ? /(?:^|\n)Base directory for this skill: ([^\n]+)/.exec(text)?.[1] : undefined;
        if (from) add('tool', `The skill ${basename(from.trim())} was loaded.`, at);
        else if (sentByOther(d.origin)) said(text, at, true);
        else if (d.isMeta !== true) said(text, at);
        return;
      }
      if (d.type !== 'assistant') return;
      for (const c of list(content)) {
        const b = rec(c);
        if (b.type === 'text') add('agent', str(b.text), at);
        else if (b.type === 'tool_use') { const input = rec(b.input); call(str(b.id), `${str(b.name)} ${str(input.command) || str(input.file_path) || JSON.stringify(input)}`, at); }
      }
      return;
    }
    if (d.type !== 'response_item') return;
    const p = rec(d.payload);
    if (p.type === 'message') {
      const text = blocks(p.content).join('\n');
      const sent = /^\s*<skill>\s*<name>([^<]+)<\/name>/.exec(text)?.[1];
      if (sent) add('tool', `The skill ${sent.trim()} was loaded.`, at);
      else if (p.role === 'user') said(text, at);
      else if (p.role === 'assistant') add('agent', text, at);
    } else if (p.type === 'function_call' || p.type === 'custom_tool_call' || p.type === 'local_shell_call') {
      const commands = codexCommands(p).map((c) => c.command).filter(Boolean);
      call(str(p.call_id), commands.length > 0 ? commands.join('\n') : `${str(p.name)} ${str(p.arguments) || str(p.input)}`, at);
    } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
      const output = typeof p.output === 'string' ? p.output : blocks(p.output).join('\n');
      result(str(p.call_id), output, /exited with code [1-9]/.test(output));
    }
  });
  return steps;
}

/** The folders a project keeps skills in, from `cwd` up to `home` or the root. */
export function projectSkillFolders(cwd: string, home: string): string[] {
  const out: string[] = [];
  for (let dir = cwd; dir !== home && dir !== dirname(dir); dir = dirname(dir)) for (const agent of ['.claude', '.agents', '.codex', '.cursor']) out.push(join(dir, agent, 'skills'));
  return out;
}
