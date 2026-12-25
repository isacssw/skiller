// Runs a command and resolves with its stdout. Rejects with the command, its exit code and the end of its output.
import { spawn } from 'node:child_process';
import { basename } from 'node:path';

export const run = (cmd: string, args: string[], { timeoutMs = 60_000, env, input }: { timeoutMs?: number; env?: Record<string, string>; input?: string } = {}): Promise<string> =>
  new Promise((resolve, reject) => {
    const command = [basename(cmd), ...args.slice(0, 2)].join(' ');
    const child = spawn(cmd, args, { stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } });
    // It may end without reading its input (EPIPE): how it ended is the answer, not that.
    child.stdin?.on('error', () => {});
    if (input !== undefined) child.stdin?.end(input);
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${command} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
    child.on('error', (error) => { clearTimeout(timer); reject(new Error(`${command} could not start: ${error.message}`)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve(stdout);
      reject(new Error(`${command} exited ${code}: ${(stderr.trim() || stdout.trim()).slice(-2000) || '(no output)'}`));
    });
  });
