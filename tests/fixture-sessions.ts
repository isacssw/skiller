// Session logs as Claude Code and Codex write them, in a fake home: the rows, fields and wrappers of real logs, with
// made-up content. Each step is 30 seconds after the last, and the file's time is the last row's, as on a real computer.
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** One thing that happened. `failed` marks a tool call whose result in the log is an error. */
export type SessionStep =
  | { kind: 'prompt'; text: string }
  | { kind: 'command'; name: string; args?: string }
  | { kind: 'skillTool'; skill: string; failed?: boolean }
  | { kind: 'bash'; command: string; output?: string; failed?: boolean }
  | { kind: 'read'; path: string; offset?: number; failed?: boolean }
  | { kind: 'say'; text: string }
  /** More skills shown later in the session (Claude Code only). */
  | { kind: 'offer'; skills: Offered }
  /** A raw row, for a shape no helper writes. `timestamp` is filled in. */
  | { kind: 'row'; row: Record<string, unknown> };

type Offered = { name: string; description?: string }[];

/** You typed it. */
export const prompt = (text: string): SessionStep => ({ kind: 'prompt', text });
/** You typed `/name args` (Codex: `$name args`). */
export const command = (name: string, args?: string): SessionStep => ({ kind: 'command', name, ...(args ? { args } : {}) });
/** The agent's Skill tool (Claude Code only). */
export const skillTool = (skill: string, failed = false): SessionStep => ({ kind: 'skillTool', skill, failed });
/** A shell command the agent ran. */
export const bash = (line: string, { output = 'ok', failed = false }: { output?: string; failed?: boolean } = {}): SessionStep => ({ kind: 'bash', command: line, output, failed });
/** The agent printed whole files in its shell: `cat a b`. The output is what the skills would show. */
export const bashCat = (...paths: string[]): SessionStep => bash(`cat ${paths.join(' ')}`, { output: paths.map((p) => `---\nname: ${p.split('/').at(-2) ?? ''}\n---`).join('\n') });
/** The agent's Read tool (Claude Code only). */
export const read = (path: string, options: { offset?: number; failed?: boolean } = {}): SessionStep => ({ kind: 'read', path, ...options });
/** The agent said it. */
export const say = (text: string): SessionStep => ({ kind: 'say', text });

export type SessionSeed = {
  id: string;
  /** Default `/Users/you/src/app`. */
  cwd?: string;
  /** Default an hour ago. */
  startedAt?: string | Date;
  /** Default you. An agent's session opens with the line T3 Code puts on a delegated prompt (Codex: `thread_source: subagent`). */
  startedBy?: 'you' | 'agent';
  /** The skills the agent was shown. Leave out for a log that doesn't say. */
  offered?: Offered;
  steps: SessionStep[];
};

const AGENT_LINE = '[T3 Code: the agent in T3 thread "3f0c" sent this message, not the user.]';

const STEP_MS = 30_000;
const startOf = (seed: SessionSeed): number => (seed.startedAt === undefined ? Date.now() - 3_600_000 : new Date(seed.startedAt).getTime());

function writeLog(path: string, rows: Record<string, unknown>[], startMs: number, tick: (i: number) => number): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, rows.map((r, i) => `${JSON.stringify({ timestamp: new Date(startMs + tick(i)).toISOString(), ...r })}\n`).join(''));
  const end = new Date(startMs + tick(Math.max(0, rows.length - 1)));
  utimesSync(path, end, end);
  return path;
}

/** Writes `~/.claude/projects/<cwd>/<id>.jsonl` and returns its path. `subagentOf`: the session whose subagent this is. */
export function claudeSession(home: string, seed: SessionSeed & { subagentOf?: string; entrypoint?: string }): string {
  const cwd = seed.cwd ?? '/Users/you/src/app';
  const startMs = startOf(seed);
  const sidechain = seed.subagentOf !== undefined;
  const base = { cwd, sessionId: seed.subagentOf ?? seed.id, version: '2.2.0', gitBranch: 'main', userType: 'external', isSidechain: sidechain, entrypoint: seed.entrypoint ?? 'cli' };
  const rows: Record<string, unknown>[] = [];
  const at: number[] = [];
  let step = 0;
  let calls = 0;
  let marked = seed.startedBy !== 'agent' || sidechain;
  const add = (row: Record<string, unknown>): void => { rows.push({ uuid: `${seed.id}-${rows.length}`, ...base, ...row }); at.push(step * STEP_MS); };
  const typed = (text: string): void => {
    add({ type: 'user', promptSource: 'typed', turnOrigin: 'human', origin: { kind: 'human' }, message: { role: 'user', content: marked ? text : `${AGENT_LINE}\n\n${text}` } });
    marked = true;
  };
  const offer = (skills: Offered, isInitial: boolean): void => add({
    type: 'attachment',
    attachment: { type: 'skill_listing', content: skills.map((s) => (s.description ? `- ${s.name}: ${s.description}` : `- ${s.name}`)).join('\n'), skillCount: skills.length, isInitial, names: skills.map((s) => s.name) },
  });
  const tool = (name: string, input: Record<string, unknown>, output: string, failed = false): void => {
    const id = `toolu_${seed.id}_${calls++}`;
    add({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
    add({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: output, ...(failed ? { is_error: true } : {}) }] } });
  };
  if (seed.offered) offer(seed.offered, true);
  for (const s of seed.steps) {
    if (s.kind === 'prompt') typed(s.text);
    else if (s.kind === 'command') typed(`<command-message>${s.name}</command-message>\n<command-name>/${s.name}</command-name>${s.args ? `\n<command-args>${s.args}</command-args>` : ''}`);
    else if (s.kind === 'skillTool') tool('Skill', { skill: s.skill }, s.failed ? `<tool_use_error>Unknown skill: ${s.skill}</tool_use_error>` : `Launching skill: ${s.skill}`, s.failed);
    else if (s.kind === 'bash') tool('Bash', { command: s.command, description: 'Run a command' }, s.output ?? 'ok', s.failed);
    else if (s.kind === 'read') tool('Read', { file_path: s.path, ...(s.offset ? { offset: s.offset } : {}) }, s.failed ? '<tool_use_error>File does not exist.</tool_use_error>' : '1\t---', s.failed);
    else if (s.kind === 'say') add({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: s.text }] } });
    else if (s.kind === 'offer') offer(s.skills, false);
    else add(s.row);
    step++;
  }
  const folder = join(home, '.claude/projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
  const path = sidechain ? join(folder, seed.subagentOf ?? '', 'subagents', `agent-${seed.id}.jsonl`) : join(folder, `${seed.id}.jsonl`);
  return writeLog(path, rows, startMs, (i) => at[i] ?? 0);
}

