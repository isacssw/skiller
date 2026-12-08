// The Overview's three answers above the fold: are my skills improving, is an eval running, what needs me.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentCoverage, NeedRow } from '../src/engine/types.ts';
import { allCovered, guideProgress, improving, needsLine, runningNow } from '../app/renderer/screens/overview/overview.logic.ts';
import { evalsLive } from '../app/renderer/shell/nav.logic.ts';
import { VERDICT, verdictOf } from '../app/renderer/ui/verdict.logic.ts';

const now = new Date('2026-12-07T12:00:00Z');
const run = (n: number, status: string, at: string, done = 0, of = 2) => ({ id: `run-${n}`, number: n, suite: 'fix', status, createdAt: at, counts: { scheduled: of, completed: done } });

test('Running now: the newest live run with its progress; else when the last one started', () => {
  const runs = [run(1, 'complete', '2026-12-07T08:00:00Z'), run(2, 'complete', '2026-12-07T09:00:00Z')];
  assert.deepEqual(runningNow(runs, { fix: 'Fix a reported bug' }, now), { state: 'idle', line: 'Last run 3h ago' });
  assert.deepEqual(runningNow([], {}, now), { state: 'idle', line: '' }, 'before any run, Running now says nothing more: no eval yet is said once, under Needs you');
  const live = runningNow([...runs, run(3, 'running', '2026-12-07T11:59:00Z', 0, 1)], { fix: 'Fix a reported bug' }, now);
  assert.deepEqual(live, { state: 'live', id: 'run-3', title: 'Fix a reported bug', line: 'run #3 · 0 of 1 done', more: 0 });
  const two = runningNow([run(3, 'queued', '2026-12-07T11:00:00Z'), run(4, 'waiting', '2026-12-07T11:30:00Z', 1, 3)], {}, now);
  assert.equal(two.state === 'live' && `${two.line} +${two.more}`, 'run #4 · 1 of 3 done +1', 'queued and waiting count as live; the newest leads');
  assert.equal(evalsLive({ runs: [run(1, 'complete', ''), run(2, 'running', ''), run(3, 'queued', '')] }), 2, 'the sidebar counts live runs only');
  assert.equal(evalsLive(undefined), 0);
});

test('Improving: the latest comparison names its verdict, workflow, runs and thresholds', () => {
  const side = (number: number, date: string, passes: number, measured = 8) => ({ number, date, passes, measured }) as never;
  const hurt = { verdict: 'hurt' as const, before: side(1, '2026-12-07T08:00:00Z', 6), after: side(2, '2026-12-07T09:00:00Z', 4) };
  const helped = { verdict: 'helped' as const, before: side(3, '2026-12-01T08:00:00Z', 2), after: side(4, '2026-12-02T08:00:00Z', 5) };
  const a = improving([{ entry: 'b', title: 'Old', compare: helped }, { entry: 'built:fix', title: 'Fix a reported bug', compare: hurt }]);
  assert.deepEqual(a, { state: 'compared', verdict: 'hurt', entry: 'built:fix', title: 'Fix a reported bug', line: '#1 → #2 · 4 of 8 thresholds' }, 'the newest comparison leads');
  assert.equal(verdictOf(a.state === 'compared' ? a.verdict : null)?.word, 'Worse', 'hurt reads Worse, the word Before / after uses');
  assert.deepEqual(improving([{ entry: 'x', title: 'X', compare: { verdict: null, before: side(1, '', 1), after: null } }]), { state: 'none', line: 'Needs two complete runs', entry: 'x' });
  assert.deepEqual(improving([{ entry: 'x', title: 'X', compare: { ...hurt, verdict: 'not comparable' } }]).state, 'none', 'not comparable is not a verdict');
  assert.deepEqual(improving([]), { state: 'none', line: 'Run a workflow\'s eval twice', entry: null });
  assert.deepEqual(Object.values(VERDICT).map((v) => `${v.glyph} ${v.word}`), ['▲ Better', '▼ Worse', '◆ Mixed', '= Same']);
});

test('Needs you: a count and its kinds in a few words', () => {
  const rows: NeedRow[] = [
    { kind: 'failing', skill: 'Fix', text: 'failed · 0/2 trials passed', run: 'r' },
    { kind: 'inbox', text: '2 eval drafts to review', count: 2 },
  ];
  assert.equal(needsLine(rows), '1 failed run · 2 eval drafts');
  assert.equal(needsLine([]), 'All clear');
  const many: NeedRow[] = [...rows, { kind: 'drift', skill: 'a', text: '' }, { kind: 'drift', skill: 'b', text: '' }];
  assert.equal(needsLine(many), '1 failed run · 2 drifted · …', 'two kinds, then an ellipsis for the rest');
});

test('the guide\'s progress, and agent coverage on one line only when nothing is missing', () => {
  assert.deepEqual(guideProgress({ steps: [{ state: 'done' }, { state: 'done' }, { state: 'now' }] as never }), { done: 2, of: 3 });
  const agent = (missing: string[], loadable = 3): AgentCoverage => ({ agent: 'codex', label: 'Codex', reads: [], state: 'in-use', loadable, total: 3, missing }) as AgentCoverage;
  assert.equal(allCovered([agent([]), agent([])]), true);
  assert.equal(allCovered([agent([]), agent(['tdd'], 2)]), false);
  assert.equal(allCovered([]), false, 'no agent folders: say so, not a line of nothing');
});

test('every word earns its place: the skill count says where they live only when not all here; Reach names the agents', async () => {
  const { overviewSummary, reachLine, evidenceNote } = await import('../app/renderer/screens/overview/overview.logic.ts');
  const agent = (label: string): AgentCoverage => ({ agent: 'codex', label, reads: [], state: 'in-use', loadable: 8, total: 8, missing: [] }) as AgentCoverage;
  const o = (skills: { total: number; private: number; shared: number; team: number }, agents: AgentCoverage[] = []) =>
    ({ skills, reach: { loadable: 8, total: 8, agents }, evidence: { suites: 0, models: [] } }) as never;
  assert.equal(overviewSummary(o({ total: 8, private: 8, shared: 0, team: 0 })), '8 skills of yours', 'all on this Mac: nothing more to say');
  assert.equal(overviewSummary(o({ total: 12, private: 9, shared: 0, team: 3 })), '12 skills of yours · 9 private · 3 team');
  assert.equal(reachLine(o({ total: 8, private: 8, shared: 0, team: 0 }, [agent('Claude Code'), agent('Codex'), agent('Cursor')])), 'Claude Code, Codex and Cursor load every skill');
  assert.equal(reachLine(o({ total: 8, private: 8, shared: 0, team: 0 }, [agent('Codex')])), 'Codex loads every skill');
  assert.equal(evidenceNote(o({ total: 8, private: 8, shared: 0, team: 0 })), '', 'no suites: no note narrating what isn\'t wrong');
});

test('the Evidence line leaves out counts of zero', async () => {
  const { evidenceLine } = await import('../app/renderer/screens/overview/overview.logic.ts');
  const o = (pass: number, fail: number, stale = 0) => ({ evidence: { tested: pass + fail, pass, fail, stale } }) as never;
  assert.equal(evidenceLine(o(0, 4)), '4 fail');
  assert.equal(evidenceLine(o(4, 1)), '4 pass · 1 fail');
  assert.equal(evidenceLine(o(3, 1, 1)), '3 pass · 1 fail · 1 stale');
});
