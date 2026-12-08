// Skiller's built-in agent: one port every agent harness sits behind, ported from Serra (src/agent/backend.ts there).
// T3 Code (t3.ts) and any agent that speaks the Agent Client Protocol (acp.ts: Claude Code, Codex, Gemini CLI,
// OpenCode, a command of your own) are two backends behind it. Eval Studio drafts on it; trials and model grading
// run on it. Each session pins its backend and model when it starts.
//
// Dropped from Serra: worktrees (a trial gets its own folder), restart resume (an interrupted trial is not carried
// on: it is marked interrupted), images, eve, Slack question cards (questions show in Eval Studio instead).

/**
 * What a session may do. read-only: every tool that asks is refused, questions go to a person (drafting, grading).
 * policy: tools of the kinds in `tools` are allowed, every other one refused, and questions are declined, since a
 * trial runs with nobody watching.
 */
type Access = 'read-only' | 'policy';

export type StartSession = {
  /** The folder the agent works in. */
  cwd: string;
  title: string;
  /** The first message. */
  brief: string;
  access: Access;
  /** For `policy`: the ACP tool kinds allowed (read, edit, execute, search, fetch, think, …). */
  tools?: string[];
};

/** One line of what happened: a message, a tool call and its result, or a question and how it was settled. */
export type TranscriptEntry = {
  role: 'user' | 'assistant' | 'tool';
  /** The turn it belongs to: `run-1`, `run-2`, … */
  runId: string;
  text: string;
  at: string;
  /** A tool's ACP kind (read, edit, execute, fetch, …). */
  kind?: string;
  failed?: boolean;
  /** What a tool returned, cut to a readable length. */
  output?: string;
  ask?: 'permission' | 'question';
  outcome?: 'allowed' | 'denied' | 'answered' | 'declined' | 'cancelled';
};

type QuestionOption = { label: string; value: string };
export type Question = { id: string; header: string; question: string; options: QuestionOption[]; multiSelect?: boolean; allowCustomAnswer?: boolean };
/** Questions a session waits on, answered from Eval Studio. */
export type WaitingQuestion = { requestId: string; questions: Question[] };
export type Answers = Record<string, string | string[]>;

export type SessionState = {
  status: 'running' | 'waiting' | 'idle' | 'failed';
  /** Why the latest turn failed, as a plain sentence. */
  error: string | null;
  entries: TranscriptEntry[];
  /** The running turn so far: its reply and the tools it has open. */
  live: { reply: string; tools: { id: string; title: string; kind: string | null }[] } | null;
  waiting: WaitingQuestion[];
  /** What the session cost so far, as the agent reports it; null when it reports nothing (shown as unknown). */
  cost: { amount: number; currency: string } | null;
  /** The last finished reply. */
  answer: string | null;
  /** Where a person can open the session in its own app (a T3 Code thread), when the backend has one. */
  link?: string | null;
  /** The agent a host runs the session on (T3 Code's provider: "Claude Code"), when the backend says. */
  agent?: string | null;
  /** The model the host runs it on, when the backend says. */
  model?: string | null;
};

type BackendCapabilities = {
  /** Skiller starts the agent itself, so it can run it inside its sandbox. False for T3, whose server runs agents. */
  sandboxable: boolean;
  /** Skiller can hold a session to read-only. */
  readOnly: boolean;
  /** Skiller can stop a turn that is going. */
  interrupt: boolean;
  /** The agent reports what a turn cost. */
  cost: boolean;
};

export interface AgentBackend {
  readonly id: 't3' | 'acp';
  /** `t3`, or `acp:<agent id>`: what a run records. */
  readonly key: string;
  readonly label: string;
  /** The model the session asks for; null for the agent's own default. */
  readonly model: string | null;
  readonly capabilities: BackendCapabilities;
  /** Starts a session with its first turn and returns its id. */
  start(input: StartSession): Promise<string>;
  /** Sends a message: the next turn, queued while one is going. */
  send(sessionId: string, message: string): Promise<void>;
  /** Stops the turn that is going. Throws when the backend can't. */
  interrupt(sessionId: string): Promise<void>;
  read(sessionId: string): Promise<SessionState>;
  /** Waits until the session stops running (idle, failed or waiting on a question), or time runs out. */
  wait(sessionId: string, timeoutMs: number): Promise<SessionState>;
  answer(sessionId: string, requestId: string, answers: Answers): Promise<void>;
  /** Stops the agent. Never throws. */
  close(): Promise<void>;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** `wait` by polling `read`, for backends that can't say when a turn ends. */
export async function pollUntilSettled(read: (id: string) => Promise<SessionState>, id: string, timeoutMs: number, pollMs = 500): Promise<SessionState> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = await read(id);
    if (state.status !== 'running' || Date.now() > deadline) return state;
    await sleep(pollMs);
  }
}
