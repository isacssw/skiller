#!/usr/bin/env node
// A stand-in for T3 Code's `t3` command, for tests: one thread whose reply streams in. The first `thread show` calls
// return the reply's opening words with a run still going, as T3 does while the agent writes; later calls return the
// whole reply (FAKE_T3_REPLY, a file) with the run ended. State lives in FAKE_T3_STATE (a JSON file).
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

const statePath = process.env.FAKE_T3_STATE;
if (!statePath) { console.error('FAKE_T3_STATE is not set'); process.exit(2); }
const read = () => { try { return JSON.parse(readFileSync(statePath, 'utf8')); } catch { return { starts: 0, shows: 0, sent: [] }; } };
const state = read();
// Atomic: a `show` running beside a `start` must never read a half-written file (it would count no starts).
const save = () => { const tmp = `${statePath}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(state)); renameSync(tmp, statePath); };
const [group, command] = process.argv.slice(2);
const stdin = () => { try { return readFileSync(0, 'utf8'); } catch { return ''; } };

if (group === 'project') { console.log('{}'); process.exit(0); }
if (group === 'thread' && command === 'start') {
  state.starts += 1;
  state.brief = stdin();
  state.shows = 0;
  save();
  console.log(JSON.stringify({ threadId: `th-${state.starts}` }));
} else if (group === 'thread' && command === 'send') {
  state.sent.push(stdin());
  save();
  console.log('{}');
} else if (group === 'thread' && command === 'show') {
  state.shows += 1;
  save();
  const reply = readFileSync(process.env.FAKE_T3_REPLY ?? '', 'utf8');
  const streaming = state.shows <= Number(process.env.FAKE_T3_STREAMING_READS ?? '3');
  const id = `th-${state.starts}`;
  const run = `run:thread:${encodeURIComponent(id)}:ordinal:1`;
  console.log(JSON.stringify({
    thread: { threadId: id, link: `https://app.t3.codes/threads/env/${encodeURIComponent(id)}`, activeRunId: streaming ? run : null, pendingRequestCount: 0, providerInstanceId: 'claudeAgent', model: 'claude-test' },
    messages: [{ role: 'user', runId: run, text: state.brief ?? '' }, { role: 'assistant', runId: run, text: streaming ? reply.slice(0, reply.indexOf('```')) : reply }],
  }));
} else {
  console.error(`fake t3: unknown command ${group} ${command}`);
  process.exit(2);
}