/**
 * Writes `~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl` and returns its path. `skillTool` and `read` have no
 * Codex counterpart: Codex opens a skill with a shell command, so they become a `cat` of `~/.agents/skills/<name>/SKILL.md`
 * and of the path. `commandItems: false` leaves out the CommandExecution events, as older versions do.
 */
export function codexSession(home: string, seed: SessionSeed & { commandItems?: boolean }): string {
  const cwd = seed.cwd ?? '/Users/you/src/app';
  const startMs = startOf(seed);
  const iso = new Date(startMs).toISOString();
  const rows: Record<string, unknown>[] = [];
  const at: number[] = [];
  let step = 0;
  let calls = 0;
  let marked = seed.startedBy !== 'agent';
  const add = (type: string, payload: Record<string, unknown>): void => { rows.push({ type, payload }); at.push(step * STEP_MS); };
  const message = (role: string, text: string): void => add('response_item', { type: 'message', role, content: [{ type: role === 'assistant' ? 'output_text' : 'input_text', text }] });
  const typed = (text: string): void => { message('user', marked ? text : `${AGENT_LINE}\n\n${text}`); marked = true; };
  const shell = (cmd: string, output: string, failed = false): void => {
    const id = `call_${seed.id}_${calls++}`;
    add('response_item', { type: 'function_call', name: 'exec_command', call_id: id, arguments: JSON.stringify({ cmd, workdir: cwd }) });
    if (seed.commandItems !== false) add('event_msg', { type: 'item_completed', item: { type: 'CommandExecution', id: `exec-${id}`, command: ['/bin/zsh', '-lc', cmd], cwd: `file://${cwd}`, status: failed ? 'failed' : 'completed', aggregated_output: output, exit_code: failed ? 1 : 0 } });
    add('response_item', { type: 'function_call_output', call_id: id, output: `Process exited with code ${failed ? 1 : 0}\nOutput:\n${output}` });
  };
  add('session_meta', { id: seed.id, timestamp: iso, cwd, originator: 'codex_cli_rs', cli_version: '0.179.0', source: 'cli', thread_source: seed.startedBy === 'agent' ? 'subagent' : 'user' });
  if (seed.offered) {
    message('developer', `<skills_instructions>\n## Skills\nA skill is a set of local instructions to follow that is stored in a \`SKILL.md\` file.\n### Skill roots\n- \`r0\` = \`${join(home, '.agents/skills')}\`\n### Available skills\n${
      seed.offered.map((s) => `- ${s.name}: ${s.description ? `${s.description} ` : ''}(file: r0/${s.name}/SKILL.md)`).join('\n')}\n### How to use skills\n- Trigger rules: if the user names a skill (with \`$SkillName\` or plain text), you must use that skill.\n</skills_instructions>`);
  }
  message('user', `# AGENTS.md instructions for ${cwd}\n\n<INSTRUCTIONS>\nKeep it small.\n</INSTRUCTIONS>\n<environment_context>\n  <cwd>${cwd}</cwd>\n  <shell>zsh</shell>\n</environment_context>`);
  for (const s of seed.steps) {
    if (s.kind === 'prompt') typed(s.text);
    else if (s.kind === 'command') {
      typed(`$${s.name}${s.args ? ` ${s.args}` : ''}`);
      // Codex answers a `$name` it knows by sending the skill's text itself.
      message('user', `<skill>\n<name>${s.name}</name>\n<path>${join(home, '.agents/skills', s.name, 'SKILL.md')}</path>\n---\nname: ${s.name}\n---\n</skill>`);
    }
    else if (s.kind === 'skillTool') shell(`cat ${join(home, '.agents/skills', s.skill, 'SKILL.md')}`, '---', s.failed);
    else if (s.kind === 'bash') shell(s.command, s.output ?? 'ok', s.failed);
    else if (s.kind === 'read') shell(`cat ${s.path}`, '---', s.failed);
    else if (s.kind === 'say') message('assistant', s.text);
    else if (s.kind === 'row') { rows.push(s.row); at.push(step * STEP_MS); }
    step++;
  }
  const [y = '', m = '', d = ''] = iso.slice(0, 10).split('-');
  return writeLog(join(home, '.codex/sessions', y, m, d, `rollout-${iso.slice(0, 19).replaceAll(':', '-')}-${seed.id}.jsonl`), rows, startMs, (i) => at[i] ?? 0);
}
