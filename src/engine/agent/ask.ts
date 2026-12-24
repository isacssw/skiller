// One question to the agent you picked: one read-only turn in a scratch folder, its last reply back. T3 Code runs it
// on its own server; an ACP agent runs in Skiller's sandbox, which holds nothing of yours but what the brief says.
// The check's drafts (checks.ts) and the session reviews (session-review.ts) ask this way.
import type { AgentBackend, SessionState } from './backend.ts';
import { launchFor } from './agents.ts';
import { backendFor, chooseAgent, type AgentChoice } from './select.ts';
import { egressProxy, NO_SANDBOX, programDirs, sandboxAvailable, sandboxEnv, spawnSandboxed } from '../evals/sandbox.ts';
import { join } from 'node:path';

/** Why your agent can't be asked anything here, in a sentence; null when it can. T3 Code runs outside the sandbox. */
export function askBlocked(home: string): string | null {
  try {
    const choice = chooseAgent(home);
    if (choice.backend === 't3') return null;
    if (!sandboxAvailable()) return NO_SANDBOX.acp;
    const launch = launchFor(choice.agent, {});
    return 'missing' in launch ? launch.missing : null;
  } catch (e) { return e instanceof Error ? e.message : String(e); }
}

export type Ask = {
  home: string;
  choice: AgentChoice;
  /** The scratch folder, with its `home/` and `tmp/`: the only one the agent may write in. */
  workdir: string;
  /** Where it works; the scratch folder itself unless said. */
  cwd?: string;
  title: string;
  brief: string;
  signal: AbortSignal;
  minutes: number;
  /** What to do when it gives no answer, as a sentence: "Draft again, or write your own." */
  next: string;
  /** What the turn cost, when the agent says, whether or not it answered. */
  onCost?: (usd: number) => void;
  log: (line: string) => void;
  /** Tests: a stand-in for T3 Code's `t3` command. */
  t3Bin?: string;
};

/** Asks, waits for the turn to end, and returns the last reply. Throws a sentence when there is none, or on a cancel. */
export async function askAgent({ home, choice, workdir, cwd = workdir, title, brief, signal, minutes, next, onCost, log, t3Bin }: Ask): Promise<string> {
  if (choice.backend === 'acp' && !sandboxAvailable()) throw new Error(NO_SANDBOX.acp);
  const proxy = await egressProxy(choice.backend === 'acp' ? choice.agent.apiHosts : [], (e) => { if (!e.allowed) log(`${title}: refused a connection to ${e.target}.`); });
  const port = Number(new URL(proxy.url).port);
  const env = sandboxEnv(join(workdir, 'home'), join(workdir, 'tmp'), { HTTPS_PROXY: proxy.url, HTTP_PROXY: proxy.url, https_proxy: proxy.url, http_proxy: proxy.url });
  let backend: AgentBackend | undefined;
  let state: SessionState | undefined;
  // An agent can hang anywhere, also before it has started: a stop and the time limit end the wait, whatever it waits on.
  let end = (_why: Error): void => {};
  const ended = new Promise<never>((_resolve, reject) => { end = reject; });
  ended.catch(() => {});
  const onAbort = (): void => end(new Error('Stopped.'));
  signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => end(new Error(`The agent took over ${minutes} minutes. ${next}`)), minutes * 60_000);
  try {
    if (signal.aborted) throw new Error('Stopped.');
    backend = backendFor(choice, {
      env, log, ...(t3Bin ? { t3Bin } : {}),
      spawn: (launch, at) => spawnSandboxed(launch, { workdir, protect: [home], readable: programDirs(launch, [home]), ports: [port] }, at),
    });
    const id = await Promise.race([backend.start({ cwd, title, brief, access: 'read-only' }), ended]);
    do state = await Promise.race([backend.wait(id, 500), ended]); while (state.status === 'running');
    if (state.status === 'waiting') throw new Error(`The agent asked a question instead. ${next}`);
    const reply = state.entries.filter((e) => e.role === 'assistant').at(-1)?.text ?? state.answer ?? '';
    // A turn that failed after a whole block was sent still answered; one cut off mid-reply says why it stopped.
    if (state.error && !/\n```\s*$/.test(reply)) throw new Error(`The agent stopped: ${state.error}`);
    return reply;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
    if (state?.cost) onCost?.(state.cost.amount);
    await backend?.close().catch(() => {});
    await proxy.close();
  }
}
