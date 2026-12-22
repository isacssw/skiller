// What happened with skills in each session, read from the logs Claude Code and Codex keep on this computer.
// Read-only: it opens the logs, and sends nothing anywhere. The parsers live here; src/engine/receipts.ts turns the
// facts into receipts, and keeps the history that outlives the logs.

export type SessionAgent = 'claude-code' | 'codex';

/** you: a person typed the first prompt. agent: another agent started it (a delegated task, a subagent, a script). */
export type StartedBy = 'you' | 'agent';

/**
 * How a skill got in. command: you typed `/name` (or `$name`). tool: the agent's Skill tool. file: the agent opened
 * its SKILL.md, with a read tool or a shell command (`cat`, `sed -n`, …) that prints it.
 */
export type LoadVia = 'command' | 'tool' | 'file';

export type SkillLoad = { skill: string; via: LoadVia; at: string | null };

/** One prompt a person typed, whole, as it is in the log. Never written to Skiller's history. */
export type SessionPrompt = { turn: number; text: string; at: string | null };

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

/** One step of a session, for the judge: what a person or the agent said, or a tool call with a short result. */
export type TranscriptStep = { index: number; role: 'you' | 'agent' | 'tool'; text: string; at: string | null };

/** The session's steps, each text cut to `maxChars`, in order. Reads the log again. */
export async function readTranscript(_path: string, _agent: SessionAgent, _options: { maxChars?: number } = {}): Promise<TranscriptStep[]> {
  return [];
}
