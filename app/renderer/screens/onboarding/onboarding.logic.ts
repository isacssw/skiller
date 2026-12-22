// The first-launch tour's pure half: which step comes next, what the scan found per agent, the skills to reveal, your
// skills ranked by use, and which to offer for the first check. No React, no Electron.
import type { Agent, ScanResult } from '../../../../src/core/types.ts';
import type { AgentCoverage, AgentSettingsView, OnboardingStep, UsageView } from '../../../../src/engine/types.ts';
import { isQuiet } from '../../ui/check.logic.ts';
import { MAC, type PlatformWords } from '../../ui/platform.logic.ts';

export type TourStep = Exclude<OnboardingStep, 'welcome'>;
export const tourStart = (step: OnboardingStep): TourStep => step === 'welcome' ? 'skills' : step;
export const STEP_LABEL: Record<TourStep, string> = { skills: 'Your skills', agents: 'Your agent', check: 'Test a skill' };

export const STEPS: readonly TourStep[] = ['skills', 'agents', 'check'];

export const stepIndex = (step: TourStep): number => STEPS.indexOf(step);
export const nextStep = (step: TourStep): TourStep | null => STEPS[stepIndex(step) + 1] ?? null;
export const prevStep = (step: TourStep): TourStep | null => STEPS[stepIndex(step) - 1] ?? null;
/** What a screen reader hears when the step changes. */
export const stepAnnouncement = (step: TourStep): string => `Step ${stepIndex(step) + 1} of ${STEPS.length}: ${STEP_LABEL[step]}`;

/**
 * found: a skill folder it reads is on this Mac. denied: one is there but Skiller can't read it. `also`: the other
 * folders it loads your skills from that are here (Codex and Cursor read ~/.agents too), so a count never sits beside
 * a folder that doesn't hold those skills.
 */
export type AgentRow = { agent: Agent; label: string; folder: string; also: string[]; state: 'found' | 'absent' | 'denied'; skills: number };

/** The folders each agent loads your skills from, its own first: the engine's AGENTS table (src/engine/agents.ts). */
const ROWS: { agent: Agent; label: string; reads: Agent[] }[] = [
  { agent: 'claude-code', label: 'Claude Code', reads: ['claude-code'] },
  { agent: 'codex', label: 'Codex', reads: ['codex', 'shared'] },
  { agent: 'cursor', label: 'Cursor', reads: ['cursor', 'shared', 'claude-code', 'codex'] },
  { agent: 'antigravity', label: 'Antigravity', reads: ['antigravity'] },
  { agent: 'shared', label: 'Shared folder', reads: ['shared'] },
];
const USER_FOLDER: Record<Agent, string> = {
  'claude-code': '~/.claude/skills', codex: '~/.codex/skills', cursor: '~/.cursor/skills', antigravity: '~/.gemini/config/skills', shared: '~/.agents/skills',
};

/**
 * One row per agent, found ones first. `skills` counts your skills the agent loads, from every folder it reads, from the
 * engine's coverage; without it, those folders' own. The shared folder is no agent: it shows
 * as a row only when Skiller can't read it.
 */
export function agentRows(scan: Pick<ScanResult, 'locations'> & { home?: string }, coverage?: Pick<AgentCoverage, 'agent' | 'loadable'>[]): AgentRow[] {
  const tilde = (p: string) => (scan.home && p.startsWith(`${scan.home}/`) ? `~${p.slice(scan.home.length)}` : p);
  const userLoc = (a: Agent) => scan.locations.find((l) => l.agent === a && l.kind === 'user');
  const rows = ROWS.map((r): AgentRow => {
    const own = scan.locations.filter((l) => l.agent === r.agent);
    const denied = own.find((l) => l.denied);
    const others = r.reads.slice(1).filter((a) => userLoc(a)?.exists && (userLoc(a)?.skills ?? 0) > 0);
    const state = denied ? 'denied' : own.some((l) => l.exists) || others.length > 0 ? 'found' : 'absent';
    const counted = r.reads.reduce((n, a) => n + (userLoc(a)?.skills ?? 0), 0);
    // A blocked folder is named as it is (a plugin cache, say), not as the agent's usual one.
    return {
      agent: r.agent, label: r.label, folder: denied ? tilde(denied.path) : USER_FOLDER[r.agent], also: others.map((a) => USER_FOLDER[a].replace(/\/skills$/, '')),
      state, skills: coverage?.find((c) => c.agent === r.agent)?.loadable ?? counted,
    };
  });
  return rows.filter((r) => r.agent !== 'shared' || r.state === 'denied').sort((a, b) => Number(a.state === 'absent') - Number(b.state === 'absent'));
}

