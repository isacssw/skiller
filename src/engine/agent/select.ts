// Which backend a session runs on: your choice in Settings (agents.ts), or a run's own pick, read when the session
// starts, so a change applies to the next one and a run keeps what it started with. Ported from Serra's select.ts.
import type { ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { skillerDir } from '../store.ts';
import type { AgentSettingsView } from '../types.ts';
import { createAcpBackend } from './acp.ts';
import { createClaudeCliBackend } from './claude-cli.ts';
import { acpAgents, findT3, launchFor, readAgentSettings, searchPath, type AcpAgent, type AcpLaunch } from './agents.ts';
import type { AgentBackend } from './backend.ts';
import { createT3Backend } from './t3.ts';
import { HERE } from '../../lib/platform.ts';

export type AgentChoice =
  | { backend: 't3'; model: string | null; key: 't3'; label: string }
  | { backend: 'acp'; agent: AcpAgent; model: string | null; key: string; label: string };

/** Your choice, or `pick` (a run's own backend, agent and model) over it. Throws for an agent Skiller doesn't know. */
export function chooseAgent(home: string, pick?: { backend?: 't3' | 'acp'; agent?: string | null; model?: string | null }): AgentChoice {
  const settings = readAgentSettings(home);
  const backend = pick?.backend ?? settings.backend;
  if (backend === 't3') return { backend: 't3', model: pick?.model ?? settings.models.t3 ?? null, key: 't3', label: 'T3 Code' };
  const id = pick?.agent ?? settings.agent;
  const agent = acpAgents(settings).find((a) => a.id === id);
  if (!agent) throw new Error(`Skiller has no ACP agent "${String(id)}". Pick one in Settings.`);
  return { backend: 'acp', agent, model: pick?.model ?? settings.models[agent.id] ?? null, key: `acp:${agent.id}`, label: agent.name };
}

/**
 * The agent trials run on. T3 Code can draft but not run a trial (its server runs agents outside Skiller's sandbox),
 * so with T3 picked, trials run on the first ACP agent installed here, Claude Code first. Null when there is none.
 */
export function chooseTrialAgent(home: string): Extract<AgentChoice, { backend: 'acp' }> | null {
  const settings = readAgentSettings(home);
  if (settings.backend === 'acp') {
    const picked = chooseAgent(home);
    return picked.backend === 'acp' ? picked : null;
  }
  const path = searchPath();
  const agent = acpAgents(settings).find((a) => !('missing' in launchFor(a, {}, path)));
  return agent ? { backend: 'acp', agent, model: settings.models[agent.id] ?? null, key: `acp:${agent.id}`, label: agent.name } : null;
}

/** What to do when no agent can run a trial here. */
export const NO_TRIAL_AGENT = `Trials run on Claude Code, Codex, Gemini CLI or OpenCode on ${HERE}, and none is installed. Install Claude Code and sign in once with \`claude\`, then try again.`;

/**
 * A backend for `choice`. An ACP agent starts with `env` (the session's own, never Skiller's) through `spawn`, which
 * the evals runner points at its sandbox. Throws a sentence when the agent isn't installed.
 */
export function backendFor(choice: AgentChoice, { env, spawn, log, t3Bin }: {
  env: Record<string, string>;
  /** Tests: a stand-in for T3 Code's `t3` command. */
  t3Bin?: string;
  spawn?: (launch: AcpLaunch, cwd: string) => ChildProcess;
  log?: (line: string) => void;
}): AgentBackend {
  if (choice.backend === 't3') {
    const bin = t3Bin ?? findT3();
    if (!bin) throw new Error('Skiller can\'t find T3 Code\'s `t3` command. Install T3 Code, or pick an ACP agent in Settings.');
    return createT3Backend({ bin, model: choice.model });
  }
  const launch = launchFor(choice.agent, env);
  if ('missing' in launch) throw new Error(launch.missing);
  if (launch.protocol === 'claude-cli') return createClaudeCliBackend({ agent: choice.agent, launch, model: choice.model, ...(spawn ? { spawn } : {}), ...(log ? { log } : {}) });
  return createAcpBackend({ agent: choice.agent, launch, model: choice.model, ...(spawn ? { spawn } : {}), ...(log ? { log } : {}) });
}

/** Settings' agent card: the choice, every agent with whether it's installed here, and T3. Reads PATH; runs nothing. */
export function agentSettingsView(home: string, sandbox: AgentSettingsView['sandbox']): AgentSettingsView {
  const settings = readAgentSettings(home);
  const path = searchPath();
  const custom = new Set(settings.custom.map((a) => a.id));
  const t3 = findT3(path);
  return {
    backend: settings.backend,
    configured: settings.configured,
    agent: settings.agent,
    agents: acpAgents(settings).map((a) => {
      const launch = launchFor(a, {}, path);
      return {
        id: a.id, name: a.name, command: 'protocol' in launch && launch.protocol === 'claude-cli' ? `${launch.command} (signed in, no adapter needed)` : [a.command, ...a.args].join(' '), installed: !('missing' in launch), missing: 'missing' in launch ? launch.missing : null,
        custom: custom.has(a.id), apiHosts: a.apiHosts, model: settings.models[a.id] ?? null,
      };
    }),
    t3: { installed: t3 !== null, path: t3, model: settings.models.t3 ?? null },
    // Without a sandbox (Linux) nobody runs trials: Skiller refuses them rather than run one unsandboxed.
    trialAgent: !sandbox.available ? null : (() => { try { return chooseTrialAgent(home)?.label ?? null; } catch { return null; } })(),
    file: join(skillerDir(home), 'agent.json'),
    sandbox,
  };
}
