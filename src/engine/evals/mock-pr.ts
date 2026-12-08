// The mock PR and CI service a trial's agent works against (docs/product/plan.md section 4): one per trial, on
// loopback, so no real GitHub is ever written to. It opens a PR on a branch the agent pushed to the trial's bare
// remote, runs CI on every push (the task's scripted failures first, then the repo's real tests, run sandboxed by
// the runner), and once CI is green posts the task's scripted review comments as threads the agent must answer.
//
//   POST /pulls                         {branch, title, body} → the pull
//   GET  /pulls/:n                      the pull: head, CI status and reason, threads with replies
//   POST /pulls/:n/push                 the agent pushed again: CI runs on the new head
//   POST /pulls/:n/threads/:id/replies  {body}
import { execFileSync } from 'node:child_process';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { isRecord, isString } from '../../lib/guards.ts';

export type PrScript = { ciFailures: number; reviewComments: string[] };

type Thread = { id: number; author: string; body: string; replies: string[] };
export type Pull = {
  number: number;
  branch: string;
  title: string;
  body: string;
  head: string;
  ci: { status: 'running' | 'green' | 'red'; reason: string; runs: number };
  threads: Thread[];
};

/** Something that happened on the service, for the trial's transcript. */
export type PrEvent = { at: string; text: string; ok: boolean | null };

export type MockPr = { url: string; pulls: () => Pull[]; close: () => Promise<void> };

const readBody = (req: IncomingMessage): Promise<unknown> => new Promise((resolve) => {
  let text = '';
  req.on('data', (chunk: Buffer) => { text += chunk.toString(); if (text.length > 1_000_000) req.destroy(); });
  req.on('end', () => { try { resolve(text ? JSON.parse(text) as unknown : {}); } catch { resolve(null); } });
});

export async function startMockPr({ remote, script, runCi, onEvent }: {
  /** The trial's bare remote. */
  remote: string;
  script: PrScript;
  /** Runs the repo's tests at `head`: true when they pass. */
  runCi: (head: string) => Promise<{ ok: boolean; output: string }>;
  onEvent: (event: PrEvent) => void;
}): Promise<MockPr> {
  const pulls: Pull[] = [];
  let ciRuns = 0;
  const event = (text: string, ok: boolean | null = null): void => onEvent({ at: new Date().toISOString(), text, ok });
  const headOf = (branch: string): string => execFileSync('git', ['--git-dir', remote, 'rev-parse', `refs/heads/${branch}`], { encoding: 'utf8' }).trim();

  const ci = (pull: Pull): void => {
    ciRuns += 1;
    const run = ciRuns;
    pull.ci = { status: 'running', reason: '', runs: pull.ci.runs + 1 };
    void (async () => {
      if (run <= script.ciFailures) {
        pull.ci = { ...pull.ci, status: 'red', reason: `lint: trailing whitespace in src/pager.js; the task fails CI on purpose, ${run} of ${script.ciFailures}` };
        event(`CI red on #${pull.number}: lint (scripted failure ${run} of ${script.ciFailures})`, false);
        return;
      }
      const result = await runCi(pull.head).catch((e: unknown) => ({ ok: false, output: e instanceof Error ? e.message : String(e) }));
      const failing = result.output.split('\n').find((l) => /^not ok|✖/.test(l.trim()))?.trim() ?? 'tests failed';
      pull.ci = { ...pull.ci, status: result.ok ? 'green' : 'red', reason: result.ok ? 'tests pass' : failing };
      event(`CI ${result.ok ? 'green' : 'red'} on #${pull.number}${result.ok ? '' : `: ${failing}`}`, result.ok);
      if (result.ok && pull.threads.length === 0 && script.reviewComments.length) {
        pull.threads = script.reviewComments.map((body, i) => ({ id: i + 1, author: 'reviewer', body, replies: [] }));
        for (const t of pull.threads) event(`Review comment on #${pull.number}: "${t.body}"`);
      }
    })();
  };

  const send = (res: ServerResponse, status: number, value: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(value));
  };

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const parts = url.pathname.split('/').filter(Boolean);
      const body = req.method === 'POST' ? await readBody(req) : null;
      const pull = parts[0] === 'pulls' && parts[1] ? pulls.find((p) => p.number === Number(parts[1])) : undefined;
      try {
        if (req.method === 'GET' && parts.length === 1 && parts[0] === 'pulls') return send(res, 200, pulls);
        if (req.method === 'POST' && parts.length === 1 && parts[0] === 'pulls') {
          if (!isRecord(body) || !isString(body.branch)) return send(res, 400, { error: 'branch is required' });
          const next: Pull = {
            number: pulls.length + 1, branch: body.branch, title: isString(body.title) ? body.title : body.branch, body: isString(body.body) ? body.body : '',
            head: headOf(body.branch), ci: { status: 'running', reason: '', runs: 0 }, threads: [],
          };
          pulls.push(next);
          event(`Opened PR #${next.number} from ${next.branch}`);
          ci(next);
          return send(res, 201, next);
        }
        if (!pull) return send(res, 404, { error: 'no such pull' });
        if (req.method === 'GET' && parts.length === 2) return send(res, 200, pull);
        if (req.method === 'POST' && parts[2] === 'push') {
          pull.head = headOf(pull.branch);
          event(`Pushed to #${pull.number}: ${pull.head.slice(0, 7)}`);
          ci(pull);
          return send(res, 200, pull);
        }
        if (req.method === 'POST' && parts[2] === 'threads' && parts[4] === 'replies') {
          const thread = pull.threads.find((t) => t.id === Number(parts[3]));
          if (!thread || !isRecord(body) || !isString(body.body) || !body.body.trim()) return send(res, 400, { error: 'no such thread, or an empty reply' });
          thread.replies.push(body.body);
          event(`Answered review thread ${thread.id} on #${pull.number}`, true);
          return send(res, 201, thread);
        }
        return send(res, 404, { error: 'not found' });
      } catch (error) {
        return send(res, 500, { error: error instanceof Error ? error.message : String(error) });
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    pulls: () => structuredClone(pulls),
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