/** Agents (not the shared folder) found or blocked: none means the "No skill folders yet" state. */
export const agentsFound = (rows: AgentRow[]): number => rows.filter((r) => r.agent !== 'shared' && r.state !== 'absent').length;
export const deniedRows = (rows: AgentRow[]): AgentRow[] => rows.filter((r) => r.state === 'denied');

/** Your skills by name (sorted), and how many came with a tool (hidden by default). */
export function skillReveal(scan: Pick<ScanResult, 'skills'>): { yours: string[]; tools: number } {
  const yours = [...new Set(scan.skills.filter((s) => !s.builtIn).map((s) => s.name))].sort((a, b) => a.localeCompare(b));
  return { yours, tools: scan.skills.filter((s) => s.builtIn).length };
}

/** The count-up at `t` (0 to 1) of its run: fast first, settling on `target`. */
export const countAt = (target: number, t: number): number => Math.round(target * (1 - (1 - Math.min(1, Math.max(0, t))) ** 3));

/** How many names the reveal shows before "+ N more". */
export const REVEAL_MAX = 24;

/** How many of the most used the skills step lists. */
export const USED_MAX = 6;

/** Your skills your agents loaded, most first, and how many stayed quiet. One that loads only when asked is neither. */
export function rankByUse(yours: string[], usage: Pick<UsageView, 'skills'>, asked: ReadonlySet<string> = new Set()): { used: { name: string; uses: number }[]; quiet: number } {
  const used = yours.map((name) => ({ name, uses: usage.skills[name]?.uses ?? 0 })).filter((u) => u.uses > 0).sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name));
  return { used, quiet: yours.filter((n) => isQuiet(usage.skills[n]?.uses ?? 0, asked.has(n))).length };
}

/**
 * Up to `max` skills to offer for the first check: the most used first (a check of one you use is worth the most), then
 * by name. The check asks whether the agent picks the skill, so one it may not pick is offered only when there is no other.
 */
export function checkPicks(yours: string[], usage: Pick<UsageView, 'skills'> | undefined, max = 6, asked: ReadonlySet<string> = new Set()): string[] {
  const uses = (n: string) => usage?.skills[n]?.uses ?? 0;
  const free = yours.filter((n) => !asked.has(n));
  return [...(free.length ? free : yours)].sort((a, b) => uses(b) - uses(a) || a.localeCompare(b)).slice(0, max);
}

/** Whether Enter on this element should move the tour on (not when it would press a button or type in a field). */
export const enterAdvances = (target: { tagName: string; type?: string; isContentEditable?: boolean } | null): boolean => {
  if (!target) return true;
  if (target.isContentEditable) return false;
  // A picked radio is a choice made: Enter goes on with it, as in a form.
  if (target.tagName === 'INPUT') return target.type === 'radio';
  return !['BUTTON', 'TEXTAREA', 'SELECT', 'A', 'SUMMARY'].includes(target.tagName);
};

