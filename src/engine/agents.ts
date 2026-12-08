// The agents Skiller installs into and checks, the folder each one loads your skills from, and where Skiller puts a
// link for it. One table, so the Overview's coverage, the install states and Sync missing agree.
//
// Cursor: Cursor 3.32 loads user skills from ~/.cursor/skills, and also reads ~/.agents/skills, ~/.claude/skills
// and ~/.codex/skills (its own agent code lists those roots; see docs/design/v0.md, "Cursor's user skill folder").
import type { Agent, Install } from '../core/types.ts';

/** A folder Skiller can install into: `~/.agents/skills` (shared) or one agent's own skills folder. */
export type Destination = Agent;

export type AgentDef = {
  agent: Exclude<Agent, 'shared'>;
  label: string;
  /** The folders (under home) this agent loads your skills from, its own first. */
  reads: string[];
  /** The installs this agent loads: its own non-catalog installs, and user installs in the other folders it reads. */
  loads: (install: Install) => boolean;
};

export const DESTINATIONS: readonly Destination[] = ['shared', 'claude-code', 'codex', 'cursor', 'antigravity'];

/** Where Skiller links a skill for each destination, relative to home. */
export const DEST_FOLDER: Record<Destination, string> = {
  shared: '.agents/skills',
  'claude-code': '.claude/skills',
  codex: '.codex/skills',
  cursor: '.cursor/skills',
  antigravity: '.gemini/config/skills',
};

export const DEST_LABEL: Record<Destination, string> = { shared: '~/.agents', 'claude-code': 'Claude Code', codex: 'Codex', cursor: 'Cursor', antigravity: 'Antigravity' };

const own = (agent: Agent) => (i: Install): boolean => i.agent === agent && i.kind !== 'catalog';
const user = (agents: Agent[]) => (i: Install): boolean => agents.includes(i.agent) && i.kind === 'user';

export const AGENTS: readonly AgentDef[] = [
  { agent: 'claude-code', label: 'Claude Code', reads: ['~/.claude/skills'], loads: own('claude-code') },
  { agent: 'codex', label: 'Codex', reads: ['~/.codex/skills', '~/.agents/skills'], loads: (i) => own('codex')(i) || user(['shared'])(i) },
  {
    agent: 'cursor',
    label: 'Cursor',
    reads: ['~/.cursor/skills', '~/.agents/skills', '~/.claude/skills', '~/.codex/skills'],
    loads: (i) => own('cursor')(i) || user(['shared', 'claude-code', 'codex'])(i),
  },
  // Antigravity reads ~/.gemini/config globally; ~/.agents/skills only inside a project, so not here.
  { agent: 'antigravity', label: 'Antigravity', reads: ['~/.gemini/config/skills'], loads: own('antigravity') },
];

/** The destinations whose folder an agent reads: installing into any of them reaches it. */
export const READS_FROM: Record<Exclude<Agent, 'shared'>, Destination[]> = {
  'claude-code': ['claude-code'],
  codex: ['codex', 'shared'],
  cursor: ['cursor', 'shared', 'claude-code', 'codex'],
  antigravity: ['antigravity'],
};

export const isDestination = (v: unknown): v is Destination => DESTINATIONS.some((d) => d === v);
