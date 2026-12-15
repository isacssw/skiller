// Which agent backend you picked, and the ACP agents Skiller can offer, ported from Serra (src/agent/acp-agents.ts
// there). Stored in `<home>/.skiller/agent.json`, read for every new session, so a change applies to the next one.
//
// Skiller ships no agent and no ACP adapter, and installs nothing: an agent is offered when its command is on your
// PATH. Claude Code and Codex speak ACP through their adapters (`claude-agent-acp`, `codex-acp`), which run your own
// signed-in `claude` or `codex`. Gemini CLI and OpenCode speak ACP themselves. You can add your own command in the
// file. Each agent keeps its own login; Skiller never reads it.
import { accessSync, constants, existsSync, mkdirSync, readdirSync, symlinkSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { isRecord, isString, readJsonOrNull } from '../../lib/guards.ts';
import { skillerDir, writeJsonAtomic } from '../store.ts';

export type AcpAgent = {
  id: string;
  name: string;
  /** The command that speaks ACP on stdio. */
  command: string;
  /** Other names the same command goes by (an adapter's older name). */
  aliases?: string[];
  args: string[];
  /** Extra environment for the agent, from your own file. Never shown. */
  env?: Record<string, string>;
  /** The CLI the adapter drives, which must be installed and signed in. */
  needs?: string;
  /** The hosts the agent's model API lives on: the only ones a sandboxed trial may reach through Skiller's proxy. */
  apiHosts: string[];
  /**
   * `keychain`: the agent finds its sign-in through `$HOME/Library/Keychains` (Claude Code does), so a session with a
   * scratch HOME gets that one folder linked from your account, and the sandbox may read it. Nothing else of your home.
   */
  login?: 'keychain';
  /**
   * `claude`: when the ACP command is missing, drive this signed-in CLI headless instead (claude-cli.ts), so the
   * agent needs nothing extra installed.
   */
  cli?: 'claude';
};

/** How to start an agent. `readable`: folders of your account its sandbox must let it read (its sign-in). */
export type AcpLaunch = {
  command: string; args: string[]; env: Record<string, string>; readable?: string[];
  /** `claude-cli`: the command is Claude Code's own CLI, spoken to in stream-json rather than ACP. */
  protocol?: 'claude-cli';
};

const KNOWN_ACP_AGENTS: readonly AcpAgent[] = [
  { id: 'claude', name: 'Claude Code', command: 'claude-agent-acp', aliases: ['claude-code-acp'], args: [], needs: 'claude', apiHosts: ['api.anthropic.com'], login: 'keychain', cli: 'claude' },
  { id: 'codex', name: 'Codex', command: 'codex-acp', args: [], needs: 'codex', apiHosts: ['api.openai.com', 'chatgpt.com'] },
  { id: 'gemini', name: 'Gemini CLI', command: 'gemini', args: ['--acp'], apiHosts: ['generativelanguage.googleapis.com', 'cloudcode-pa.googleapis.com'] },
  { id: 'opencode', name: 'OpenCode', command: 'opencode', args: ['acp'], apiHosts: [] },
];

export type AgentSettings = {
  backend: 't3' | 'acp';
  /** The file names a backend: someone chose. Without it Skiller drafts with T3 Code, a default nobody picked. */
  configured: boolean;
  /** The ACP agent's id, when `backend` is `acp`. */
  agent: string | null;
  /** The model per agent id (`t3` for T3); the agent's own default when absent. */
  models: Record<string, string>;
  /** Agents you added in the file, or built-in ones you changed (same id). */
  custom: AcpAgent[];
};

const AGENT_ID = /^[\w-]{1,40}$/;
/** A model name as an agent takes it: letters, digits and `-._:/[]`, never a flag. */
const isModel = (v: unknown): v is string => typeof v === 'string' && /^[\w.:/[\]-]{1,80}$/.test(v) && !v.startsWith('-');

const agentPath = (home: string): string => join(skillerDir(home), 'agent.json');

const agentFrom = (v: unknown): AcpAgent | null => {
  if (!isRecord(v) || !isString(v.id) || !AGENT_ID.test(v.id) || !isString(v.command)) return null;
  const command = v.command.trim();
  if (!command || command.startsWith('-') || /[\r\n\0]/.test(command) || (!isAbsolute(command) && command.includes('/'))) return null;
  const args = Array.isArray(v.args) ? v.args.filter((a): a is string => isString(a) && !/[\r\n\0]/.test(a)) : [];
  const env = isRecord(v.env) ? Object.fromEntries(Object.entries(v.env).filter((e): e is [string, string] => isString(e[1]))) : undefined;
  const apiHosts = Array.isArray(v.apiHosts) ? v.apiHosts.filter((h): h is string => isString(h) && /^[a-z0-9.-]+$/i.test(h)) : [];
  const needs = isString(v.needs) && v.needs.trim() && !/[\r\n\0]/.test(v.needs) ? v.needs.trim() : undefined;
  return {
    id: v.id, name: isString(v.name) && v.name.trim() ? v.name.trim().slice(0, 40) : v.id, command, args, ...(env ? { env } : {}), apiHosts,
    ...(v.login === 'keychain' ? { login: 'keychain' as const } : {}), ...(needs ? { needs } : {}), ...(v.cli === 'claude' ? { cli: 'claude' as const } : {}),
  };
};

export function readAgentSettings(home: string): AgentSettings {
  const file = readJsonOrNull(agentPath(home), isRecord);
  const custom = Array.isArray(file?.agents) ? file.agents.map(agentFrom).filter((a): a is AcpAgent => a !== null) : [];
  const agent = isString(file?.agent) ? file.agent : null;
  const models = isRecord(file?.models) ? Object.fromEntries(Object.entries(file.models).filter((e): e is [string, string] => isModel(e[1]))) : {};
  const backend = file?.backend === 'acp' && agent ? 'acp' : 't3';
  return { backend, configured: file?.backend === 't3' || backend === 'acp', agent, models, custom };
}

const AGENT_PROBE_TTL_MS = 30_000;
const COMMAND_CACHE_MAX = 500;
let searchPathCache: { envPath: string; value: string; expiresAt: number } | null = null;
const commandCache = new Map<string, { value: string | null; expiresAt: number }>();

function clearCommandCache(): void {
  searchPathCache = null;
  commandCache.clear();
}

/** Saves the backend, agent and model, keeping the agents you added. */
export function writeAgentSettings(home: string, choice: { backend: 't3' | 'acp'; agent?: string | null; model?: string | null }): AgentSettings {
  const current = readAgentSettings(home);
  if (choice.backend === 'acp' && !choice.agent) throw new Error('Pick an ACP agent.');
  if (choice.backend === 'acp' && !acpAgents(current).some((a) => a.id === choice.agent)) throw new Error(`No agent "${String(choice.agent)}".`);
  const model = choice.model?.trim();
  if (model && !isModel(model)) throw new Error('That isn\'t a model name.');
  const models = { ...current.models };
  const key = choice.backend === 'acp' ? choice.agent ?? '' : 't3';
  if (choice.model !== undefined) { if (model) models[key] = model; else delete models[key]; }
  const raw = readJsonOrNull(agentPath(home), isRecord) ?? {};
  writeJsonAtomic(agentPath(home), { ...raw, backend: choice.backend, agent: choice.backend === 'acp' ? choice.agent : current.agent, models });
  clearCommandCache();
  return readAgentSettings(home);
}

/** Every agent Skiller can offer: the built-in ones with your changes, then the ones you added. */
export function acpAgents(settings: AgentSettings): AcpAgent[] {
  const custom = new Map(settings.custom.map((a) => [a.id, a]));
  return [...KNOWN_ACP_AGENTS.map((a) => custom.get(a.id) ?? a), ...settings.custom.filter((a) => !KNOWN_ACP_AGENTS.some((k) => k.id === a.id))];
}

/**
 * The folders Skiller looks for agent commands in: its own PATH, then the usual install folders under the account's
 * own home (an app opened from the Finder gets a short PATH). Looking is read-only.
 */
export function searchPath(): string {
  const envPath = process.env.PATH ?? '';
  const now = Date.now();
  if (searchPathCache && searchPathCache.envPath === envPath && now < searchPathCache.expiresAt) return searchPathCache.value;
  const real = userInfo().homedir || homedir();
  const extra = [...nvmBins(real), join(real, '.local/bin'), join(real, '.t3/bin'), '/opt/homebrew/bin', '/usr/local/bin', join(real, '.bun/bin'), join(real, '.npm-global/bin')];
  const value = [...envPath.split(delimiter), ...extra].filter(Boolean).join(delimiter);
  searchPathCache = { envPath, value, expiresAt: now + AGENT_PROBE_TTL_MS };
  return value;
}

/** nvm's Node folders, newest version first: an app opened from the Finder never sees the shell's nvm. Read-only. */
function nvmBins(home: string): string[] {
  const root = join(home, '.nvm/versions/node');
  let versions: string[] = [];
  try { versions = readdirSync(root).filter((v) => /^v\d+\.\d+\.\d+$/.test(v)); } catch { return []; }
  const n = (v: string): number[] => v.slice(1).split('.').map(Number);
  versions.sort((a, b) => { const [x, y] = [n(a), n(b)]; return (y[0]! - x[0]!) || (y[1]! - x[1]!) || (y[2]! - x[2]!); });
  return versions.map((v) => join(root, v, 'bin'));
}

/** The command's full path on `path`, or null. An absolute command is checked as is. */
export function findCommand(command: string, path: string): string | null {
  const executable = (file: string): boolean => { try { accessSync(file, constants.X_OK); return true; } catch { return false; } };
  if (isAbsolute(command)) return executable(command) ? command : null;
  if (command.includes('/')) return null;
  const key = `${command}\0${path}`;
  const now = Date.now();
  const hit = commandCache.get(key);
  if (hit && now < hit.expiresAt) return hit.value;
  let value: string | null = null;
  for (const dir of path.split(delimiter)) if (dir && executable(join(dir, command))) { value = join(dir, command); break; }
  // Only a found command is remembered: one installed a moment ago shows up on the next look.
  if (value === null) return null;
  if (commandCache.size >= COMMAND_CACHE_MAX) commandCache.clear();
  commandCache.set(key, { value, expiresAt: now + AGENT_PROBE_TTL_MS });
  return value;
}

/** How to start `agent` with the environment `env`, or a sentence saying what's missing. */
export function launchFor(agent: AcpAgent, env: Record<string, string>, path = searchPath()): AcpLaunch | { missing: string } {
  const command = [agent.command, ...(agent.aliases ?? [])].map((c) => findCommand(c, path)).find(Boolean);
  const needs = agent.needs ? findCommand(agent.needs, path) : null;
  if (agent.needs && !needs) return { missing: `${agent.name} needs the ${agent.needs} command, installed and signed in.` };
  if (!command && agent.cli === 'claude' && needs) {
    // No ACP adapter: run the signed-in CLI itself, with its background traffic off (the sandbox's proxy would refuse it).
    const quiet = { DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
    return { command: needs, args: [], env: { ...env, ...quiet, ...agent.env }, protocol: 'claude-cli', ...(agent.login === 'keychain' ? keychainLogin(env.HOME) : {}) };
  }
  if (!command) return { missing: `No \`${agent.command}\`${agent.needs ? `, ${agent.name}'s ACP adapter` : ''}. Install it, or pick another agent.` };
  return { command, args: agent.args, env: { ...env, ...agent.env }, ...(agent.login === 'keychain' ? keychainLogin(env.HOME) : {}) };
}

/**
 * For an agent that signs in through the Keychain, run with a scratch `home`: link `home/Library/Keychains` to your
 * account's, and name it readable. Without it Claude Code says "Not logged in" in every sandboxed session.
 */
function keychainLogin(home: string | undefined): { readable: string[] } | Record<string, never> {
  const own = join(userInfo().homedir || homedir(), 'Library/Keychains');
  if (!home || !isAbsolute(home) || !existsSync(own)) return {};
  const link = join(home, 'Library/Keychains');
  if (link !== own && !existsSync(link)) {
    mkdirSync(join(home, 'Library'), { recursive: true });
    symlinkSync(own, link);
  }
  return { readable: [own] };
}

/**
 * Where `t3` is: T3 Code's own folder in the account's home, else the search path. `SKILLER_T3` pins it to one path
 * (drives put a stand-in there, or nothing), so a T3 Code on the Mac never decides what a drive sees.
 */
export const findT3 = (path = searchPath()): string | null => {
  const pinned = process.env.SKILLER_T3;
  if (pinned !== undefined) return pinned ? findCommand(pinned, path) : null;
  return findCommand(join(userInfo().homedir || homedir(), '.t3/bin/t3'), path) ?? findCommand('t3', path);
};