/** "Claude Code", "Claude Code and Codex", "Claude Code, Codex and Cursor". */
export function listWords(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * An agent Skiller can connect to: it drafts evals, and (T3 Code aside) runs their trials. `ready`: it can run here.
 * `status`: why not, in two or three words. `folder` / `also` / `skills`: where its skills come from, as the scan saw
 * them; T3 Code has no folder of its own (`via`: the agents it runs, whose folders hold your skills).
 */
export type AgentChoice = {
  key: string; name: string; ready: boolean; status: string | null; why: string | null; fix: string | null; connected: boolean; denied: boolean;
  folder: string | null; also: string[]; skills: number | null; via: string[] | null;
};

/** Skiller's ACP agents by the scan's name for their folders. */
const FOLDER_OF: Partial<Record<string, Agent>> = { claude: 'claude-code', codex: 'codex' };
/** The agents T3 Code runs that keep skills Skiller reads (T3 runs Claude Code through its SDK, Codex as `codex app-server`). */
const T3_RUNS = ['Claude Code', 'Codex'];

/**
 * The agents to pick from, ready ones first: every ACP agent that can run here, T3 Code, and Claude Code, Codex and T3
 * Code even when they can't (so a fresh Mac still says what's missing). Others that can't run are left out.
 */
export function agentChoices(view: AgentSettingsView, rows: AgentRow[] | null, w: PlatformWords = MAC): AgentChoice[] {
  const row = (a: Agent) => rows?.find((r) => r.agent === a);
  const acp = view.agents.map((a): AgentChoice => {
    const folderOf = FOLDER_OF[a.id];
    const r = folderOf ? row(folderOf) : undefined;
    const adapter = !a.installed && a.missing?.includes('ACP adapter');
    return {
      // Without a sandbox (Linux) an ACP agent can't draft or run trials, so it isn't offered as ready.
      key: `acp:${a.id}`, name: a.name, ready: a.installed && view.sandbox.available,
      status: a.installed ? (view.sandbox.available ? null : 'no sandbox here') : adapter ? 'needs an adapter' : `not on ${w.here}`, why: a.missing,
      fix: adapter ? `Install ${a.command.split(' ')[0]} to connect ${a.name}.` : null,
      connected: view.configured && view.backend === 'acp' && view.agent === a.id && a.installed && view.sandbox.available,
      denied: r?.state === 'denied', folder: r ? r.folder : null, also: r?.also ?? [], skills: r && r.state === 'found' ? r.skills : null, via: null,
    };
  });
  const t3: AgentChoice = {
    key: 't3', name: 'T3 Code', ready: view.t3.installed, status: view.t3.installed ? null : `not on ${w.here}`, why: null, fix: null, connected: view.configured && view.backend === 't3' && view.t3.installed,
    denied: false, folder: null, also: [], skills: null, via: T3_RUNS,
  };
  const own = (k: string) => acp.filter((c) => c.key === k);
  const all = [...own('acp:claude'), ...own('acp:codex'), t3, ...acp.filter((c) => c.key !== 'acp:claude' && c.key !== 'acp:codex')];
  const main = new Set(['acp:claude', 'acp:codex', 't3']);
  return [...all.filter((c) => c.ready), ...all.filter((c) => !c.ready && main.has(c.key))];
}

/** The pick to start from: the connected agent, else Claude Code, else the first that can run; null when none can. */
export function defaultPick(choices: AgentChoice[]): string | null {
  const ready = choices.filter((c) => c.ready);
  return (ready.find((c) => c.connected) ?? ready.find((c) => c.key === 'acp:claude') ?? ready[0])?.key ?? null;
}

/** Settings › Agent's change for a pick. */
export const connectInput = (key: string): { backend: 't3' } | { backend: 'acp'; agent: string } =>
  key === 't3' ? { backend: 't3' } : { backend: 'acp', agent: key.slice('acp:'.length) };

/** With T3 Code connected, the agent trials run on (Skiller sandboxes them itself): the first that can run, as the engine picks. */
export const t3TrialAgent = (view: Pick<AgentSettingsView, 'agents'>): string | null => view.agents.find((a) => a.installed)?.name ?? null;

/** The folders Skiller reads that belong to no agent it connects to (Cursor, Antigravity), and a blocked shared folder. */
export const skillsOnlyRows = (rows: AgentRow[]): AgentRow[] => rows.filter((r) => !['claude-code', 'codex'].includes(r.agent));
