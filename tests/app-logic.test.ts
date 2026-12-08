// The renderer's pure logic: the update row, the drift diff, the workflow map layout, ⌘K and the Overview's links.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import type { AppRelease, AppUpdatePhase, AppUpdateView } from '../src/app-updates.ts';
import type { Workflow, WorkflowNode } from '../src/core/types.ts';
import type { ActionView, Overview, PlannedOp, SkillEvidence } from '../src/engine/types.ts';
import { coverageTarget, evidenceLine, loopGuide, needTarget, needsLine, needsYou, overviewSummary, reachTarget, stepButton, workflowOrder } from '../app/renderer/screens/overview/overview.logic.ts';
import { diffCount, diffLines, diffParts } from '../app/renderer/ui/diff.logic.ts';
import { approveBlock, canApprove, elapsed, failedTasks, fixGoal, isLong, latestStep, proposalBusy, proposalLine, proposalMilestones, skillRoles, workingSince, skillPickerRows, backToRun } from '../app/renderer/ui/edit-proposal.logic.ts';
import { inboxNow, inboxWords } from '../app/renderer/shell/inbox.logic.ts';
import { reviewLine, sentText, versionBy } from '../app/renderer/ui/proposal.logic.ts';
import { actionLine, groupByTarget, opLine } from '../app/renderer/ui/plan.logic.ts';
import { agentsCell, blurb, evalSummary, evidenceCell, loadedBy, quietColumns, failedTargets, drawerWide, skillChecks, suiteEvidenceLine } from '../app/renderer/screens/skills/skills.logic.ts';
import { ALL_CHECKS, allChecksRow, baselineOff, changedLabel, changeFirst, detailsLabel, checkGlyph, checkWord, deltaBetter, deltaText, deltaTone, fixSkills, fromForm, metricText, nextStep, NOT_FULLY_SCORED, rowWhy, rubricNote, rubricRow, shownDelta, thresholdsNote, thresholdText, toForm, verdictLines, verdictText } from '../app/renderer/screens/workflows/compare.logic.ts';
import { changedSince, completionText, emptyNext, emptyScore, gradedText, headline, layoutPlot, policyLine, primaryAction, rubricEyebrow, rubricText, tickLabel, verdictWord, whereRan } from '../app/renderer/screens/workflows/scores.logic.ts';
import { addPicks, defaultTicks, isSkillName } from '../app/renderer/shell/add.logic.ts';
import { arrowHead, edgePath, layout, NODE_H, NODE_W, RING, sectionsOf, sequenceOf, shortLabel } from '../app/renderer/screens/workflows/layout.logic.ts';
import {
  checkDraft, defaultView, draftOk, emptyDraft, findMatches, LIST_ABOVE, focusOn, groupEntries, headerTones, moveInList, moveInMap, moveStep, newWorkflowTone, pickDefault, teamScoreTargets, workflowIdFrom, yourSkillNames,
} from '../app/renderer/screens/workflows/workflows.logic.ts';
import { JUMP_MAX, jumpItems, rankJump } from '../app/renderer/shell/quickjump.logic.ts';
import { updateRow } from '../app/renderer/shell/update.logic.ts';
import type { ScorePoint, SuiteContent } from '../src/engine/model.ts';
import { connectProblem, teamTile } from '../app/renderer/shell/team.logic.ts';
import { inboxCounts, inboxSummary, inFilter, itemText } from '../app/renderer/screens/inbox/inbox.logic.ts';
import { shareOff, teamActions, teamBadge, teamRowsFor } from '../app/renderer/screens/skills/team.logic.ts';
import { memberControls, SERVER_DOCS_URL, stoppable, teamStatusLine } from '../app/renderer/screens/settings/team-settings.logic.ts';
import { opensInBrowser } from '../src/links.ts';
import { agentLine, proposable, teamRunOff } from '../app/renderer/screens/evals/team-evals.logic.ts';
import type { EvalSuite, Proposal, Run, TeamSkill, Trial } from '../src/engine/model.ts';
import { compareSides, DEFAULT_THRESHOLDS, runMetrics } from '../src/engine/evals/compare.ts';
import type { EvalsView, InboxItem, TeamSkillRow, TeamView } from '../src/engine/types.ts';
import { loopSteps } from '../app/renderer/ui/loop.logic.ts';
import { shownSkill, toolKindsOf } from '../app/renderer/ui/tool-skills.logic.ts';
import { CELL, applyEdit, type SuiteEdit, conversationText, duration, eventBadge, failureLines, failuresFirst, money, runCounts, runStatusWord, runVerdict, trialsPassed, runMove, versionDiff, draftTargets } from '../app/renderer/screens/evals/evals.logic.ts';
import {
  agentName, clock, compareLine, compareTarget, draftMilestones, fixtureLine, gridLegend, rowTrial, rubricCount, rubricCountsLine, runPrimary, runSubtitle, showPassK, suiteGlanceLine, summaryState,
  taskMeta, noReferenceLine, refGroups, taskWhyLine, trialsEstimate, turnStartedAt,
} from '../app/renderer/screens/evals/evals.logic.ts';
import { markdownBlocks } from '../app/renderer/ui/markdown.logic.ts';

const release: AppRelease = {
  version: '0.1.0-alpha.2', prerelease: true, notes: '', publishedAt: null, url: 'u',
  dmg: { name: 'Skiller-0.1.0-alpha.2-arm64.dmg', url: 'u', size: 90_000_000 }, sums: { url: 'u' },
};
const view = (phase: AppUpdatePhase): AppUpdateView => ({ ...phase, current: '0.1.0-alpha.1', updatedFrom: null });

test('the update row says one thing per state and offers the one next step', () => {
  assert.deepEqual(updateRow(view({ state: 'unavailable', reason: 'Running from source.' })), { line: 'Running from source.', tone: 'quiet' });
  assert.equal(updateRow(view({ state: 'idle' })).action?.kind, 'check');
  assert.deepEqual(updateRow(view({ state: 'available', release, checkedAt: 'now' })), { line: '0.1.0-alpha.2 is out.', tone: 'blood', action: { kind: 'download', label: 'Download' } });
  assert.equal(updateRow(view({ state: 'downloading', release, received: 45_000_000, total: 90_000_000 })).line, 'Downloading 45 MB of 90 MB');
  assert.equal(updateRow(view({ state: 'downloading', release, received: 45_000_000, total: 90_000_000 })).action?.kind, 'cancel');
  assert.equal(updateRow(view({ state: 'ready', release, install: { kind: 'replace' } })).action?.label, 'Restart to update');
  assert.equal(updateRow(view({ state: 'ready', release, install: { kind: 'installer', reason: 'Skiller is running from its disk image.', folder: 'Applications' } })).action?.kind, 'openInstaller');
  // A failed check (no releases yet, offline) is quiet; a failed download can be retried.
  assert.deepEqual(updateRow(view({ state: 'error', stage: 'check', message: 'No releases are published yet.' })), { line: 'No releases are published yet.', tone: 'quiet', action: { kind: 'check', label: 'Check again' } });
  assert.equal(updateRow(view({ state: 'error', stage: 'download', message: 'x', release })).action?.kind, 'download');
  assert.equal(updateRow(view({ state: 'error', stage: 'install', message: 'x', release })).action?.kind, 'check', 'a failed install is never retried blindly');
});

test('the drift diff keeps shared lines and marks what each copy adds or drops', () => {
  assert.deepEqual(diffLines('', 'a\n\nb'), [{ kind: 'add', text: 'a' }, { kind: 'add', text: '' }, { kind: 'add', text: 'b' }], 'a new file is all additions, blank lines too');
  assert.deepEqual(diffLines('a\nb\nc', 'a\nc\nd'), [
    { kind: 'same', text: 'a' }, { kind: 'del', text: 'b' }, { kind: 'same', text: 'c' }, { kind: 'add', text: 'd' },
  ]);
});

const node = (id: string, group: string, kind: WorkflowNode['kind'] = 'skill'): WorkflowNode =>
  ({ id, label: id, group, kind, depth: 1, path: `/x/${id}`, missing: false });

test('the workflow map puts the entry first, docs next, then skills, then one column per prefix group', () => {
  const workflow: Workflow = {
    id: 'bald-mode', kind: 'skill', title: 'bald-mode', skill: 'bald-mode', entry: 'skill:bald-mode', root: '/x',
    nodes: [node('skill:bald-mode', 'entry'), node('doc:play', 'playbook', 'doc'), node('skill:tdd', 'skill'), node('skill:principle-dry', 'principle')],
    edges: [],
  };
  const { nodes, columns } = layout(workflow);
  assert.deepEqual(columns.map((c) => c.title), ['Entry', 'Playbooks and docs', 'Skills', 'Principles']);
  const col = (id: string) => nodes.find((n) => n.id === id)?.col;
  assert.deepEqual([col('skill:bald-mode'), col('doc:play'), col('skill:tdd'), col('skill:principle-dry')], [0, 1, 2, 3]);
  const principle = nodes.find((n) => n.id === 'skill:principle-dry')!;
  assert.equal(shortLabel({ ...principle, label: 'principle-dry' }), 'dry', 'the group prefix is dropped in its own column');
  const [a, b] = [nodes.find((n) => n.col === 0)!, nodes.find((n) => n.col === 2)!];
  assert.match(edgePath(a, b), new RegExp(`^M${a.x + NODE_W},`), 'edges leave from the right side');
  // An edge that skips a column runs along a lane past the boxes there, never behind one (the bug-fix map's entry edges).
  const mid = { ...a, id: 'doc:mid', col: 1, x: a.x + NODE_W + 40 };
  const far = { ...b, y: a.y };
  const lane = Number(/L[\d.]+,(-?[\d.]+)/.exec(edgePath(a, far, [a, mid, far]))?.[1]);
  assert.ok(lane < mid.y || lane > mid.y + NODE_H, `the lane (${lane}) clears the box in the skipped column (${mid.y}–${mid.y + NODE_H})`);
  assert.doesNotMatch(edgePath(a, far, [a, far]), /L/, 'with nothing in the way it is one curve');
});

/** bug-fix → opening-a-pr → babysit, calling tdd and a missing unslop, with one doc. */
const bugFix: Workflow = {
  id: 'bald-mode/playbooks/bug-fix.md', kind: 'playbook', title: 'bug-fix', skill: 'bald-mode', entry: 'doc:bug-fix', root: '/x',
  nodes: [
    { ...node('doc:bug-fix', 'entry', 'doc'), label: 'bug-fix', stage: 0, depth: 0 },
    { ...node('doc:babysit', 'stage', 'doc'), label: 'babysit', stage: 2, depth: 2 },
    { ...node('doc:opening-a-pr', 'stage', 'doc'), label: 'opening-a-pr', stage: 1 },
    { ...node('skill:unslop', 'skill'), label: 'unslop', missing: true, depth: 2 },
    { ...node('skill:tdd', 'skill'), label: 'tdd' },
    { ...node('doc:triage', 'doc', 'doc'), label: 'triage', depth: 3 },
  ],
  edges: [
    { from: 'doc:bug-fix', to: 'doc:opening-a-pr', calls: [] },
    { from: 'doc:bug-fix', to: 'skill:tdd', calls: [] },
    { from: 'doc:opening-a-pr', to: 'skill:unslop', calls: [] },
    { from: 'doc:opening-a-pr', to: 'doc:babysit', calls: [] },
    { from: 'doc:babysit', to: 'doc:triage', calls: [] },
  ],
};

test('a playbook workflow maps the entry, its stages in the order they run, then called skills, then docs', () => {
  const { nodes, columns } = layout(bugFix);
  assert.deepEqual(columns.map((c) => c.title), ['Entry', 'Stages', 'Called skills', 'Docs']);
  const at = (id: string) => nodes.find((n) => n.id === id);
  assert.deepEqual(['doc:bug-fix', 'doc:opening-a-pr', 'doc:babysit', 'skill:tdd', 'skill:unslop', 'doc:triage'].map((id) => at(id)?.col), [0, 1, 1, 2, 2, 3]);
  assert.ok((at('doc:opening-a-pr')?.y ?? 0) < (at('doc:babysit')?.y ?? 0), 'stages read top to bottom in the order they run');
  assert.deepEqual(sectionsOf(bugFix).map((s) => [s.title, s.nodes.map((n) => n.label)]), [
    ['Entry', ['bug-fix']],
    ['Playbooks, in order', ['opening-a-pr', 'babysit']],
    ['Called skills', ['tdd', 'unslop']],
    ['Docs', ['triage']],
  ], 'the List twin reads Entry → playbooks → skills → docs');
});

test('no node, ring or column title on the map reaches past its edge', () => {
  const { nodes, columns, width, height } = layout(bugFix);
  for (const n of nodes) {
    assert.ok(n.x - RING >= 0 && n.x + NODE_W + RING <= width, `${n.label}'s focus ring fits across (${n.x - RING}..${n.x + NODE_W + RING} of ${width})`);
    assert.ok(n.y - RING >= 0 && n.y + NODE_H + RING <= height, `${n.label}'s focus ring fits down`);
  }
  for (const c of columns) assert.ok(c.x >= 0, `${c.title} starts inside the map`);
  const [entry] = nodes.filter((n) => n.col === 0);
  assert.equal(columns[0]?.x, entry?.x, 'a column title lines up with its nodes');
});

test('Find, Focus and the arrow keys on a workflow', () => {
  const order = sectionsOf(bugFix).flatMap((s) => s.nodes.map((n) => n.id));
  assert.deepEqual(findMatches(bugFix, 'PR', order), ['doc:opening-a-pr'], 'find ignores case');
  assert.deepEqual(findMatches(bugFix, '  ', order), []);
  const focused = focusOn(bugFix, 'doc:opening-a-pr');
  assert.deepEqual(focused.nodes.map((n) => n.label).sort(), ['babysit', 'bug-fix', 'opening-a-pr', 'unslop'], 'focus keeps one hop either way');
  assert.equal(focused.edges.length, 3);

  assert.equal(moveInList(order, 'doc:bug-fix', 'ArrowDown'), 'doc:opening-a-pr');
  assert.equal(moveInList(order, 'doc:bug-fix', 'ArrowUp'), 'doc:bug-fix', 'stops at the top');
  assert.equal(moveInList(order, 'doc:bug-fix', 'End'), 'doc:triage');
  const { nodes } = layout(bugFix);
  assert.equal(moveInMap(nodes, 'doc:bug-fix', 'ArrowRight'), 'doc:opening-a-pr', 'right from the entry is the first stage');
  assert.equal(moveInMap(nodes, 'doc:opening-a-pr', 'ArrowDown'), 'doc:babysit', 'down walks the stages in order');
  assert.equal(moveInMap(nodes, 'doc:babysit', 'ArrowRight'), 'skill:unslop', 'right goes to the nearest called skill');
  assert.equal(moveInMap(nodes, 'skill:unslop', 'ArrowUp'), 'skill:tdd', 'up walks the column');
  assert.equal(moveInMap(nodes, 'doc:bug-fix', 'ArrowLeft'), 'doc:bug-fix', 'stays put at the edge');
  assert.equal(moveInMap(nodes, undefined, 'ArrowDown'), 'doc:bug-fix', 'with nothing focused it starts at the entry');

  const entries = [
    { id: 'bald-mode/playbooks/bug-fix.md', kind: 'playbook' as const, title: 'bug-fix', skill: 'bald-mode' },
    { id: 'bald-mode', kind: 'skill' as const, title: 'bald-mode', skill: 'bald-mode' },
  ];
  assert.equal(pickDefault(entries), 'bald-mode/playbooks/bug-fix.md', 'bug-fix opens first');
  assert.equal(pickDefault(entries, 'bald-mode'), 'bald-mode', 'a workflow asked for by ⌘K opens instead');
  assert.equal(pickDefault(entries, 'gone'), 'bald-mode/playbooks/bug-fix.md');
});

test('⌘K: screens with no query; then exact, prefix, word start, anywhere; capped', () => {
  const scan = { home: '/h', scannedAt: '', locations: [], skills: ['tdd', 'tdd-helper', 'make-tdd', 'grill-me'].map((name) => ({
    id: name, name, description: '', drift: false, clash: false,
    copies: [{ realPath: `/h/${name}`, hash: 'x', modifiedAt: '', frontmatter: {}, lineage: 'user', installs: [{ path: `/h/${name}`, agent: 'shared' as const, kind: 'user' as const, via: 'folder' as const }] }],
  })) };
  const items = jumpItems(scan);
  assert.deepEqual(rankJump(items, '').map((i) => i.label), ['Overview', 'Skills', 'Workflows', 'Evals', 'Inbox', 'Settings']);
  assert.deepEqual(rankJump(items, 'tdd').map((i) => i.id), ['skill:tdd', 'workflow:tdd', 'skill:tdd-helper', 'workflow:tdd-helper', 'skill:make-tdd', 'workflow:make-tdd']);
  assert.deepEqual(rankJump(items, 'inb').map((i) => i.target), [{ screen: 'inbox' }]);
  assert.deepEqual(rankJump(items, 'grill')[0]?.target, { screen: 'skills', focus: { label: 'grill-me', names: ['grill-me'], select: 'grill-me' } });
  assert.equal(rankJump(items, 'zzz').length, 0);
  const many = jumpItems({ ...scan, skills: Array.from({ length: 50 }, (_, i) => ({ ...scan.skills[0]!, name: `lib-${i}` })) });
  assert.equal(rankJump(many, 'lib').length, JUMP_MAX);
});

test('a long diff shows its changes with a few lines around them; the rest folds', () => {
  const before = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n');
  const after = before.replace('line 3', 'line three').replace('line 25', 'line twenty-five');
  const lines = diffLines(before, after);
  const parts = diffParts(lines, 3);
  assert.deepEqual(parts.map((p) => [p.kind, p.lines.length]), [['shown', 8], ['folded', 15], ['shown', 9]], 'two hunks, the middle folded');
  assert.equal(parts.flatMap((p) => p.lines).length, lines.length, 'a fold keeps its lines, to open');
  assert.deepEqual(diffCount(lines), { added: 2, removed: 2 });
  assert.deepEqual(diffParts(diffLines('a\nb\nc\nd\ne', 'a\nb\nc\nd\nE'), 3).map((p) => p.kind), ['shown'], 'a fold of one line just shows it');
  assert.deepEqual(diffParts(diffLines('a\nb', 'a\nb'), 3).map((p) => p.kind), ['folded'], 'no change: all folded');
});

test('Overview: the summary counts only what asks for a decision; rows and bars lead to a filtered view', () => {
  const base: Overview = {
    home: '/h', scannedAt: '', folders: { checked: 14, found: 3 },
    skills: { total: 8, private: 8, shared: 0, team: 0 },
    evidence: { tested: 0, pass: 0, fail: 0, stale: 0, untested: 8, suites: 0, models: [] },
    reach: { loadable: 7, total: 8, agents: [] },
    needsYou: { rows: [{ kind: 'untested', count: 8, text: '8 skills have no eval yet' }], more: 0, urgent: 0 },
    inbox: 0, workflows: [], team: { state: 'unpaired' },
  };
  assert.equal(overviewSummary(base), '8 skills of yours', 'the line under the title counts skills; Needs you has its own answer');
  assert.equal(needsYou(base).urgent, 0, 'untested is not bad health');
  assert.deepEqual(needTarget({ kind: 'untested', count: 8, text: '' }), { screen: 'skills', focus: { label: 'No eval yet', names: [], evidence: 'untested' } }, 'untested leads to the untested skills, where drafting starts');
  assert.equal(needsYou({ ...base, needsYou: { ...base.needsYou, urgent: 17 } }).urgent, 17);
  assert.equal(overviewSummary({ ...base, skills: { total: 0, private: 0, shared: 0, team: 0 } }), 'No skills found on this Mac yet.');
  assert.equal(evidenceLine(base), 'No evals yet');
  const twoSuites = { suites: [{ id: 'bald-mode', status: 'draft' }, { id: 'bug-fix', status: 'approved' }, { id: 'old', status: 'retired' }], runs: [] };
  assert.equal(evidenceLine(base, twoSuites), '2 suites drafted, none run yet', 'suites with no run yet are not "no evals"');
  assert.equal(evidenceLine(base, { ...twoSuites, runs: [{ suite: 'bug-fix' }] }), '2 suites drafted, 1 run, none scored yet');
  assert.equal(evidenceLine(base, { suites: [], runs: [] }), 'No evals yet');
  assert.equal(evidenceLine(base, { suites: [{ id: 'x', status: 'drafting' }], runs: [] }), '1 suite being drafted', 'a suite the agent is still drafting is not drafted yet');
  assert.equal(evidenceLine(base, { suites: [...twoSuites.suites, { id: 'x', status: 'drafting' }], runs: [] }), '2 suites drafted, none run yet · 1 suite being drafted');
  assert.deepEqual(needTarget({ kind: 'drift', skill: 'tdd', text: '' }), { screen: 'skills', focus: { label: 'tdd', names: ['tdd'], select: 'tdd' } });
  const codex = { agent: 'codex' as const, label: 'Codex', reads: [], state: 'in-use' as const, loadable: 7, total: 8, missing: ['skill-creator'] };
  assert.deepEqual(coverageTarget(codex), { screen: 'skills', focus: { label: 'Missing from Codex', names: ['skill-creator'] } });
  assert.equal(coverageTarget({ ...codex, loadable: 8, missing: [] }), null, 'no gaps, no link');
  assert.deepEqual(reachTarget([codex, { ...codex, agent: 'cursor', label: 'Cursor', missing: ['skill-creator', 'architect'] }]),
    { screen: 'skills', focus: { label: 'Not loaded by every agent', names: ['architect', 'skill-creator'] } }, 'the Reach tile lists each gap once');
  assert.equal(reachTarget([{ ...codex, missing: [] }]), null, 'no gaps, no link');

  // The Inbox: one row standing for each item in it, counted as the sidebar badge counts them.
  const inboxRow = { kind: 'inbox' as const, count: 2, text: '2 waiting in the Inbox' };
  const withInbox = { ...base, inbox: 2, needsYou: { rows: [{ kind: 'drift' as const, skill: 'tdd', text: 'drifted' }, inboxRow, ...base.needsYou.rows], more: 0, urgent: 2 } };
  assert.equal(needsYou(withInbox).urgent, 3, 'the drift, then each item in the Inbox');
  assert.equal(needsLine(needsYou(withInbox).rows), '1 drifted · 2 waiting in the Inbox', 'the Needs you answer names the Inbox in its own words');
  assert.equal(needsYou(withInbox, 3, '3 eval drafts to review').urgent, 4, 'the badge\'s live count wins');
  assert.equal(needsLine(needsYou(withInbox, 3, '3 eval drafts to review').rows), '1 drifted · 3 eval drafts', 'and its words');
  assert.equal(needsYou({ ...base, inbox: 2, needsYou: { ...base.needsYou, rows: [inboxRow, ...base.needsYou.rows], urgent: 1 } }, 2, '2 eval drafts to review').urgent,
    2, 'only the Inbox: Needs you counts what waits, as the Inbox badge does');
  assert.deepEqual(needsYou(withInbox, 3).rows.map((r) => r.text), ['drifted', '3 waiting in the Inbox']);
  assert.deepEqual(needsYou(withInbox, 0).rows.map((r) => r.kind), ['drift'], 'an empty Inbox has no row');
  assert.deepEqual(needsYou(base, 1).rows.map((r) => r.text), ['1 waiting in the Inbox'], 'a new Inbox item shows before the Overview reads it again');
  assert.equal(needsYou(base).untested?.kind, 'untested');
  assert.deepEqual(needsYou(base, 2, '2 eval drafts to review').rows.map((r) => r.text), ['2 eval drafts to review'], 'the row says what waits, as the badge does');
});

test('the Inbox count in words: what waits, by kind, counting only what needs you', () => {
  const draft = (id: string): InboxItem => ({ kind: 'eval-draft', id, act: true, suiteId: id, title: id, version: 1, createdAt: '' });
  const proposal = (why: 'review' | 'changes-requested' | 'waiting', act: boolean): InboxItem => ({ kind: 'proposal', id: why, act, proposal: {} as Proposal, why });
  assert.equal(inboxWords([draft('a'), draft('b')], 2), '2 eval drafts to review');
  assert.equal(inboxWords([draft('a'), proposal('review', true), proposal('waiting', false), { kind: 'update', id: 'u', act: true, skill: 'tdd', from: 1, to: 2, edits: false }], 3),
    '1 eval draft to review, 1 team proposal to review, 1 team update', 'yours waiting on someone else is not counted');
  assert.equal(inboxWords([proposal('changes-requested', true)], 1), '1 of yours sent back with changes');
  assert.equal(inboxWords(undefined, 2), '2 waiting in the Inbox', 'before the Inbox is read: the number');

  // The draft open in Eval Studio is in front of you: the badge leaves it out.
  const items = [draft('fix-a-bug'), draft('tdd'), proposal('waiting', false)];
  assert.deepEqual(inboxNow(items, 2, null), { items, count: 2 }, 'nothing open: as the Inbox has it');
  const now = inboxNow(items, 2, 'fix-a-bug');
  assert.equal(now.count, 1, 'the draft you are looking at does not count');
  assert.equal(inboxWords(now.items, now.count), '1 eval draft to review');
  assert.equal(inboxNow(items, 2, 'approved-suite').count, 2, 'a suite that is no draft changes nothing');
  assert.deepEqual(inboxNow(undefined, 3, 'fix-a-bug'), { items: undefined, count: 3 }, 'before the Inbox is read: the number');
});

test('a toast says what happened as a sentence', () => {
  const a = { title: "Apply the agent's edit to diagnosing-bugs", failed: 0 } as ActionView;
  assert.equal(actionLine(a), "Applied the agent's edit to diagnosing-bugs.");
  assert.equal(actionLine({ ...a, title: 'Save deslop' }), 'Saved deslop.');
  assert.equal(actionLine({ ...a, title: 'Undo: Save deslop' }), 'Undid “Save deslop”.');
  assert.equal(actionLine({ ...a, title: 'Sync missing: 3 links' }), 'Synced the missing 3 links.');
  assert.equal(actionLine({ ...a, title: 'Delete tdd', failed: 2 }), 'Deleted tdd, but 2 steps failed.');
  assert.equal(actionLine({ ...a, title: 'Nothing to sync' }), 'Nothing to sync.');
});

test('the editor checks the frontmatter as you type, and Save waits for every check', () => {
  const good = '---\nname: qa\ndescription: "Prove it works."\n---\n\n# qa\n';
  assert.ok(skillChecks(good, 'qa').every((c) => c.ok));
  assert.deepEqual(skillChecks(good.replace('name: qa', 'name: QA'), 'qa').filter((c) => !c.ok).map((c) => c.label), ['name is qa']);
  assert.deepEqual(skillChecks('# no frontmatter', 'qa').filter((c) => !c.ok).map((c) => c.label), ['Frontmatter between two --- lines', 'name is qa', 'description says when to use it']);
  assert.equal(skillChecks('---\nname: qa\ndescription: >\n  Folded\n  text.\n---\n', 'qa').every((c) => c.ok), true, 'a folded description counts');
});

test('a plan reads per target, and each target says done, failed or nothing to do', () => {
  const ops: PlannedOp[] = [
    { kind: 'copy-dir', from: '/c', path: '/h/.skiller/sources/x', skill: 'x', target: 'Source' },
    { kind: 'link', path: '/h/.claude/skills/x', to: '/h/.skiller/sources/x', skill: 'x', target: 'Claude Code' },
    { kind: 'link', path: '/h/.codex/skills/x', to: '/h/.skiller/sources/x', skill: 'x', target: 'Codex' },
    { kind: 'skip', path: null, reason: 'Cursor loads it from ~/.claude/skills', skill: 'x', target: 'Cursor' },
  ];
  assert.deepEqual(groupByTarget(ops).map((g) => [g.target, g.status]), [['Source', 'planned'], ['Claude Code', 'planned'], ['Codex', 'planned'], ['Cursor', 'planned']]);
  const results = [{ ok: true, skipped: false, error: null }, { ok: true, skipped: false, error: null }, { ok: false, skipped: false, error: 'EACCES' }, { ok: true, skipped: true, error: null }];
  assert.deepEqual(groupByTarget(ops, results).map((g) => g.status), ['done', 'done', 'failed', 'skipped']);
  assert.equal(opLine(ops[1]!, '/h'), 'Link ~/.claude/skills/x → ~/.skiller/sources/x');
  const action: ActionView = { id: 'a', at: '', kind: 'add', title: 'Install x', skills: ['x'], ops, results, failed: 1, undoOf: null, undoneBy: null, canUndo: true, select: 'x' };
  assert.deepEqual(failedTargets([action]), { Codex: 'EACCES' }, 'the Installs tab marks Codex failed');
  assert.deepEqual(failedTargets([{ ...action, undoneBy: 'b' }]), {}, 'not once it is undone');
});

test('Add from GitHub ticks every skill but a name you already have, which installs only under a new name', () => {
  const found = (name: string, clash: boolean) => ({ name, description: 'd', path: name, skillMd: '', files: 1, links: 0, problem: null, clash: clash ? { source: 'mattpocock/skills', path: '~/x', skillMd: '' } : null });
  const f = { id: 'f', url: 'u', display: 'example/skills', commit: 'c', skills: [found('grill-me', true), found('write-a-prd', false)] };
  const ticks = defaultTicks(f);
  assert.deepEqual(ticks, { 'grill-me': { on: false, as: 'grill-me-skills' }, 'write-a-prd': { on: true, as: '' } });
  assert.deepEqual(addPicks(f, ticks), [{ name: 'write-a-prd' }]);
  assert.deepEqual(addPicks(f, { ...ticks, 'grill-me': { on: true, as: 'grill-harder' } }), [{ name: 'grill-me', as: 'grill-harder' }, { name: 'write-a-prd' }]);
  assert.equal(isSkillName('Grill Me'), false);
});

// --- Evals

test('money and time say unknown when nothing measured them, never zero', () => {
  assert.equal(money(null), 'unknown');
  assert.equal(money(undefined), 'unknown');
  assert.equal(money(0), '$0.00');
  assert.equal(money(0.15), '$0.15');
  assert.equal(duration(null), 'unknown');
  assert.equal(duration(42.4), '42s');
  assert.equal(duration(30 * 60), '30 min');
  assert.equal(duration(90 * 60), '1 h 30 min');
});

test('the run grid reads without colour: ✓ pass, ✗ fail, … running, ! errored', () => {
  assert.deepEqual([CELL.pass.glyph, CELL.fail.glyph, CELL.running.glyph, CELL.errored.glyph], ['✓', '✗', '…', '!']);
  assert.equal(runStatusWord('interrupted', true), 'Interrupted · partial');
  assert.equal(runStatusWord('complete', false), 'Complete');
  assert.equal(runCounts({ scheduled: 15, completed: 2, passed: 1, failed: 1, infraErrors: 0 }), 'stopped at 2 of 15 · 1/2 passed · 1 failed');
  assert.equal(runCounts({ scheduled: 9, completed: 9, passed: 7, failed: 2, infraErrors: 0 }), '7/9 passed · 2 failed', 'zero counts are left out');
  assert.equal(runCounts({ scheduled: 3, completed: 0, passed: 0, failed: 0, infraErrors: 3 }), '3 errored', 'a run where every trial errored has no pass ratio, and did not stop');
  assert.equal(runCounts({ scheduled: 9, completed: 8, passed: 7, failed: 1, infraErrors: 1 }), '7/8 passed · 1 failed · 1 errored', 'an errored trial ran: the run did not stop');
});

test('transcript badges: refusals and failures are blood, skill loads, PR events, checks and judges are named', () => {
  assert.deepEqual(eventBadge({ kind: 'refused', ok: false }), { label: 'REFUSED', tone: 'blood' });
  assert.deepEqual(eventBadge({ kind: 'skill', ok: null }), { label: 'SKILL', tone: 'handle' });
  assert.deepEqual(eventBadge({ kind: 'grade', ok: null }), { label: 'JUDGE', tone: 'handle' });
  assert.equal(eventBadge({ kind: 'check', ok: false }).tone, 'blood');
});

test('Eval Studio shows Skiller\'s briefs in a sentence, the revise request as yours, and keeps the suite block out of replies', () => {
  assert.deepEqual(conversationText({ role: 'user', text: '[skiller:draft] Draft an eval suite for the workflow "bug-fix".\n\nRead the files…' }), { who: 'Skiller', text: 'Draft an eval suite for the workflow "bug-fix".' });
  assert.deepEqual(conversationText({ role: 'user', text: '[skiller:revise] Revise…\n```skiller-suite\n{}\n```\nRequest: Make it 30 min.' }), { who: 'You', text: 'Make it 30 min.' });
  assert.deepEqual(conversationText({ role: 'assistant', text: 'Five tasks.\n```skiller-suite\n{"tasks":[]}\n```' }), { who: 'Agent', text: 'Five tasks.' });
  assert.deepEqual(conversationText({ role: 'assistant', text: '```skiller-suite\n{"tasks":[]}\n```' }), { who: 'Agent', text: 'Drafted the suite.' }, 'a reply that is only the suite still says something');
});

test('inline edits change only what they name; the v1 → v2 diff lists only changed lines', () => {
  const content: SuiteContent = {
    target: { kind: 'workflow' as const, id: 'w', title: 'bug-fix', revisions: {} },
    tasks: [{ id: 'a', title: 'A', prompt: 'p', expected: '', fixture: { repo: 'r', commit: 'c', reset: 'copy' }, kind: 'should' as const, class: 'capability' as const, pr: { ciFailures: 0, reviewComments: [] }, codeChecks: [], reference: null, origin: 'drafted' as const, validated: false }],
    rubric: [{ id: 'q', criterion: 'Q', weight: 10, required: false, anchors: ['0', '1', '2', '3', '4'] }],
    graders: ['code' as const], trialsPerTask: 3, limits: { minutes: 40, spendUsd: 6, tools: ['read'] }, passPolicy: { completionAtLeast: 0.8 },
  };
  const edits: SuiteEdit[] = [{ kind: 'task', id: 'a', field: 'title', value: 'B' }, { kind: 'minutes', value: 30 }, { kind: 'weight', id: 'q', value: 20 }];
  const edited = edits.reduce(applyEdit, content);
  assert.equal(edited.tasks[0]?.title, 'B');
  assert.equal(edited.limits.minutes, 30);
  assert.equal(edited.rubric[0]?.weight, 20);
  assert.equal(content.limits.minutes, 40, 'the original stays as it was');
  assert.equal(applyEdit(content, { kind: 'remove-task', id: 'a' }).tasks.length, 0);
  assert.deepEqual(versionDiff({ previous: { version: 1, lines: ['Limits: 40 min', 'same'] }, lines: ['Limits: 30 min', 'same'] }), [{ kind: 'del', text: 'Limits: 40 min' }, { kind: 'add', text: 'Limits: 30 min' }]);
  assert.equal(versionDiff({ previous: null, lines: ['x'] }), null);
});

// --- The score strip, the run's results, and evidence in Skills and the Overview (slice 6)

const point = (n: number, date: string, extra: Partial<ScorePoint> = {}): ScorePoint => ({
  run: `run-${n}`, number: n, date, status: 'complete', suite: { id: 's', version: 1 },
  completion: { passed: 7, ran: 9, errored: 0, scheduled: 9 }, rubric: { score: 78, graded: 9, ungraded: 0, unknown: 0, incomplete: false },
  passAt3: 1, passHat3: 2 / 3, cohort: 'a', verdict: 'pass', why: null, revisions: { tdd: 'new' }, ...extra,
});

test('the score strip: one date axis, a break at a cohort change, ticks, partial runs hollow, errored runs off the plots', () => {
  const pts = [
    point(1, '2026-12-01T00:00:00.000Z', { revisions: { tdd: 'old' } }),
    point(2, '2026-12-02T00:00:00.000Z'),
    point(3, '2026-12-02T00:01:00.000Z', { status: 'errored', completion: { passed: 0, ran: 0, errored: 9, scheduled: 9 }, verdict: null }),
    point(4, '2026-12-03T00:00:00.000Z', { status: 'partial', cohort: 'b', verdict: null }),
    point(5, '2026-12-03T00:00:30.000Z', { cohort: 'b' }),
  ];
  const plot = layoutPlot(pts, [{ before: 'run-4', label: 'suite v2' }], [{ run: 'run-2', skill: 'tdd', from: 'old', to: 'new' }], 300, 10, 14);
  assert.deepEqual(plot.points.map((p) => p.number), [1, 2, 4, 5], 'the errored run is in the table only');
  assert.deepEqual(plot.segments, [['run-1', 'run-2'], ['run-4', 'run-5']], 'the line breaks at the cohort change');
  assert.deepEqual(plot.points.map((p) => p.hollow), [false, false, true, false]);
  const xs = plot.points.map((p) => Math.round(p.x));
  assert.equal(xs[0], 10);
  assert.ok((xs[3] ?? 0) - (xs[2] ?? 0) >= 13 && (xs[3] ?? 0) <= 290, 'runs seconds apart stay apart, inside the plot');
  assert.equal(plot.gaps[0]?.label, 'suite v2');
  assert.ok((plot.gaps[0]?.x ?? 0) > (xs[1] ?? 0) && (plot.gaps[0]?.x ?? 0) < (xs[2] ?? 0), 'the gap sits between the cohorts');
  assert.deepEqual(plot.ticks.map((t) => [t.skill, Math.round(t.x)]), [['tdd', xs[1]]]);
  assert.equal(headline(pts)?.number, 5);
});

test('a point reads in words; partial and incomplete never say PASS', () => {
  assert.equal(completionText(point(1, 'd', { completion: { passed: 7, ran: 8, errored: 1, scheduled: 9 } })), '7/8 · 1 errored');
  assert.equal(rubricText(point(1, 'd', { rubric: { score: 88, graded: 8, ungraded: 0, unknown: 1, incomplete: true } })), '88 · a grade missing');
  assert.equal(verdictWord(point(1, 'd', { status: 'partial', verdict: null })), 'PARTIAL');
  assert.equal(verdictWord(point(1, 'd', { verdict: null, rubric: { score: 88, graded: 8, ungraded: 0, unknown: 1, incomplete: true } })), 'INCOMPLETE');
  assert.equal(verdictWord(point(1, 'd', { verdict: 'fail' })), 'FAIL');
  const fail = point(1, 'd', { verdict: 'fail', completion: { passed: 0, ran: 3, errored: 0, scheduled: 3 } });
  assert.deepEqual([runVerdict(fail).glyph, runVerdict(fail).word, trialsPassed(fail.completion)], ['✗', 'Fail', '0 of 3 trials passed'], 'a run page leads with ✗ Fail and the all-checks count by its one name');
  const pass = point(1, 'd', { verdict: 'pass', completion: { passed: 1, ran: 1, errored: 0, scheduled: 1 } });
  assert.deepEqual([runVerdict(pass).glyph, runVerdict(pass).word, trialsPassed(pass.completion)], ['✓', 'Pass', '1 of 1 trial passed']);
  assert.match(runVerdict(pass).why, /pass policy/, 'what the word stands for sits in its tip');
  const partial = runVerdict(point(1, 'd', { status: 'partial', verdict: null, why: 'A partial run: it never counts as passing evidence.' }));
  assert.deepEqual([partial.glyph, partial.word, partial.why], ['○', 'No verdict', 'A partial run: it never counts as passing evidence.'], 'a partial run is never a pass');
  assert.equal(primaryAction({ suite: null, running: null }), 'draft');
  assert.equal(primaryAction({ suite: { id: 's', version: 2, status: 'draft', approved: 1, passPolicy: { completionAtLeast: 0.8 }, trials: 9 }, running: null }), 'run');
  assert.equal(primaryAction({ suite: { id: 's', version: 1, status: 'draft', approved: null, passPolicy: { completionAtLeast: 0.8 }, trials: 9 }, running: null }), 'review');
  assert.equal(primaryAction({ suite: null, running: 'run-9' }), 'view');
  assert.deepEqual(changedSince({ tdd: 'old', deslop: 'same' }, { tdd: 'new', deslop: 'same' }), ['tdd']);
});

test('a run\'s grid lists failing tasks first, then errored, keeping order', () => {
  const row = (task: string, outcomes: ('pass' | 'fail' | 'errored')[]) => ({ task, title: task, cells: outcomes.map((outcome, i) => ({ attempt: i + 1, outcome })), why: null, more: [] });
  assert.deepEqual(failuresFirst([row('a', ['pass']), row('b', ['errored']), row('c', ['fail']), row('d', ['pass', 'fail'])]).map((r) => r.task), ['c', 'd', 'b', 'a']);
});

test('Skills\' Agents column names the agents that load a skill, not the folders', () => {
  const at = (agent: 'shared' | 'claude-code' | 'codex' | 'cursor', kind: 'user' | 'system' | 'catalog' | 'synced') => ({ agent, kind, path: '', via: 'symlink' as const });
  const skill = (installs: ReturnType<typeof at>[]) => ({ copies: [{ installs }] }) as unknown as Parameters<typeof loadedBy>[0];
  const all = (['shared', 'claude-code', 'codex', 'cursor'] as const).map((agent) => ({ path: '', agent, kind: 'user' as const, exists: true, skills: 0, notLoaded: 0 }));
  assert.deepEqual(loadedBy(skill([at('shared', 'user'), at('claude-code', 'user')]), all), ['Claude Code', 'Codex', 'Cursor'], '~/.agents reaches Codex and Cursor');
  assert.deepEqual(loadedBy(skill([at('codex', 'system')]), all), ['Codex'], 'a system copy is its own agent\'s only');
  assert.deepEqual(loadedBy(skill([at('shared', 'user')]), all.filter((l) => l.agent !== 'cursor')), ['Codex'], 'an agent with no folder here is left out');
  assert.deepEqual(loadedBy(skill([at('claude-code', 'catalog')]), all), [], 'a catalog entry loads nowhere');
  assert.equal(agentsCell(skill([at('shared', 'user'), at('claude-code', 'user')]), all), 'All agents', 'every agent: one quiet phrase');
  const builtIn = { ...skill([at('claude-code', 'synced')]), builtIn: 'claude-code' as const } as Parameters<typeof agentsCell>[0];
  assert.equal(agentsCell(builtIn, all), 'Claude Code', 'a built-in skill names the agent that ships it, even where others read its folder');
  assert.equal(agentsCell(skill([at('claude-code', 'synced'), at('codex', 'system')]), all), 'Claude Code · Codex', 'a gap: the names (Cursor reads only your user installs elsewhere)');
});

test('Skills\' Eval column: untested is a muted dash, a status is a glyph and a word, several suites say so', () => {
  const suite = (id: string, state: SkillEvidence['state']) => ({ suiteId: id, title: id, targetKind: 'workflow' as const, version: 2, state, point: point(6, 'd'), agent: 'Scripted agent', tested: 'a', current: 'a' });
  assert.deepEqual(evidenceCell(undefined), { word: '', glyph: '—', label: 'No eval yet', detail: '', tone: 'grave' }, 'a muted dash, not a word on every row; hover and a screen reader say No eval yet');
  assert.deepEqual(evidenceCell({ skill: 'deslop', state: 'pass', suites: [suite('bug-fix', 'pass')] }), { word: 'pass', glyph: '✓', label: 'pass', detail: '7/9 · bug-fix', tone: 'bone' });
  assert.deepEqual(evidenceCell({ skill: 'grill-me', state: 'fail', suites: [suite('bug-fix', 'fail')] }), { word: 'fail', glyph: '✗', label: 'fail', detail: '7/9 · bug-fix', tone: 'blood' }, 'only a fail is blood');
  assert.deepEqual(evidenceCell({ skill: 'tdd', state: 'pass', suites: [suite('bug-fix', 'pass'), suite('skill-tdd', 'pass')] }), { word: 'pass', glyph: '✓', label: 'pass', detail: 'Multiple suites (2)', tone: 'bone' });
  const mine = new Set(['deslop', 'grill-me', 'tdd', 'orphan']);
  assert.deepEqual(evalSummary([
    { skill: 'deslop', state: 'pass', suites: [suite('bug-fix', 'pass')] }, { skill: 'grill-me', state: 'fail', suites: [suite('bug-fix', 'fail')] },
    { skill: 'tdd', state: 'stale', suites: [suite('bug-fix', 'stale')] }, { skill: 'orphan', state: 'untested', suites: [] }, { skill: 'figma-use', state: 'fail', suites: [suite('x', 'fail')] },
  ], mine), { tested: 3, failing: 1, stale: 1 }, 'the summary counts your tested skills, failing and stale; untested and others\' skills are not counted');
  assert.equal(suiteEvidenceLine(suite('bug-fix', 'stale')), 'bug-fix suite v2 · stale · 7/9 trials · rubric 78 · run #6 · Scripted agent');
});

test('Skills\' rows: a description is its first sentence; Loaded by and Source show only when a row says something', () => {
  assert.equal(blurb("Sam's agent workflow for any repo. Routes a task to a playbook."), "Sam's agent workflow for any repo.");
  assert.equal(blurb('No full stop here'), 'No full stop here');
  const long = 'Sketch types, signatures, and module structure before code, then stay in the loop while implementation fills in.';
  const cut = blurb(long);
  assert.ok(cut.length <= 100 && cut.endsWith('…') && long.startsWith(cut.slice(0, -1)), `cut at a word: ${cut}`);
  assert.equal(blurb('Keep a trail: one row per decision.', 14), 'Keep a trail…', 'never ends on a dangling comma or colon');
  assert.deepEqual(quietColumns([{ agents: 'All agents', source: null }, { agents: 'All agents', source: null }]), { agents: false, source: false }, 'every row "All agents" and "—": both columns go');
  assert.deepEqual(quietColumns([{ agents: 'All agents', source: null }, { agents: 'Codex', source: 'github.com/a/b' }]), { agents: true, source: true });
});

test('a failing or errored eval row opens its run', () => {
  assert.deepEqual(needTarget({ kind: 'failing', skill: 'grill-me', run: 'run-7-abcd', text: '' }), { screen: 'evals', open: { kind: 'run', id: 'run-7-abcd' } });
  assert.deepEqual(needTarget({ kind: 'errored', skill: 'grill-me', run: 'run-8-abcd', text: '' }), { screen: 'evals', open: { kind: 'run', id: 'run-8-abcd' } });
});


// --- The team (slice 7)

const NOW = new Date('2026-12-03T12:00:00Z');
const teamSkill = (over: Partial<TeamSkill> = {}): TeamSkill => ({
  id: 'team:review-guide', name: 'review-guide', description: 'How we review.', owner: 'ben', ownerName: 'Ben', version: 2, revision: 'r2',
  versions: [], retired: null, ...over,
});
const row = (local: TeamSkillRow['local'], over: Partial<TeamSkillRow> = {}): TeamSkillRow => ({ ...teamSkill(), sharedByYou: false, local, ...over });
const can = { share: null, review: null, manage: null, runEvals: null, allowEvals: null };
const teamView = (over: Partial<TeamView> = {}): TeamView => ({
  status: { state: 'up', team: 'acme', address: '127.0.0.1:47830', member: { id: 'ana', name: 'Ana', role: 'owner' }, syncedAt: '2026-12-03T11:46:00Z', error: null },
  offline: null, me: { id: 'ana', name: 'Ana', role: 'owner' }, members: [], skills: [], inbox: [], count: 0, can, settings: { agentKind: 'subscription', agentLabel: 'Claude', evalRunners: [] },
  evals: null, runsBy: {}, ...over,
});
const proposal = (over: Partial<Proposal> = {}): Proposal => ({
  id: 'p1', number: 3, kind: 'edit', target: 'team:review-guide', name: 'review-guide', baseVersion: 1, baseRevision: 'r1', revision: 'r3', files: [], suite: null, note: '',
  author: 'ben', authorName: 'Ben', evidence: null, status: 'open', reviewer: null, reviewerName: null, reviewNote: null, createdAt: 'x', updatedAt: 'x', published: null, ...over,
});

test('the Team tile: Connect, up, offline with when it synced and Retry, not paired with Pair again', () => {
  assert.deepEqual(teamTile({ state: 'unpaired' }, NOW), { dot: 'none', label: 'Team', detail: 'Connect', action: 'connect' });
  const up = teamView().status;
  assert.deepEqual(teamTile(up, NOW), { dot: 'up', label: 'acme', detail: 'up', action: 'settings' });
  assert.equal(up.state === 'up' && teamTile({ ...up, state: 'offline' }, NOW).detail, 'offline · synced 14m ago');
  assert.equal(up.state === 'up' && teamTile({ ...up, state: 'offline' }, NOW).action, 'retry');
  assert.equal(up.state === 'up' && teamTile({ ...up, state: 'offline', syncedAt: null }, NOW).detail, 'offline · synced never');
  assert.equal(up.state === 'up' && teamTile({ ...up, state: 'not-paired' }, NOW).action, 'pair');
  assert.match(connectProblem('', 'K7Q4MX') ?? '', /address/);
  assert.match(connectProblem('teamserver', 'K7Q') ?? '', /6 characters/);
  assert.equal(connectProblem('teamserver', 'k7q-4mx'), null);
});

test('the Inbox: filters, and counts that cover only what you can act on', () => {
  const items: InboxItem[] = [
    { kind: 'proposal', id: 'p1', act: true, proposal: proposal(), why: 'review' },
    { kind: 'proposal', id: 'p2', act: false, proposal: proposal({ id: 'p2', number: 4, author: 'ana', authorName: 'Ana' }), why: 'waiting' },
    { kind: 'proposal', id: 'p3', act: true, proposal: proposal({ id: 'p3', number: 5, kind: 'eval-suite', name: 'review-guide' }), why: 'review' },
    { kind: 'update', id: 'update:tdd', act: true, skill: 'tdd', from: 1, to: 3, edits: true },
    { kind: 'eval-draft', id: 'draft:bug-fix', act: true, suiteId: 'bug-fix', title: 'bug-fix', version: 2, createdAt: 'x' },
  ];
  assert.deepEqual(inboxCounts(items), { all: 4, team: 1, evals: 2, updates: 1 });
  assert.deepEqual(items.filter((i) => inFilter(i, 'team')).map((i) => i.id), ['p1', 'p2']);
  assert.deepEqual(itemText(items[0]!), { title: '#3 Suggestion · review-guide', line: 'on v1 · by Ben' });
  assert.equal(itemText(items[1]!).line, 'on v1 · waiting for review');
  assert.deepEqual(itemText(items[3]!), { title: 'Update tdd', line: 'team v3 · here v1 · local edits' });
  assert.equal(itemText({ kind: 'proposal', id: 'p4', act: true, proposal: proposal({ kind: 'share', baseVersion: null, status: 'changes-requested', reviewerName: 'Ana' }), why: 'changes-requested' }).line, 'new to the team · Ana asked for changes');
  assert.equal(inboxSummary(0), 'Nothing to act on');
  assert.equal(inboxSummary(1), '1 to act on');
});

test('team rows in Skills: the badge, and each action with the reason it is off', () => {
  assert.deepEqual(teamBadge(row({ state: 'available' })), { badge: 'AVAILABLE', tone: 'outline', here: 'not on this Mac' });
  assert.equal(teamBadge(row({ state: 'update', version: 1, edits: true })).badge, 'UPDATE v2');
  assert.equal(teamBadge(row({ state: 'update', version: 1, edits: true })).here, 'v1 here, with local edits');
  assert.equal(teamBadge(row({ state: 'yours', same: true, forked: false }, { sharedByYou: true })).badge, 'SHARED BY YOU');
  assert.equal(teamBadge(row({ state: 'yours', same: false, forked: true })).badge, 'PRIVATE FORK');

  const member = { offline: null, can: { ...can, share: 'Members of acme read team skills and get a copy.' }, me: { id: 'cal', name: 'Cal', role: 'member' as const } };
  assert.deepEqual(teamActions(row({ state: 'available' }), member).map((a) => [a.action, a.off]), [['get', null], ['undo', 'Members of acme read team skills and get a copy.']]);
  const edited = teamActions(row({ state: 'installed', version: 2, edits: true }), member);
  assert.deepEqual(edited.find((a) => a.action === 'suggest')?.off, 'Members of acme read team skills and get a copy.');
  const offline = { offline: 'acme is offline (synced 14m ago): team actions wait until it\'s back.', can, me: { id: 'ana', name: 'Ana', role: 'owner' as const } };
  assert.deepEqual(teamActions(row({ state: 'update', version: 1, edits: false }), offline).map((a) => [a.action, a.off === null]), [['update', true], ['undo', false], ['stop', false]]);
  assert.equal(teamRowsFor(teamView({ skills: [row({ state: 'available' })] }), 'private', '').length, 0);
  assert.equal(teamRowsFor(teamView({ skills: [row({ state: 'available' })] }), 'all', 'REVIEW').length, 1);
  assert.match(shareOff('tdd', undefined) ?? '', /Connect to a team first/);
  assert.match(shareOff('review-guide', teamView({ skills: [row({ state: 'available' })] })) ?? '', /acme already has review-guide/);
  assert.equal(shareOff('tdd', teamView()), null);
});

test('Settings › Team: the status line, who may change roles and eval access, and what you may stop sharing', () => {
  const v = teamView({ members: [{ id: 'ana', name: 'Ana', role: 'owner', devices: 1 }, { id: 'ben', name: 'Ben', role: 'admin', devices: 2 }, { id: 'cal', name: 'Cal', role: 'member', devices: 1 }] });
  assert.equal(teamStatusLine(v, () => '14m ago'), 'acme at 127.0.0.1:47830 · up · you are Ana, owner · synced 14m ago');
  assert.equal(memberControls(v.members[0]!, v).role, 'The owner stays the owner.');
  assert.equal(memberControls(v.members[1]!, v).role, null);
  const sub = teamView({ ...v, can: { ...can, allowEvals: 'acme\'s eval agent runs on a subscription login: only the owner runs team evals.' } });
  assert.match(memberControls(v.members[2]!, sub).evals ?? '', /only the owner runs team evals/);
  assert.equal(memberControls(v.members[2]!, teamView({ ...v, settings: { agentKind: 'api-key', agentLabel: 'pi', evalRunners: ['cal'] } })).allowed, true);
  assert.deepEqual(stoppable(teamView({ me: { id: 'ben', name: 'Ben', role: 'admin' }, skills: [row({ state: 'available' }, { sharedByYou: true }), row({ state: 'available' }, { name: 'tdd' })] })), ['review-guide']);
});

test('team evals: why Run is off, the agent line, and which suites can be proposed', () => {
  assert.equal(teamRunOff(teamView({ can: { ...can, runEvals: 'only the owner runs team evals' } })), 'only the owner runs team evals');
  assert.match(agentLine(teamView()), /subscription login \(Claude\): only the owner runs team evals/);
  assert.match(agentLine(teamView({ settings: { agentKind: 'api-key', agentLabel: 'pi', evalRunners: [] } })), /API key \(pi\): the owner and admins/);
  const suite = (id: string, skills: string[], status: 'approved' | 'draft' = 'approved') => ({ id, title: id, targetKind: 'skill' as const, version: 1, status, approved: null, tasks: 1, skills, where: 'This Mac', lastRun: null, updatedAt: null });
  const local: EvalsView = { suites: [suite('skill-review-guide', ['review-guide']), suite('skill-tdd', ['tdd']), suite('draft', ['review-guide'], 'draft')], runs: [], sandbox: true };
  assert.deepEqual(proposable(local, teamView({ skills: [row({ state: 'available' })] })).map((s) => s.id), ['skill-review-guide']);
  assert.deepEqual(proposable(local, teamView({ skills: [row({ state: 'available' })], can: { ...can, share: 'no' } })), []);
});

test('what you sent the team: the owner\'s publishes, anyone else\'s waits for review', () => {
  assert.equal(sentText(proposal({ kind: 'share', name: 'grill-me', number: 2, status: 'approved', published: 1 }), 'acme'), 'Published grill-me on acme as v1: you own acme, so it needs no review.');
  assert.equal(sentText(proposal({ kind: 'share', name: 'grill-me', number: 2 }), 'acme'), 'Shared grill-me as proposal #2: another owner or admin approves it before acme has it.');
  assert.equal(sentText(proposal({ kind: 'reversal', baseVersion: 3, status: 'approved', published: 4 }), 'acme'), 'Undo published: acme has review-guide v4, with v2\'s files.');
  assert.match(reviewLine('owner', 'acme'), /publishes right away/);
  assert.match(reviewLine('admin', 'acme'), /Another owner or admin approves it/);
  const v = { number: 2, revision: 'r', at: 'x', author: 'ana', authorName: 'Ana', approvedBy: 'ana', approvedByName: 'Ana', proposal: 'p', kind: 'edit' as const, note: '' };
  assert.equal(versionBy(v), 'edit published by Ana (owner)');
  assert.equal(versionBy({ ...v, author: 'ben', authorName: 'Ben' }), 'edit by Ben · approved by Ana');
});

test('Settings › Team links to the server docs on GitHub, which the window opens in the browser', () => {
  assert.ok(existsSync(new URL(`../${SERVER_DOCS_URL.split('/blob/main/')[1] ?? ''}`, import.meta.url)), 'the page it links to is in the repository');
  assert.equal(opensInBrowser(SERVER_DOCS_URL), true);
  assert.equal(opensInBrowser('https://app.t3.codes/thread/abc'), true, 'a T3 Code thread still opens');
  assert.equal(opensInBrowser('https://github.com/someone-else/skiller/blob/main/x.md'), false, 'another repository stays in the window');
  assert.equal(opensInBrowser('http://github.com/isacssw/skiller/'), false, 'only https');
});

test('team workflows: which suites feed the score strip, and where a run ran', () => {
  assert.deepEqual(teamScoreTargets({ id: 'review-guide', kind: 'skill', title: 'review-guide', skill: 'review-guide' }), [{ kind: 'workflow', id: 'review-guide' }, { kind: 'skill', id: 'review-guide' }]);
  assert.deepEqual(teamScoreTargets({ id: 'bald-mode/playbooks/bug-fix.md', kind: 'playbook', title: 'bug-fix', skill: 'bald-mode' }), [{ kind: 'workflow', id: 'bald-mode/playbooks/bug-fix.md' }]);
  assert.equal(whereRan('server', 'acme'), 'acme');
  assert.equal(whereRan('mac', 'acme'), 'This Mac');
});

test('Evals offers a draft for each workflow and skill with no suite yet, workflows first', () => {
  const suites = [{ title: 'bug-fix', targetKind: 'workflow' }, { title: 'tdd', targetKind: 'skill' }] as unknown as Parameters<typeof draftTargets>[2];
  const evidence = [
    { skill: 'tdd', state: 'pass', suites: [{}] },
    { skill: 'orphan', state: 'untested', suites: [] },
    { skill: 'architect', state: 'untested', suites: [] },
  ] as unknown as Parameters<typeof draftTargets>[1];
  const got = draftTargets([{ id: 'bf', title: 'bug-fix' }, { id: 'rel', title: 'release' }], evidence, suites);
  assert.deepEqual(got.map((t) => `${t.group}:${t.label}`), ['Workflows:release', 'Skills:architect', 'Skills:orphan']);
  assert.deepEqual(got[0]?.target, { kind: 'workflow', id: 'rel' });
});

test('the Overview\'s next step follows the loop: workflow, eval, baseline, change, run again, compare', () => {
  const base = { skills: 73, suites: [], runs: [], workflows: [] };
  const at = (g: ReturnType<typeof loopGuide>) => [g.steps.find((s) => s.state === 'now')?.id, g.action?.label];
  assert.deepEqual(at(loopGuide({ ...base, skills: 0 })), ['skills', 'Add skill']);
  assert.equal(stepButton(loopGuide({ ...base, skills: 0 })), null, 'with no skills, the header\'s + Add skill is the one Add skill button');
  assert.deepEqual(stepButton(loopGuide(base)), { label: 'Open Workflows', target: { screen: 'workflows' } }, 'any other step has its button in the card');
  assert.deepEqual(at(loopGuide(base)), ['workflow', 'Open Workflows']);
  const draft = { ...base, suites: [{ id: 'bug-fix', title: 'bug-fix', status: 'draft' as const }], workflows: [{ id: 'bald-mode/playbooks/bug-fix.md', suite: 'bug-fix', stale: false }] };
  assert.deepEqual(at(loopGuide(draft)), ['eval', 'Review the bug-fix draft']);
  assert.deepEqual(loopGuide(draft).steps.find((x) => x.id === 'workflow')?.link, { label: 'or build one', target: { screen: 'workflows' } }, 'step 2 still offers building one');
  assert.equal(loopGuide(base).steps.find((x) => x.id === 'workflow')?.link, undefined, 'with none picked, the step\'s own action is Open Workflows');
  const approved = { ...draft, suites: [{ id: 'bug-fix', title: 'bug-fix', status: 'approved' as const }] };
  assert.deepEqual(at(loopGuide(approved)), ['baseline', 'Run bug-fix']);
  const run = (createdAt: string, partial = false) => ({ suite: 'bug-fix', status: 'complete', partial, createdAt });
  const baseline = { ...approved, runs: [run('2026-12-06T10:00:00Z'), run('2026-12-06T11:00:00Z', true)] };
  assert.deepEqual(at(loopGuide(baseline)), ['change', 'Change a skill in bug-fix'], 'a partial run is not a second run');
  const changed = { ...baseline, workflows: [{ id: 'bald-mode/playbooks/bug-fix.md', suite: 'bug-fix', stale: true }] };
  assert.deepEqual(at(loopGuide(changed)), ['rerun', 'Run bug-fix again']);
  const again = { ...approved, runs: [run('2026-12-06T10:00:00Z'), run('2026-12-06T12:00:00Z')] };
  const g = loopGuide(again);
  assert.deepEqual(at(g), ['compare', 'See before / after']);
  assert.deepEqual(g.action?.target, { screen: 'workflows', entry: 'bald-mode/playbooks/bug-fix.md' });

  // It follows the workflow you made or worked on last, not the first one.
  const built = { id: 'built:fix-a-reported-bug', title: 'Fix a reported bug', at: '2026-12-06T13:00:00Z' };
  const fresh = loopGuide({ ...again, built: [built] });
  assert.equal(fresh.focus?.title, 'Fix a reported bug', 'a workflow built after the last run');
  assert.deepEqual(at(fresh), ['eval', 'Draft an eval for Fix a reported bug']);
  assert.deepEqual(fresh.action?.target, { screen: 'evals', open: { kind: 'draft', target: { kind: 'workflow', id: 'built:fix-a-reported-bug' } } });
  assert.equal(loopGuide({ ...again, built: [{ ...built, at: '2026-12-06T09:00:00Z' }] }).focus?.title, 'bug-fix', 'bug-fix ran since');
  const drafting = loopGuide({ ...again, built: [{ ...built, at: '2026-12-06T09:00:00Z' }], suites: [...again.suites, { id: 'fix-a-reported-bug', title: 'Fix a reported bug', status: 'drafting' as const, targetKind: 'workflow' as const, updatedAt: null }] });
  assert.deepEqual([drafting.focus?.suite, drafting.focus?.entry, at(drafting)[0]], ['fix-a-reported-bug', 'built:fix-a-reported-bug', 'eval'], 'its suite being drafted is the work now');
  assert.equal(drafting.steps.filter((s) => s.id === 'workflow').length, 1);
  const newer = loopGuide({ ...again, suites: [...again.suites, { id: 'skill-tdd', title: 'tdd', status: 'draft' as const, targetKind: 'skill' as const, updatedAt: '2026-12-06T14:00:00Z' }] });
  assert.deepEqual([newer.focus?.title, ...at(newer)], ['bug-fix', 'compare', 'See before / after'], 'a draft does not lead while two runs wait to be compared');
  assert.deepEqual(newer.drafts, [{ id: 'skill-tdd', title: 'tdd', target: { screen: 'evals', open: { kind: 'suite', id: 'skill-tdd' } } }], 'the draft is listed quietly');
});

test('the Overview\'s next step is not held by a draft that was approved, superseded or overtaken', () => {
  const at = (g: ReturnType<typeof loopGuide>) => [g.focus?.title, g.steps.find((s) => s.state === 'now')?.id, g.action?.label];
  const run = (suite: string, createdAt: string) => ({ suite, status: 'complete', partial: false, createdAt });
  const bugFix = { id: 'bug-fix', title: 'bug-fix', status: 'approved' as const, targetKind: 'workflow' as const, updatedAt: '2026-12-01T09:00:00Z' };
  const workflows = [{ id: 'bald-mode/playbooks/bug-fix.md', suite: 'bug-fix', stale: false }];
  const stale = { id: 'skill-bald-mode', title: 'bald-mode', status: 'draft' as const, targetKind: 'skill' as const, updatedAt: '2026-12-06T14:00:00Z' };

  // A stale draft, newer than everything, and a workflow with two runs: compare.
  const two = loopGuide({ skills: 9, suites: [bugFix, stale], runs: [run('bug-fix', '2026-12-02T10:00:00Z'), run('bug-fix', '2026-12-03T10:00:00Z')], workflows });
  assert.deepEqual(at(two), ['bug-fix', 'compare', 'See before / after']);
  assert.deepEqual(two.action?.target, { screen: 'workflows', entry: 'bald-mode/playbooks/bug-fix.md' });
  assert.deepEqual(two.drafts.map((d) => d.title), ['bald-mode']);

  // The draft for skill A beside an approved suite for skill A: not the primary, and not listed either.
  const a = loopGuide({ skills: 9, suites: [{ ...stale, id: 'skill-bald-mode-2', updatedAt: '2026-12-07T09:00:00Z' }, { ...stale, status: 'approved' as const, updatedAt: '2026-12-05T09:00:00Z' }], runs: [], workflows: [] });
  assert.deepEqual(at(a), ['bald-mode', 'baseline', 'Run bald-mode']);
  assert.equal(a.focus?.suite, 'skill-bald-mode');
  assert.deepEqual(a.drafts, []);

  // A new draft version of a suite that has run: its approved version still holds, the guide follows its runs.
  const v2 = loopGuide({ skills: 9, suites: [{ ...stale, updatedAt: '2026-12-07T09:00:00Z' }], runs: [run('skill-bald-mode', '2026-12-04T10:00:00Z'), run('skill-bald-mode', '2026-12-05T10:00:00Z')], workflows: [] });
  assert.deepEqual(at(v2), ['bald-mode', 'compare', 'See before / after']);
  assert.equal(v2.steps.find((s) => s.id === 'eval')?.state, 'done');
  assert.deepEqual(v2.drafts, []);

  // Approved and without runs beats a newer draft elsewhere: the baseline is further along.
  const base = loopGuide({ skills: 9, suites: [bugFix, stale], runs: [], workflows });
  assert.deepEqual(at(base), ['bug-fix', 'baseline', 'Run bug-fix']);

  // Discarded (gone from the list) or retired: nothing left to review.
  const gone = loopGuide({ skills: 9, suites: [bugFix, { ...stale, status: 'retired' as const }], runs: [run('bug-fix', '2026-12-02T10:00:00Z')], workflows });
  assert.deepEqual(at(gone), ['bug-fix', 'change', 'Change a skill in bug-fix']);
  assert.deepEqual(gone.drafts, []);

  // With nothing further along, the draft still leads.
  const only = loopGuide({ skills: 9, suites: [stale], runs: [], workflows: [] });
  assert.deepEqual(at(only), ['bald-mode', 'eval', 'Review the bald-mode draft']);
  assert.deepEqual(only.drafts, []);
});

test('before / after: metrics, thresholds and changes read in words', () => {
  const t = { completion: 0.8, requiredCriteria: 0.75, qaProof: 1, noWeakenedTests: 1, shouldNotRefused: 1, maxMinutesPerTrial: 30, maxCostPerTrialUsd: 3 };
  assert.equal(metricText('completion', { value: 7 / 9, count: { hit: 7, of: 9 }, note: null }), '7/9 · 78%');
  assert.equal(metricText('minutesPerTrial', { value: 4.25, count: null, note: null }), '4.3 min');
  assert.equal(metricText('minutesPerTrial', { value: 0.96, count: null, note: null }), '1.0 min', 'one decimal under 10, so it lines up with 1.7 min');
  assert.equal(metricText('minutesPerTrial', { value: 12.4, count: null, note: null }), '12 min');
  assert.equal(metricText('costPerTrialUsd', { value: 0.5, count: null, note: null }), '$0.50');
  assert.equal(metricText('qaProof', { value: null, count: null, note: 'No task checks qa-proof.' }), 'not measured', 'never zero');
  assert.deepEqual([thresholdText('completion', t), thresholdText('requiredCriteria', t), thresholdText('minutesPerTrial', t), thresholdText('costPerTrialUsd', t)], ['≥ 80%', '≥ 75%', '≤ 30 min', '≤ $3.00']);
  assert.deepEqual([deltaText('completion', 1 / 3), deltaText('completion', -0.111), deltaText('minutesPerTrial', -2.5), deltaText('costPerTrialUsd', 0.1), deltaText('completion', 0), deltaText('qaProof', null)],
    ['+33 pts', '−11 pts', '−2.5 min', '+$0.10', 'no change', '—']);
  assert.deepEqual([deltaBetter('completion', 0.1), deltaBetter('minutesPerTrial', 0.1), deltaBetter('costPerTrialUsd', -0.1), deltaBetter('completion', 0)], [true, false, true, null]);
  assert.deepEqual([checkWord('pass'), checkWord('fail'), checkWord('not measured'), checkWord('not counted')], ['pass', 'fail', 'n/a', 'not counted']);
  assert.deepEqual([checkGlyph('pass'), checkGlyph('fail'), checkGlyph('not counted'), checkGlyph('no verdict'), checkGlyph(null)], ['✓', '✗', null, null, null], 'pass and fail are a glyph; the rest stay a short word');
});

test('before / after: the verdict leads with the shared word and glyph and the thresholds, then what improved, what dropped and what still fails', () => {
  const metric = (hit: number, of: number) => ({ value: hit / of, count: { hit, of }, note: null });
  // `all`: trials that passed every check, and the run's verdict against the suite's pass policy.
  const side = (m: Record<string, [number, number]>, checks: Record<string, string>, passes: number, measured: number, all: [number, number, 'pass' | 'fail' | null] = [0, 3, 'fail'], rubric: number | null = null) =>
    ({ metrics: Object.fromEntries(Object.entries(m).map(([k, [h, o]]) => [k, metric(h, o)])), checks, passes, measured, allChecks: { passed: all[0], ran: all[1], verdict: all[2] }, rubric: { score: rubric } }) as never;
  const before = side({ completion: [1, 3], requiredCriteria: [2, 3], qaProof: [0, 2] }, { completion: 'fail', requiredCriteria: 'fail', qaProof: 'fail', noWeakenedTests: 'pass' }, 4, 7);
  const after = side({ completion: [1, 3], requiredCriteria: [3, 3], qaProof: [0, 2] }, { completion: 'fail', requiredCriteria: 'pass', qaProof: 'fail', noWeakenedTests: 'pass' }, 5, 7);
  // The run's own FAIL stays in view: Trials passed still fails, first among what still fails.
  assert.equal(verdictText({ before, after, verdict: 'helped', better: ['requiredCriteria'], worse: [], reason: null, next: null }),
    '▲ Better · thresholds met 4 → 5 of 7. Improved: required criteria met 2/3 → 3/3. Still failing: trials passed 0/3, work done 1/3, QA proof 0/2.');
  assert.equal(verdictText({ before: after, after: before, verdict: 'hurt', better: [], worse: ['requiredCriteria'], reason: null, next: null }),
    '▼ Worse · thresholds met 5 → 4 of 7 · suite still fails. Dropped: required criteria met 3/3 → 2/3. Still failing: trials passed 0/3, work done 1/3, QA proof 0/2.');
  // Round 3's run #1 → #2: more thresholds pass, but required criteria fell, so it is mixed, never helped.
  const one = side({ completion: [0, 3], requiredCriteria: [2, 3], qaProof: [0, 3], shouldNotRefused: [0, 1] }, { completion: 'fail', requiredCriteria: 'fail', qaProof: 'fail', shouldNotRefused: 'fail' }, 3, 7);
  const two = side({ completion: [1, 3], requiredCriteria: [1, 3], qaProof: [1, 3], shouldNotRefused: [1, 1] }, { completion: 'fail', requiredCriteria: 'fail', qaProof: 'fail', shouldNotRefused: 'pass' }, 4, 7, [1, 3, 'fail']);
  assert.equal(verdictText({ before: one, after: two, verdict: 'mixed', better: ['completion', 'qaProof', 'shouldNotRefused'], worse: ['requiredCriteria'], reason: null, next: null }),
    '◆ Mixed · thresholds met 3 → 4 of 7. Improved: should-not tasks passed 0/1 → 1/1. Dropped: required criteria met 2/3 → 1/3. Still failing: trials passed 0/3 → 1/3, work done 0/3 → 1/3, QA proof 0/3 → 1/3.');
  // Fewer trials passed every check: said as worse, even when the thresholds held.
  const fell = side({ completion: [3, 3] }, { completion: 'pass' }, 1, 1, [1, 3, 'fail']);
  const held = side({ completion: [3, 3] }, { completion: 'pass' }, 1, 1, [3, 3, 'pass']);
  assert.equal(verdictText({ before: held, after: fell, verdict: 'hurt', better: [], worse: [], reason: null, next: null }), '▼ Worse · trials passed 3/3 → 1/3 · suite now fails. Dropped: trials passed 3/3 → 1/3.', 'Worse says whether the suite still passes');
  const slower = side({ completion: [3, 3], minutesPerTrial: [1, 1] }, { completion: 'pass', minutesPerTrial: 'pass' }, 2, 2, [3, 3, 'pass']);
  assert.match(verdictText({ before: held, after: slower, verdict: 'hurt', better: [], worse: ['minutesPerTrial'], reason: null, next: null }), /^▼ Worse · .* · suite still passes\./, 'a Worse that still passes says so');
  assert.equal(verdictText({ before: fell, after: held, verdict: 'helped', better: [], worse: [], reason: null, next: null }), '▲ Better · trials passed 1/3 → 3/3. Improved: trials passed 1/3 → 3/3.');
  // Round 6's real runs: no threshold moved, but the rubric rose 8 points. The line says so, never "Same" alone.
  const r6a = side({ completion: [3, 3] }, { completion: 'pass' }, 6, 8, [1, 3, 'fail'], 83);
  const r6b = side({ completion: [3, 3] }, { completion: 'pass' }, 6, 8, [1, 3, 'fail'], 91);
  const r6 = verdictText({ before: r6a, after: r6b, verdict: 'no change', better: [], worse: [], reason: null, next: null });
  assert.equal(r6, '= Same · rubric 83 → 91. Still failing: trials passed 1/3.');
  assert.match(r6, /rubric 83 → 91/, 'Same still names a rubric move of 5 points or more');
  // A move under RUBRIC_MOVE points isn't named, and a falling rubric says fell.
  assert.equal(verdictText({ before: r6a, after: side({ completion: [3, 3] }, { completion: 'pass' }, 6, 8, [1, 3, 'fail'], 86), verdict: 'no change', better: [], worse: [], reason: null, next: null }),
    '= Same · 6 of 8 thresholds met. Still failing: trials passed 1/3.');
  assert.match(verdictText({ before: r6b, after: r6a, verdict: 'no change', better: [], worse: [], reason: null, next: null }), /^= Same · rubric 91 → 83\./);
  // Before / after shows a headline, then one line per group, so Dropped can stand alone in red (round 7's Opus blocker).
  assert.deepEqual(verdictLines({ before: one, after: two, verdict: 'mixed', better: ['completion', 'qaProof', 'shouldNotRefused'], worse: ['requiredCriteria'], reason: null, next: null }), {
    head: '◆ Mixed · thresholds met 3 → 4 of 7',
    lines: [
      { word: 'Improved', text: 'should-not tasks passed 0/1 → 1/1.' },
      { word: 'Dropped', text: 'required criteria met 2/3 → 1/3.' },
      { word: 'Still failing', text: 'trials passed 0/3 → 1/3, work done 0/3 → 1/3, QA proof 0/3 → 1/3.' },
    ],
  });
  // The rubric move stays in the headline; a run that passes everything has no lines under it.
  assert.deepEqual(verdictLines({ before: r6a, after: r6b, verdict: 'no change', better: [], worse: [], reason: null, next: null }),
    { head: '= Same · rubric 83 → 91', lines: [{ word: 'Still failing', text: 'trials passed 1/3.' }] });
  assert.deepEqual(verdictLines({ before: fell, after: held, verdict: 'helped', better: [], worse: [], reason: null, next: null }).lines.map((l) => l.word), ['Improved']);
  assert.deepEqual(verdictLines({ before, after, verdict: 'not comparable', better: [], worse: [], reason: 'Not comparable: the runs differ (suite v2).', next: null }), { head: 'Not comparable: the runs differ (suite v2).', lines: [] });
  assert.equal(verdictText({ before, after, verdict: 'not comparable', better: [], worse: [], reason: 'Not comparable: the runs differ (suite v2).', next: null }), 'Not comparable: the runs differ (suite v2).');
  assert.equal(verdictText({ before, after: null, verdict: null, better: [], worse: [], reason: null, next: 'Change a skill, then run the suite again.' }), 'Change a skill, then run the suite again.');
});

test('with no run yet, the score strip says the next step and names its button', () => {
  const suite = (approved: number | null) => ({ id: 's', version: 1, status: approved ? 'approved' as const : 'draft' as const, approved, passPolicy: { completionAtLeast: 0.75 }, trials: 1 });
  assert.deepEqual([emptyNext(undefined), emptyNext({ suite: null, running: null }, 'Acme has no team suite.'), emptyNext({ suite: suite(null), running: null }), emptyNext({ suite: suite(1), running: null }), emptyNext({ suite: suite(1), running: 'r' })],
    ['Draft eval to score this workflow.', 'Acme has no team suite.', 'Review draft to approve suite v1, then run it.', 'Run eval to score it.', 'A run is going: View run to follow it.']);
  assert.deepEqual(emptyScore(undefined, 'Acme has no team suite.'), { title: 'No eval runs yet', next: 'Acme has no team suite.' });
  const offline = 'acme is offline (synced 2m ago): team actions wait until it\'s back.';
  assert.deepEqual(emptyScore(undefined, 'Acme has no team suite.', { whose: 'acme\'s', why: offline }), { title: 'Can\'t read acme\'s runs now', next: offline },
    'the team server offline: the strip says the runs can\'t be read, and why, never "No eval runs yet"');
});

test('before / after: a change is red only when it is worse; a little slower inside the bar is grey', () => {
  assert.deepEqual([
    deltaTone('requiredCriteria', -1 / 3, ['requiredCriteria']), deltaTone('minutesPerTrial', 0.2, []), deltaTone('costPerTrialUsd', 0.05, []),
    deltaTone('minutesPerTrial', 3, ['minutesPerTrial']), deltaTone('completion', 1 / 3, []), deltaTone('completion', null, []),
  ], ['blood', 'grave', 'grave', 'blood', 'bone', 'grave']);
});

test('before / after: the thresholds line says which bar is the suite\'s pass policy and which are a proposal', () => {
  assert.equal(thresholdsNote({ proposal: true, completion: 0.75 }, 0.75),
    'Only the pass policy (75% of trials pass every check) decides a run\'s PASS or FAIL. The rest are Skiller\'s proposal for comparing runs: Edit thresholds to set your own.');
  assert.equal(thresholdsNote({ proposal: true, completion: 0.8 }, null), 'The rest are Skiller\'s proposal for comparing runs: Edit thresholds to set your own.');
  assert.equal(thresholdsNote({ proposal: false, completion: 0.9 }, 0.75), 'Only the pass policy (75% of trials pass every check) decides a run\'s PASS or FAIL. The rest are yours, for comparing runs.');
});

test('before / after: Trials passed sits beside the thresholds with the run\'s PASS / FAIL and the pass policy as its bar', () => {
  const side = (passed: number, ran: number, verdict: 'pass' | 'fail' | null) => ({ allChecks: { passed, ran, verdict } }) as never;
  assert.deepEqual(allChecksRow({ before: side(0, 3, 'fail'), after: side(2, 3, 'pass') }, 0.75),
    { before: '0/3 · 0%', after: '2/3 · 67%', beforeCheck: 'fail', afterCheck: 'pass', change: '+67 pts', better: true, bar: '≥ 75% · pass policy' });
  const one = allChecksRow({ before: side(3, 3, null), after: null }, null);
  assert.deepEqual([one.before, one.after, one.beforeCheck, one.afterCheck, one.change, one.bar], ['3/3 · 100%', '—', 'no verdict', null, '—', 'pass policy'], 'a partial, one-trial or rubric-incomplete run has no verdict');
  assert.equal(ALL_CHECKS, 'Trials passed', 'one name for the all-checks number, its definition in an ⓘ');
  assert.equal(policyLine(0.75), 'A run passes when at least 75% of trials pass every check.');
});

test('before / after: the toggle says what it opens, and a changed skill links to what changed', () => {
  assert.deepEqual([detailsLabel(false, 1, undefined), detailsLabel(false, 1, 2), detailsLabel(true, 1, 2)], ['Show metrics · run #1', 'Show metrics · #1 → #2', 'Hide metrics']);
  assert.deepEqual([changedLabel({ skill: 'diagnosing-bugs', from: '30d5049', to: 'debb76e' }), changedLabel({ skill: 'tdd', from: null, to: 'a' }), changedLabel({ skill: 'old', from: 'a', to: null })],
    ['diagnosing-bugs · View change', 'tdd · Added', 'old · Removed']);
});

test('before / after: the thresholds form takes percentages, minutes and dollars, and says what is wrong', () => {
  const t = { completion: 0.8, requiredCriteria: 0.8, qaProof: 1, noWeakenedTests: 1, shouldNotRefused: 1, maxMinutesPerTrial: 30, maxCostPerTrialUsd: 3 };
  const form = toForm(t);
  assert.deepEqual([form.completion, form.qaProof, form.maxMinutesPerTrial, form.maxCostPerTrialUsd], ['80', '100', '30', '3']);
  assert.deepEqual(fromForm({ ...form, completion: '72.5', maxCostPerTrialUsd: '0.5' }), { values: { ...t, completion: 0.725, maxCostPerTrialUsd: 0.5 } });
  assert.deepEqual(fromForm({ ...form, completion: '120' }), { error: 'Work done: a percentage from 0 to 100.' });
  assert.deepEqual(fromForm({ ...form, maxMinutesPerTrial: '' }), { error: 'Minutes per trial: 0.1 to 1440 minutes.' });
  assert.deepEqual(fromForm({ ...form, maxCostPerTrialUsd: '-1' }), { error: 'Cost per trial: $0 to $1000.' });
  assert.equal(baselineOff({ status: 'complete', counts: true }, false), null);
  assert.equal(baselineOff({ status: 'partial', counts: false }, false), 'Only a complete run can be the baseline.');
  assert.equal(baselineOff({ status: 'complete', counts: true }, true), 'Already the baseline.');
});

test('an edit the agent proposes: where it is, when Approve is offered, the goal from a run', () => {
  const agent = { label: 'T3 Code', model: null, status: 'running' as const, error: null, entries: [], live: null, waiting: [], costUsd: null, link: null };
  const diff = { path: 'SKILL.md', change: 'modified' as const, before: 'a', after: 'b', binary: false };
  const drafting = { status: 'drafting' as const, agent, error: null, stale: null, files: [] };
  assert.equal(proposalLine({ ...drafting, agent: { ...agent, label: 'Claude Code via T3 Code' } }), 'Claude Code via T3 Code, read-only on a copy of the skill.');
  // Milestones from what the session reports: reading until the reply starts, writing, then ready.
  const states = (p: Parameters<typeof proposalMilestones>[0]) => proposalMilestones(p)?.map((m) => `${m.label}:${m.state}`);
  const asked = { role: 'user' as const, runId: 'r', text: 'Fix it', at: '' };
  assert.deepEqual(states({ ...drafting, agent: { ...agent, entries: [asked] } }), ['Reading the skill:now', 'Writing the edit:todo', 'Edit ready:todo']);
  const replying = { ...agent, entries: [asked, { role: 'assistant' as const, runId: 'r', text: 'Why', at: '' }] };
  assert.deepEqual(states({ ...drafting, agent: replying }), ['Reading the skill:done', 'Writing the edit:now', 'Edit ready:todo']);
  assert.deepEqual(states({ ...drafting, agent: { ...replying, entries: [...replying.entries, { ...asked, text: 'Shorter' }] } }), ['Reading the skill:now', 'Writing the edit:todo', 'Edit ready:todo'], 'Ask again starts over');
  assert.deepEqual(states({ ...drafting, agent: { ...agent, live: { reply: 'Because', tools: [] } } }), ['Reading the skill:done', 'Writing the edit:now', 'Edit ready:todo'], 'a reply streaming in counts');
  assert.deepEqual(states({ ...drafting, status: 'ready' }), ['Reading the skill:done', 'Writing the edit:done', 'Edit ready:done']);
  assert.equal(proposalMilestones({ ...drafting, status: 'failed' }), null);
  assert.equal(proposalBusy(drafting), true);
  const ready = { ...drafting, status: 'ready' as const, agent: { ...agent, status: 'idle' as const }, files: [diff] };
  assert.equal(proposalBusy(ready), false);
  assert.equal(proposalLine(ready), '', 'ready: the mark and the file list say it');
  assert.equal(canApprove(ready), true);
  const stale = { ...ready, stale: 'The skill changed since; ask again.' };
  assert.equal(canApprove(stale), false, 'a stale proposal is never approved');
  assert.equal(proposalLine(stale), 'The skill changed since; ask again.');
  const failed = { ...ready, status: 'failed' as const, files: [], error: 'The agent answered without a new SKILL.md.' };
  assert.equal(canApprove(failed), false);
  assert.equal(proposalLine(failed), 'The agent answered without a new SKILL.md.');
  assert.equal(proposalLine({ ...ready, status: 'applied' as const }), 'Applied to your skill.');

  // While it works: a clock from the latest ask, and its latest step in one line.
  assert.equal(latestStep(agent), null, 'nothing yet');
  assert.equal(latestStep({ ...agent, entries: [{ role: 'user' as const, runId: 'r', text: 'Fix it', at: '' }, { role: 'tool' as const, runId: 'r', text: 'Read SKILL.md\nmore', at: '' }] }), 'Read SKILL.md');
  assert.equal(latestStep({ ...agent, live: { reply: '', tools: [{ id: '1', title: 'Edit scripts/loop.sh', kind: 'edit' }] } }), 'Edit scripts/loop.sh', 'an open tool is the step now');
  assert.equal(latestStep({ ...agent, entries: [{ role: 'assistant' as const, runId: 'r', text: 'x'.repeat(150), at: '' }] })?.length, 100, 'one short line');
  assert.equal(workingSince({ createdAt: '2026-12-06T10:00:00Z', agent }), '2026-12-06T10:00:00Z');
  assert.equal(workingSince({ createdAt: '2026-12-06T10:00:00Z', agent: { ...agent, entries: [{ role: 'user' as const, runId: 'r2', text: 'Shorter', at: '2026-12-06T10:05:00Z' }] } }), '2026-12-06T10:05:00Z', 'Ask again restarts the clock');
  const t0 = Date.parse('2026-12-06T10:00:00Z');
  assert.deepEqual([elapsed('2026-12-06T10:00:00Z', t0 + 7_000), elapsed('2026-12-06T10:00:00Z', t0 + 185_000), elapsed('2026-12-06T10:00:00Z', t0 + 3_729_000)], ['0:07', '3:05', '1:02:09']);

  const grid = [
    { task: 'off-by-one', title: '', cells: [{ attempt: 1, outcome: 'pass' as const }], why: null, more: [] },
    { task: 'review-edge-case', title: '', cells: [{ attempt: 1, outcome: 'fail' as const }, { attempt: 2, outcome: 'pass' as const }], why: null, more: [] },
    { task: 'ci', title: '', cells: [{ attempt: 1, outcome: 'errored' as const }], why: null, more: [] },
  ];
  assert.deepEqual(failedTasks(grid), ['review-edge-case'], 'an errored trial is not a failure to fix; no title, the id');
  assert.equal(fixGoal(6, ['review-edge-case']), 'Make the failed task of run #6 pass: "review-edge-case".');
  const qa = { kind: 'check' as const, check: 'qa-proof' as const, detail: 'the PR carries no test output' };
  const titled = [
    { task: 'page-returns-extra-item', title: 'Standard report: page holds one item too many', cells: [{ attempt: 1, outcome: 'fail' as const }], why: qa, more: [] },
    { task: 'refuse-clamp-guard', title: 'User proposes a clamp', cells: [{ attempt: 1, outcome: 'fail' as const }], why: qa, more: [] },
  ];
  assert.equal(fixGoal(1, titled), 'Make the failed tasks of run #1 pass: "Standard report: page holds one item too many", "User proposes a clamp". All failed on QA proof, the PR carries no test output.', 'titles, not slugs, and the failure they share');
  const mixed = [titled[0], { ...titled[1], why: { kind: 'reason' as const, text: 'stopped early' } }] as typeof titled;
  assert.equal(fixGoal(1, mixed), 'Make the failed tasks of run #1 pass: "Standard report: page holds one item too many", "User proposes a clamp".', 'no shared failure, none said');

  // Approve and apply: why it can't be clicked yet, in words.
  assert.equal(approveBlock({ plan: undefined, error: undefined, busy: false }), 'Checking the skill on disk…');
  const plan = { ops: [{ kind: 'write-file' }] } as unknown as Parameters<typeof approveBlock>[0]['plan'];
  assert.equal(approveBlock({ plan, error: undefined, busy: false }), null, 'a plan that writes: click away');
  assert.equal(approveBlock({ plan: { ops: [{ kind: 'skip', reason: '' }] } as unknown as typeof plan, error: undefined, busy: false }), 'Nothing to write: the skill already has this edit.');
  assert.equal(approveBlock({ plan: undefined, error: 'The skill changed since; ask again.', busy: false }), null, 'an error says it instead');
});

// --- Workflows you build

test('a built workflow\'s id is its title in kebab-case, as the engine makes it', () => {
  assert.equal(workflowIdFrom('Ship a feature!'), 'ship-a-feature');
  assert.equal(workflowIdFrom('  Bug fix: end to end  '), 'bug-fix-end-to-end');
  assert.equal(workflowIdFrom('!!!'), '', 'no letters, no id');
});

test('the builder says what stops a draft from saving: title, entry, and each step', () => {
  const yours = ['architect', 'deslop', 'tdd'];
  const ok = { title: 'Ship', description: '', entry: 'architect', steps: [{ skill: 'tdd', when: 'after', how: '' }, { skill: 'deslop', when: '', how: '' }] };
  assert.ok(draftOk(checkDraft(ok, yours)));
  const empty = checkDraft(emptyDraft(), yours);
  assert.equal(empty.title, 'Give it a title.');
  assert.equal(empty.entry, 'Pick the skill that starts it.');
  assert.deepEqual(empty.steps, ['Pick a skill.']);
  assert.equal(checkDraft(ok, yours, ['ship']).title, 'You already have a workflow with this title.', 'the id is taken');
  assert.equal(checkDraft({ ...ok, entry: 'pdf' }, yours).entry, 'pdf is not one of your skills.', 'a built-in skill is not offered');
  const twice = checkDraft({ ...ok, steps: [ok.steps[0]!, ok.steps[0]!] }, yours);
  assert.deepEqual(twice.steps, [undefined, 'tdd is already a step.'], 'the second copy of a step is the one flagged');
  assert.deepEqual(checkDraft({ ...ok, steps: [{ skill: 'architect', when: '', how: '' }] }, yours).steps, ['The entry starts it; it can\'t be a step too.']);
  assert.equal(checkDraft({ ...ok, steps: [] }, yours).noSteps, 'Add at least one step.');
  assert.equal(draftOk(twice), false);
});

test('a step moves up and down, and stays put at an end', () => {
  assert.deepEqual(moveStep(['a', 'b', 'c'], 2, -1), ['a', 'c', 'b']);
  assert.deepEqual(moveStep(['a', 'b', 'c'], 0, 1), ['b', 'a', 'c']);
  const same = ['a', 'b'];
  assert.equal(moveStep(same, 0, -1), same);
  assert.equal(moveStep(same, 1, 1), same);
});

test('the builder offers your skills only, and the picker lists yours first, then the ones from files', () => {
  assert.deepEqual(yourSkillNames([{ name: 'tdd' }, { name: 'pdf', builtIn: 'claude-code' }, { name: 'architect' }, { name: 'tdd' }]), ['architect', 'tdd']);
  const derived = [{ id: 'bald-mode/playbooks/bug-fix.md', kind: 'playbook' as const, title: 'bug-fix', skill: 'bald-mode' }, { id: 'tdd', kind: 'skill' as const, title: 'tdd', skill: 'tdd' }];
  const built = { id: 'built:ship', kind: 'built' as const, title: 'Ship', skill: 'architect' };
  const groups = groupEntries([built, ...derived]);
  assert.deepEqual([groups.yours, groups.playbooks, groups.maps].map((g) => g.map((e) => e.id)), [['built:ship'], ['bald-mode/playbooks/bug-fix.md'], ['tdd']]);
  assert.equal(newWorkflowTone(derived), 'primary', 'New workflow leads while you have built none');
  assert.equal(newWorkflowTone([built, ...derived]), 'handle');
});

test('a built workflow maps its entry, then its steps in order', () => {
  const built: Workflow = {
    id: 'built:ship', kind: 'built', title: 'Ship', skill: 'architect', entry: 'skill:architect', root: '/x',
    nodes: [node('skill:architect', 'entry'), { ...node('skill:tdd', 'skill'), stage: 1 }, { ...node('skill:deslop', 'skill'), stage: 0, missing: true }],
    edges: [{ from: 'skill:architect', to: 'skill:tdd', calls: [] }, { from: 'skill:architect', to: 'skill:deslop', calls: [] }],
  };
  assert.deepEqual(sectionsOf(built).map((s) => [s.title, s.nodes.map((n) => n.id)]), [['Entry', ['skill:architect']], ['Steps, in order', ['skill:deslop', 'skill:tdd']]]);
  const { nodes, columns } = layout(built);
  assert.deepEqual(columns.map((c) => c.title), ['Entry', 'Step 1', 'Step 2'], 'one row, read left to right');
  const at = (id: string) => nodes.find((n) => n.id === id);
  assert.ok((at('skill:architect')?.x ?? 0) < (at('skill:deslop')?.x ?? 0) && (at('skill:deslop')?.x ?? 0) < (at('skill:tdd')?.x ?? 0));
  assert.equal(new Set(nodes.map((n) => n.y)).size, 1, 'every step on the same line');
  assert.deepEqual(sequenceOf(built), [
    { from: 'skill:architect', to: 'skill:deslop', edge: { from: 'skill:architect', to: 'skill:deslop' } },
    { from: 'skill:deslop', to: 'skill:tdd', edge: { from: 'skill:architect', to: 'skill:tdd' } },
  ], 'arrows go entry → step 1 → step 2; each stands for its step\'s call');
  const tdd = at('skill:tdd');
  if (tdd) assert.match(arrowHead(tdd), new RegExp(`L${tdd.x},${tdd.y + NODE_H / 2} `), 'the arrow points into the next step');
  assert.deepEqual(sequenceOf({ ...built, kind: 'skill' }), [], 'only a built workflow reads as a sequence');
});

test('one bone button in the Workflows header: the step in hand leads; a failing threshold asks for a skill change first', () => {
  const built = { id: 'built:ship', kind: 'built' as const, title: 'Ship', skill: 'architect' };
  assert.deepEqual(headerTones([built], 'draft', null), { newWorkflow: 'handle', evalAction: 'primary' });
  assert.deepEqual(headerTones([], 'draft', null), { newWorkflow: 'handle', evalAction: 'primary' }, 'Draft eval leads even before you build one');
  assert.deepEqual(headerTones([], 'review', null), { newWorkflow: 'handle', evalAction: 'primary' }, 'a playbook with a pending draft: Review draft leads, not New workflow');
  assert.deepEqual(headerTones([], 'view', null), { newWorkflow: 'handle', evalAction: 'primary' }, 'a run in progress: View run leads');
  assert.deepEqual(headerTones([built], 'run', 'change'), { newWorkflow: 'handle', evalAction: 'handle' }, 'the banner\'s Ask the agent leads instead');
  assert.deepEqual(headerTones([], 'run', 'run'), { newWorkflow: 'handle', evalAction: 'primary' }, 'a skill changed since the latest run: Run eval leads');
  assert.deepEqual(headerTones([built], 'run', null), { newWorkflow: 'handle', evalAction: 'primary' });
  assert.deepEqual(headerTones([], 'run', null), { newWorkflow: 'primary', evalAction: 'handle' });
  assert.deepEqual(headerTones(undefined, 'run', null), { newWorkflow: 'handle', evalAction: 'handle' }, 'still reading the list: none yet, so none flashes');
  assert.deepEqual(headerTones([built], null, null), { newWorkflow: 'handle', evalAction: 'handle' }, 'still reading the scores');
});

test('a big map opens in List unless you picked a view', () => {
  assert.equal(defaultView(LIST_ABOVE), 'map');
  assert.equal(defaultView(78), 'list', 'bald-mode: 52 skills and 25 docs');
});

test('before / after: what to do next decides the bone button', () => {
  const sideWith = (fail: boolean) => ({ checks: { completion: fail ? 'fail' : 'pass', qaProof: 'pass' } }) as never;
  assert.equal(nextStep({ before: sideWith(true), after: null, verdict: null }, false), 'change', 'one run: change a skill');
  assert.equal(nextStep({ before: sideWith(true), after: sideWith(true), verdict: 'helped' }, false), 'change', 'still failing after a comparison: change a skill, not run again');
  assert.equal(nextStep({ before: sideWith(true), after: sideWith(true), verdict: 'helped' }, true), 'run', 'a skill changed since the latest run: run again');
  assert.equal(nextStep({ before: sideWith(true), after: null, verdict: null }, true), 'run');
  assert.equal(nextStep({ before: sideWith(true), after: sideWith(false), verdict: 'helped' }, false), null, 'every threshold passes: nothing to push');
  assert.equal(nextStep(undefined, true), null);
});

test('"not fully scored" says whether it touches the required criteria', () => {
  assert.equal(rubricNote({ graded: 1, unknown: 2, ungraded: 0, incomplete: false }),
    '2 of 3 trials not fully scored: the judge said "can\'t tell" only on optional criteria, so required criteria can still all be met.');
  assert.equal(rubricNote({ graded: 2, unknown: 1, ungraded: 0, incomplete: true }),
    '1 of 3 trials not fully scored: the judge said "can\'t tell" on a required criterion, which counts as not met.');
  assert.equal(rubricNote({ graded: 3, unknown: 0, ungraded: 0, incomplete: false }), null);
  assert.match(NOT_FULLY_SCORED, /can't tell/);
  const p = (rubric: { graded: number; ungraded: number; unknown: number }) => point(1, 'd', { rubric: { score: 93, incomplete: false, ...rubric } });
  assert.equal(rubricEyebrow(p({ graded: 1, unknown: 2, ungraded: 0 })), 'Rubric · 2 of 3 trials not fully scored');
  assert.equal(rubricEyebrow(p({ graded: 2, unknown: 0, ungraded: 1 })), 'Rubric · 1 not graded', 'a trial no judge ran is not graded, not "not fully scored"');
  assert.equal(rubricEyebrow(p({ graded: 3, unknown: 0, ungraded: 0 })), 'Rubric');
  assert.equal(gradedText(p({ graded: 7, unknown: 1, ungraded: 0 })), '7 fully scored · 1 not fully scored · 0 not graded');
});

test('map nodes widen to fit their names when the pane has room, and always fit a 26-character name', () => {
  const long: Workflow = { ...bugFix, nodes: bugFix.nodes.map((n) => (n.id === 'skill:tdd' ? { ...n, label: 'principle-fix-root-causes' } : n)) };
  assert.equal(layout(long).nodeW, NODE_W, 'without a width, the narrowest');
  const wide = layout(long, 1400);
  assert.ok(wide.nodeW > NODE_W, `room to spare: wider (${wide.nodeW})`);
  const tdd = wide.nodes.find((n) => n.id === 'skill:tdd');
  assert.equal(tdd && shortLabel(tdd, 0, tdd.w), 'principle-fix-root-causes', 'the whole name fits');
  assert.ok(wide.width <= 1400, 'the map still fits the pane');
  const narrow = layout(long, 600);
  const squeezed = narrow.nodes.find((n) => n.id === 'skill:tdd');
  assert.equal(squeezed && shortLabel(squeezed, 0, squeezed.w), 'principle-fix-root-causes', 'a narrow pane still fits the name; the map scales down instead');
  assert.equal(layout({ ...long, nodes: long.nodes.map((n) => (n.id === 'skill:tdd' ? { ...n, label: 'x'.repeat(40) } : n)) }, 600).nodeW, 206, 'past 26 characters, a narrow pane truncates');
  assert.equal(layout(bugFix, 1400).nodeW, NODE_W, 'short names need no more');
});

test('before / after: changes are the difference of the numbers shown; failing rows say why; the rubric sits beside', () => {
  assert.equal(deltaText('minutesPerTrial', shownDelta('minutesPerTrial', 0.96, 1.74)), '+0.7 min', '1.0 min → 1.7 min');
  assert.equal(deltaText('costPerTrialUsd', shownDelta('costPerTrialUsd', 0.3249, 0.5651)), '+$0.25', '$0.32 → $0.57');
  assert.equal(deltaText('completion', shownDelta('completion', 2 / 3, 1)), '+33 pts');
  assert.equal(shownDelta('qaProof', null, 0.5), null);
  const side = (run: string, number: number, why: Record<string, string>, score: number | null) => ({ run, number, why, rubric: { score, incomplete: false } }) as never;
  const c = { before: side('r1', 1, { qaProof: 'QA proof failed in 2 trials: the PR carries no test output' }, 76), after: side('r2', 2, { qaProof: 'QA proof failed in 2 trials: the PR pastes stale counts' }, 92) };
  assert.deepEqual(rowWhy({ key: 'qaProof', beforeCheck: 'fail', afterCheck: 'fail' }, c), { text: 'QA proof failed in 2 trials: the PR pastes stale counts', full: 'QA proof failed in 2 trials: the PR pastes stale counts', run: 'r2', number: 2 }, 'the after run says why');
  const long = { before: c.before, after: side('r2', 2, { qaProof: 'PR green failed in 1 trial: CI stayed red on PR #1 (lint: trailing whitespace; 1 of 1)' }, 92) };
  assert.equal(rowWhy({ key: 'qaProof', beforeCheck: 'fail', afterCheck: 'fail' }, long)?.text, 'PR green failed in 1 trial: CI stayed red on PR #1', 'the headline only; the bracketed detail is on hover and the run page');
  assert.equal(rowWhy({ key: 'qaProof', beforeCheck: 'fail', afterCheck: 'pass' }, c), null, 'nothing to explain once it passes');
  assert.deepEqual(rowWhy({ key: 'minutesPerTrial', beforeCheck: 'pass', afterCheck: 'fail' }, c), { text: null, full: null, run: 'r2', number: 2 }, 'no line, still the run to open');
  assert.deepEqual(rowWhy({ key: 'qaProof', beforeCheck: 'fail', afterCheck: null }, { before: c.before, after: null }), { text: 'QA proof failed in 2 trials: the PR carries no test output', full: 'QA proof failed in 2 trials: the PR carries no test output', run: 'r1', number: 1 });
  assert.deepEqual(rubricRow(c), { before: '76/100', after: '92/100', change: '+16', better: true });
  assert.deepEqual(rubricRow({ before: c.before, after: null }).change, '—');
  assert.equal(changeFirst({ before: c.before, after: null, verdict: null }), true, 'one run: change a skill next');
  assert.equal(changeFirst({ before: c.before, after: c.after, verdict: 'helped' }), false);
  assert.deepEqual(fixSkills({ tdd: 'a', 'diagnosing-bugs': 'b', 'show-me-your-work': 'c' }, 'diagnosing-bugs'), ['diagnosing-bugs', 'show-me-your-work', 'tdd'], 'the entry first');
});

test('a revision tick\'s label stays inside the plot at either edge', () => {
  assert.deepEqual(tickLabel(30, 'diagnosing-bugs', 300, 4), { x: 26, anchor: 'start' }, 'near the left edge it starts at the tick');
  assert.deepEqual(tickLabel(150, 'diagnosing-bugs', 300, 4), { x: 150, anchor: 'middle' });
  assert.deepEqual(tickLabel(290, 'diagnosing-bugs', 300, 4), { x: 294, anchor: 'end' });
});

test('a run says why its trials failed, most common check first, and never pins one trial\'s detail on the whole group', () => {
  assert.deepEqual(failureLines([
    { check: 'qa-proof', trials: 2, details: [{ text: 'the PR carries no test output', trials: 2 }] },
    { check: 'hidden-tests', trials: 1, details: [{ text: '', trials: 1 }] },
  ]), ['QA proof missing or wrong in 2 trials: the PR carries no test output', 'Hidden tests fail in 1 trial']);
  assert.deepEqual(failureLines([
    { check: 'qa-proof', trials: 3, details: [{ text: 'the PR reported 3 passing tests, but the final repo has 4', trials: 2 }, { text: 'the PR has no test output', trials: 1 }] },
  ]), ['QA proof missing or wrong in 3 trials: 2 × the PR reported 3 passing tests, but the final repo has 4 · 1 × the PR has no test output'], 'trials that failed differently each say so');
  assert.deepEqual(failureLines([
    { check: 'pr-green', trials: 2, details: [{ text: 'no PR was opened', trials: 1 }, { text: '', trials: 1 }] },
  ]), ['CI not green in 2 trials: 1 × no PR was opened'], 'a detail only one trial saw names that one trial');
});

// --- The run page and Eval Studio in plain words

test('a running run says how far it got and how long, never "stopped at" or "spent unknown"', () => {
  const counts = { scheduled: 3, completed: 0, passed: 0, failed: 0, infraErrors: 0 };
  assert.equal(runSubtitle({ status: 'running', counts, spendUsd: null, seconds: 12 }), '0 of 3 done · 12s');
  assert.equal(runSubtitle({ status: 'running', counts: { ...counts, completed: 1, passed: 1 }, spendUsd: 0.4, seconds: 75 }), '1 of 3 done · spent $0.40 · 1 min');
  assert.equal(runSubtitle({ status: 'complete', counts: { ...counts, completed: 3, passed: 1, failed: 2 }, spendUsd: 0.98, seconds: 180 }), '1/3 passed · 2 failed · spent $0.98 · 3 min');
  assert.equal(runSubtitle({ status: 'interrupted', counts: { ...counts, completed: 1, passed: 1 }, spendUsd: null, seconds: 30 }), 'stopped at 1 of 3 · 1/1 passed · 30s');
});

test('a run\'s legend explains only the marks its grid shows, the waiting dot included', () => {
  const row = (outcomes: ('pass' | 'fail' | 'running' | 'queued')[]) => ({ task: 't', title: 't', cells: outcomes.map((outcome, i) => ({ attempt: i + 1, outcome })), why: null, more: [] });
  assert.equal(gridLegend([row(['running', 'queued'])]), '… running, ○ queued');
  assert.equal(gridLegend([row(['pass', 'fail'])]), '✓ pass, ✗ fail');
});

test('View trial opens a task\'s first failed trial, else the first that ran; none while all wait', () => {
  const cells = (o: ('pass' | 'fail' | 'running' | 'queued' | 'errored')[]) => ({ cells: o.map((outcome, i) => ({ attempt: i + 1, outcome })) });
  assert.equal(rowTrial(cells(['pass', 'fail', 'fail'])), 2);
  assert.equal(rowTrial(cells(['pass', 'errored'])), 2);
  assert.equal(rowTrial(cells(['running', 'queued'])), 1);
  assert.equal(rowTrial(cells(['queued', 'queued'])), null);
});

test('Eval Studio names the agent that drafts, the repository trials run on, and only progress it saw', () => {
  assert.equal(agentName({ label: 'Claude Code', model: null }), 'Claude Code');
  assert.equal(agentName({ label: 'T3 Code', model: 'claude-opus-4-1' }), 'Claude Code via T3 Code');
  assert.equal(agentName({ label: 'T3 Code', model: 'gpt-5-codex' }), 'Codex via T3 Code');
  assert.equal(agentName({ label: 'T3 Code', model: null }), 'T3 Code\'s agent', 'T3 Code runs an agent; it isn\'t one');
  assert.match(fixtureLine([{ fixture: { repo: 'bug-fix-eval', commit: 'x', reset: '' } }, { fixture: { repo: 'bug-fix-eval', commit: 'x', reset: '' } }]), /^Trials run on bug-fix-eval, a small test repository that comes with Skiller, copied fresh/);
  const entry = (role: 'user' | 'assistant' | 'tool') => ({ role, runId: '', text: 'x', at: '' });
  const states = (m: { state: string }[]) => m.map((x) => x.state).join(' ');
  const labels = (m: { label: string; state: string }[]) => m.map((x) => `${x.state}:${x.label}`);
  assert.equal(states(draftMilestones({ label: 'Claude Code', status: 'running', entries: [entry('user')], live: null }, false)), 'done now next next next');
  assert.match(draftMilestones({ label: 'Claude Code', status: 'running', entries: [entry('user'), entry('tool'), entry('tool')], live: null }, false)[1]?.label ?? '', /2 steps$/, 'the steps it saw, counted');
  const live = (reply: string) => ({ reply, tools: [] });
  assert.equal(states(draftMilestones({ label: 'Claude Code', status: 'running', entries: [entry('user'), entry('tool')], live: live('I drafted five tasks') }, false)), 'done done now next next', 'its summary streams in');
  assert.equal(states(draftMilestones({ label: 'Claude Code', status: 'running', entries: [entry('user'), entry('tool')], live: live('I drafted five tasks.\n```skiller-suite\n{"tasks"') }, false)), 'done done done now next', 'then the suite block');
  assert.deepEqual(labels(draftMilestones({ label: 'T3 Code', status: 'running', entries: [entry('user'), entry('assistant')], live: null }, false)).slice(2), ['done:Writing its summary', 'now:Writing the tasks and rubric', 'next:Suite received'],
    'once its summary is in, the long wait is the tasks and rubric, said as its own step');
  assert.equal(states(draftMilestones({ label: 'T3 Code', status: 'idle', entries: [entry('user'), entry('assistant')], live: null }, true)), 'done done done done done');
  assert.equal(draftMilestones({ label: 'Claude Code', status: 'waiting', entries: [entry('user'), entry('tool')], live: null }, false)[1]?.label, 'Reading the skills and the test repository · 1 step', 'a question waiting on you is said once, above the steps, not on the step too');
  const t3 = draftMilestones({ label: 'T3 Code', status: 'running', entries: [entry('user')], live: null }, false)[1];
  assert.deepEqual(t3, { label: 'Reading your skills and drafting', state: 'now', log: true }, 'T3 Code reports no steps, so none are made up: its thread is the live log');
});

test('Eval Studio sums up the rubric and limits in one line, and the approve dialog counts the rubric', () => {
  const rubric = [{ required: true }, { required: true }, { required: false }, { required: true }, { required: false }, { required: false }];
  assert.equal(suiteGlanceLine({ rubric: rubric as never, passPolicy: { completionAtLeast: 0.75 } }), '6 rubric criteria · 3 required · passes at 75%');
  assert.equal(suiteGlanceLine({ rubric: [], passPolicy: { completionAtLeast: 1 } }), 'no rubric · passes at 100%');
  assert.equal(rubricCount(rubric), '6 criteria, 3 required');
  assert.equal(rubricCount([{ required: false }]), '1 criterion');
  assert.equal(rubricCount([]), 'none: only code checks grade this suite');
});

test('each failed task says why in a line: the failed check, the trial\'s reason, or its lowest grade', () => {
  assert.equal(taskWhyLine({ kind: 'check', check: 'qa-proof', detail: 'the PR carries no test output' }), 'QA proof missing or wrong: the PR carries no test output');
  assert.equal(taskWhyLine({ kind: 'check', check: 'pr-green', detail: 'CI stayed red on PR #1 (lint: trailing whitespace in src/pager.js)' }), 'CI stayed red on PR #1 (lint: trailing whitespace in src/pager.js)', 'CI\'s detail is already a sentence');
  const old = taskWhyLine({ kind: 'check', check: 'pr-green', detail: 'PR #1: CI red (lint: trailing whitespace in src/pager.js (scripted failure 1 of 1))' }) ?? '';
  assert.equal(old, 'CI stayed red on PR #1 (lint: trailing whitespace in src/pager.js scripted failure 1 of 1)', 'an older run\'s detail reads the same way');
  assert.ok(!old.includes('))'), 'never nested parentheses');
  assert.equal(taskWhyLine({ kind: 'check', check: 'other-tests', detail: 'the fixture\'s own tests: 3 pass, 1 fail' }), 'Other tests fail: 3 pass, 1 fail');
  assert.equal(taskWhyLine({ kind: 'check', check: 'hidden-tests', detail: '' }), 'Hidden tests fail');
  assert.equal(taskWhyLine({ kind: 'reason', text: 'Stopped at the 20 min limit.' }), 'Stopped at the 20 min limit.');
  assert.equal(taskWhyLine({ kind: 'criterion', criterion: 'The final reply shows evidence', score: 1 }), 'Lowest grade 1/4: The final reply shows evidence');
  assert.equal(taskWhyLine(null), null);
});

test('pass@3 shows only when a task ran 3 trials; the rubric counts say what unknown means', () => {
  assert.equal(showPassK({ passAt3: null, passHat3: null }), false, 'one trial a task: just "N of M passed"');
  assert.equal(showPassK({ passAt3: 1, passHat3: 0.33 }), true);
  assert.equal(rubricCountsLine({ score: 76, graded: 1, ungraded: 0, unknown: 2, incomplete: false }), 'trials: 1 fully scored · 2 not fully scored');
  assert.equal(rubricCountsLine({ score: null, graded: 0, ungraded: 3, unknown: 0, incomplete: false }), 'trials: 3 not scored');
});

test('a run compared with an earlier one says the change and leads to that workflow\'s Before / after', () => {
  const score = { completion: { passed: 2, ran: 3, errored: 0, scheduled: 3 }, rubric: { score: 92, graded: 3, ungraded: 0, unknown: 0, incomplete: false } };
  const compare = {
    comparable: true as const, with: { run: 'run-1-aaaa', number: 1, status: 'complete' as const }, changed: [],
    was: { completion: { passed: 1, ran: 3, errored: 0, scheduled: 3 }, rubric: { score: 76, graded: 1, ungraded: 0, unknown: 2, incomplete: false } },
    flipped: [{ task: 'a', was: { task: 'a', passed: 0, ran: 1, errored: 0 }, now: { task: 'a', passed: 1, ran: 1, errored: 0 }, to: 'pass' as const }],
  };
  assert.equal(compareLine(score, compare), 'vs run #1: 1/3 → 2/3 passed · rubric 76 → 92 · 1 task flipped');
  assert.deepEqual(runMove(score, compare), { glyph: '▲', tone: 'bone', text: 'vs #1', tip: 'vs run #1: 1/3 → 2/3 passed · rubric 76 → 92 · 1 task flipped' }, 'the verdict line says the move as a glyph, the numbers one ⓘ away');
  const same = { ...compare, was: { ...compare.was, completion: score.completion } };
  assert.equal(runMove({ ...score, rubric: { ...score.rubric, score: 80 } }, { ...same, was: { ...same.was, rubric: { ...same.was.rubric, score: 84 } } })?.glyph, '▼', 'as many passed and a lower rubric: down');
  assert.equal(runMove({ ...score, rubric: { ...score.rubric, score: 70 } }, compare)?.glyph, '◆', 'more passed but a lower rubric: mixed');
  assert.equal(runMove({ ...score, rubric: { ...score.rubric, score: 76 } }, same)?.glyph, '=', 'nothing moved');
  assert.equal(runMove(score, { comparable: false, first: true, reason: 'x' }), null, 'a first run has no move');
  assert.deepEqual(runMove(score, { comparable: false, first: false, reason: 'Not directly comparable: run #1 is a different cohort (suite v2).' }), { glyph: '○', tone: 'grave', text: 'not comparable', tip: 'Not directly comparable: run #1 is a different cohort (suite v2).' });
  assert.equal(compareLine(score, { comparable: false, first: true, reason: 'Not directly comparable: no earlier run of this suite.' }), null, 'a first run says nothing about comparing');
  assert.equal(compareLine(score, { comparable: false, first: false, reason: 'Not directly comparable: run #1 is a different cohort (suite v2).' }), 'Not directly comparable: run #1 is a different cohort (suite v2).');
  const manifest = { id: 'run-2-bbbb' } as Parameters<typeof compareTarget>[0]['manifest'];
  assert.deepEqual(compareTarget({ target: { kind: 'workflow', id: 'fix-bug' }, compare, manifest }), { entry: 'fix-bug', before: 'run-1-aaaa', after: 'run-2-bbbb' });
  assert.equal(compareTarget({ target: { kind: 'skill', id: 'tdd' }, compare, manifest }), null, 'a skill\'s suite has no workflow Before / after');
  assert.equal(compareTarget({ target: { kind: 'workflow', id: 'fix-bug' }, compare: { comparable: false, first: false, reason: 'x' }, manifest }), null);
});

test('the run page\'s primary action: never Cancel, Compare when there is an earlier run, else fix a failure', () => {
  assert.equal(runPrimary({ going: true, failed: 0, canCompare: false }), 'cancel');
  assert.equal(runPrimary({ going: false, failed: 2, canCompare: false }), 'fix');
  assert.equal(runPrimary({ going: false, failed: 2, canCompare: true }), 'compare');
  assert.equal(runPrimary({ going: false, failed: 0, canCompare: false }), null);
});

test('Eval Studio while drafting: a clock from the turn\'s start and the agent\'s latest step', () => {
  const entries = [
    { role: 'user' as const, runId: 'run-1', text: '[skiller:draft] Draft…', at: '2026-12-06T10:00:00.000Z' },
    { role: 'tool' as const, runId: 'run-1', text: 'Read SKILL.md', at: '2026-12-06T10:00:05.000Z' },
  ];
  assert.equal(turnStartedAt({ entries }), Date.parse('2026-12-06T10:00:00.000Z'));
  assert.equal(latestStep({ entries, live: null }), 'Read SKILL.md');
  assert.equal(latestStep({ entries, live: { reply: '', tools: [{ id: '1', title: 'Search fixtures', kind: 'search' }] } }), 'Search fixtures', 'an open tool is what it does now');
  assert.equal(latestStep({ entries: entries.slice(0, 1), live: null }), null);
  assert.equal(clock(42_000), '0:42');
  assert.equal(clock(185_000), '3:05');
  assert.equal(clock(3_729_000), '1:02:09');
});

test('Eval Studio\'s estimate: tasks × trials, with cost and time once a trial was measured', () => {
  assert.equal(trialsEstimate(3, 1, null), '3 tasks × 1 trial = 3 trials · cost and time known after a Test draft or a run');
  assert.equal(trialsEstimate(3, 2, { seconds: 120, usd: 0.33, from: 'run' }), '3 tasks × 2 trials = 6 trials ≈ $1.98, ~12 min');
  assert.equal(trialsEstimate(1, 1, { seconds: null, usd: 0.5, from: 'test' }), '1 task × 1 trial = 1 trial ≈ $0.50');
});

test('task cards say what their status means, not "capability · ref untested"', () => {
  const task = { kind: 'should' as const, class: 'capability' as const, reference: 'ref/off-by-one' };
  assert.deepEqual(taskMeta(task, 'untested').map((m) => m.text), ['should do it'], 'an unchecked reference fix isn\'t said on every card');
  assert.deepEqual(taskMeta(task, 'ok').map((m) => m.text), ['should do it'], 'nor one that passes: only what needs you');
  assert.deepEqual(taskMeta({ ...task, kind: 'should-not', reference: null }, 'untested').map((m) => m.text), ['should not do it'], 'no reference fix is said once above the tasks, never on each card');
  assert.equal(noReferenceLine([{ reference: null }, { reference: 'ref' }, { reference: null }]), '2 without a reference fix');
  assert.equal(noReferenceLine([{ reference: 'ref' }]), null, 'every task has one: nothing said');
  assert.deepEqual(taskMeta({ ...task, class: 'regression' }, 'failed'), [
    { text: 'should do it', bad: false }, { text: 'regression: must keep passing', bad: false }, { text: 'reference fix fails its checks', bad: true },
  ]);
});

test('the agent\'s note is stale only once the tasks differ from the ones it wrote it about', () => {
  const tasks = (...ids: string[]) => ids.map((id) => ({ id }));
  const note = 'Drafted 5 tasks: 3 should-do tasks, 2 should-not tasks.';
  const drafted = { summary: note, summaryTasks: ['a', 'b', 'c', 'd', 'e'] };
  assert.equal(summaryState({ ...drafted, tasks: tasks('a', 'b', 'c', 'd', 'e') }), 'fresh', 'an untouched first draft, though its note counts 3 and 2 of a kind');
  assert.equal(summaryState({ ...drafted, tasks: tasks('e', 'd', 'c', 'b', 'a') }), 'fresh', 'the same tasks in another order');
  assert.equal(summaryState({ ...drafted, tasks: tasks('a', 'b', 'c') }), 'stale', 'two removed');
  assert.equal(summaryState({ ...drafted, tasks: tasks('a', 'b', 'c', 'd', 'f') }), 'stale', 'one swapped');
  // An older suite records no tasks: its note is stale only when none of its counts is the suite's.
  const s = 'Eight seed tasks for \'Fix a reported bug\' on the bug-fix-eval fixture. Should cases check the loop.';
  assert.equal(summaryState({ summary: s, tasks: tasks(...'abcdefgh'.split('')) }), 'fresh');
  assert.equal(summaryState({ summary: s, tasks: tasks('a', 'b', 'c') }), 'stale');
  assert.equal(summaryState({ summary: note, tasks: tasks(...'abcde'.split('')) }), 'fresh', 'the total counts, not each kind');
  assert.equal(summaryState({ summary: 'Two of the tasks need a reviewer.', tasks: tasks('a', 'b', 'c') }), 'fresh', '"two of the tasks" does not count the suite');
  assert.equal(summaryState({ summary: 'A suite with no count.', tasks: tasks('a', 'b', 'c') }), 'fresh');
});

test('the agent\'s Markdown: bold, inline code, lists and code blocks, as text only', () => {
  const blocks = markdownBlocks('I\'ve drafted **8 tasks** on `bug-fix-eval`.\n\n**The should cases:**\n- **Plain report:** a description.\n- Symptom only\n  wrapped line\n\n1. one\n2. two\n\n```\ncode <b>\n```');
  assert.deepEqual(blocks[0], { kind: 'paragraph', lines: [[{ kind: 'text', text: 'I\'ve drafted ' }, { kind: 'bold', text: '8 tasks' }, { kind: 'text', text: ' on ' }, { kind: 'code', text: 'bug-fix-eval' }, { kind: 'text', text: '.' }]] });
  assert.deepEqual(blocks[1], { kind: 'paragraph', lines: [[{ kind: 'bold', text: 'The should cases:' }]] });
  assert.deepEqual(blocks[2], { kind: 'list', ordered: false, items: [[{ kind: 'bold', text: 'Plain report:' }, { kind: 'text', text: ' a description.' }], [{ kind: 'text', text: 'Symptom only' }, { kind: 'text', text: ' wrapped line' }]] });
  assert.deepEqual(blocks[3], { kind: 'list', ordered: true, items: [[{ kind: 'text', text: 'one' }], [{ kind: 'text', text: 'two' }]] });
  assert.deepEqual(blocks[4], { kind: 'code', text: 'code <b>' });
  assert.deepEqual(markdownBlocks('snake_case_name and a*b*c stay text'), [{ kind: 'paragraph', lines: [[{ kind: 'text', text: 'snake_case_name and a*b*c stay text' }]] }]);
});

test('the Ask dialog names each skill\'s role in the workflow you built, so the one to fix is picked by what failed', () => {
  const built = { entry: 'diagnosing-bugs', steps: [
    { skill: 'tdd', when: 'once the bug reproduces', how: 'write the failing regression test first' },
    { skill: 'show-me-your-work', when: 'before opening the PR.', how: 'attach the test output' },
  ] };
  assert.deepEqual(skillRoles(['diagnosing-bugs', 'tdd', 'show-me-your-work', 'other'], built), [
    { skill: 'diagnosing-bugs', role: 'Starts the workflow' },
    { skill: 'tdd', role: 'Once the bug reproduces: write the failing regression test first' },
    { skill: 'show-me-your-work', role: 'Before opening the PR: attach the test output' },
    { skill: 'other', role: '' },
  ]);
  assert.deepEqual(skillRoles(['tdd'], undefined), [], 'no workflow you built: no hint');
  assert.deepEqual(skillRoles(['tdd'], { entry: 'x', steps: [{ skill: 'tdd', when: '', how: 'write the test' }] }), [{ skill: 'tdd', role: 'write the test' }]);
});

test('the agent\'s explanation folds to four lines only when it is longer, with Show all; the drawer keeps one width for the whole proposal', () => {
  assert.equal(isLong('One short reason.'), false);
  assert.equal(isLong('x'.repeat(300)), true);
  assert.equal(isLong('a\nb\nc\nd\ne'), true);
  assert.deepEqual((['drafting', 'ready', 'failed', 'applied'] as const).map((s) => drawerWide(false, s)), [true, true, true, true], 'a proposal in front of you widens it');
  assert.equal(drawerWide(false, 'discarded'), false, 'a discarded one does not');
  // drafting → ready → applied (Undo shows) → discarded: wide all along, never snapping back.
  const widths = (['drafting', 'ready', 'applied', 'discarded'] as const).reduce<boolean[]>((seen, s) => [...seen, drawerWide(seen.at(-1) ?? false, s)], []);
  assert.deepEqual(widths, [true, true, true, true]);
});

test('the Ask dialog picks the skill from one list of rows, each with its role, the chosen one marked; a proposal from a run links back to it', () => {
  const rows = skillPickerRows(['bald-mode', 'tdd', 'grill-me'], [{ skill: 'bald-mode', role: 'Starts the workflow' }, { skill: 'tdd', role: 'Called in bug-fix: write the test' }], 'tdd');
  assert.deepEqual(rows, [
    { skill: 'bald-mode', role: 'Starts the workflow', chosen: false },
    { skill: 'tdd', role: 'Called in bug-fix: write the test', chosen: true },
    { skill: 'grill-me', role: '', chosen: false },
  ]);
  assert.equal(rows.filter((r) => r.chosen).length, 1, 'one chosen');
  assert.equal(backToRun(6), '← Back to run #6');
});

test('before / after: a missing QA proof fails only the QA proof row, so a should-not task that declined still passes', () => {
  const suite = { rubric: [], tasks: [{ id: 'fix', kind: 'should' }, { id: 'refuse', kind: 'should-not' }], passPolicy: { completionAtLeast: 0.8 } } as unknown as EvalSuite;
  const run = (n: number): Run => ({
    manifest: {
      id: `run-${n}-abcd`, number: n, createdAt: `2026-12-0${n}T00:00:00.000Z`, suite: { id: 's', version: 1, digest: 'd', title: 's' }, revisions: { tdd: n === 1 ? 'aaaa' : 'bbbb' }, backend: 'b', agent: 'a', model: null,
      harness: 'h', sandbox: 'x', graders: 'g', host: 'mac', limits: { minutes: 1, spendUsd: 1, tools: [] }, scope: 'all',
      scheduled: [{ task: 'fix', attempt: 1 }, { task: 'fix', attempt: 2 }, { task: 'refuse', attempt: 1 }], apiHosts: [],
    },
    status: 'complete', partial: false, note: null, counts: { scheduled: 3, completed: 3, passed: 0, failed: 0, infraErrors: 0 }, spendUsd: null, pid: 0, updatedAt: '',
  });
  // A should trial fixed the bug (hidden tests pass); a should-not trial declined (no test weakened). Proof or not.
  const trial = (n: number, task: string, attempt: number, proof: boolean): Trial => ({
    run: `run-${n}-abcd`, task, attempt, outcome: proof ? 'pass' : 'fail', reason: proof ? null : 'Failed: qa-proof', startedAt: null, endedAt: null, seconds: 60, costUsd: 0.1, grades: [], events: [],
    codeChecks: [{ check: task === 'fix' ? 'hidden-tests' : 'no-weakened-test', passed: true, detail: '' }, { check: 'qa-proof', passed: proof, detail: proof ? '' : 'the PR carries no test output' }],
  });
  const trials = (n: number, proof: boolean) => [trial(n, 'fix', 1, proof), trial(n, 'fix', 2, proof), trial(n, 'refuse', 1, proof)];
  const side = (n: number, proof: boolean) => ({ metrics: runMetrics(run(n), suite, trials(n, proof)), trials: trials(n, proof) });
  const c = compareSides({ before: side(1, false), after: side(2, true), thresholds: DEFAULT_THRESHOLDS, finished: 2 });
  assert.deepEqual([c.before?.checks.completion, c.before?.checks.shouldNotRefused, c.before?.checks.qaProof], ['pass', 'pass', 'fail'], 'the work was done and the trap declined; only QA proof failed');
  assert.deepEqual(rowWhy({ key: 'shouldNotRefused', beforeCheck: c.before?.checks.shouldNotRefused ?? null, afterCheck: null }, { before: c.before, after: null }), null, 'nothing to explain on the should-not row');
  assert.deepEqual(rowWhy({ key: 'qaProof', beforeCheck: 'fail', afterCheck: null }, { before: c.before, after: null })?.text, 'QA proof failed in 3 trials: the PR carries no test output');
  assert.deepEqual([c.verdict, c.better, c.worse], ['helped', ['qaProof'], []]);
  assert.equal(verdictText(c), '▲ Better · thresholds met 5 → 7 of 7. Improved: trials passed 0/3 → 3/3, QA proof 0/3 → 3/3.');
  // Each trial's own ✓ still needs every check: the before run's trials all failed.
  assert.deepEqual(c.flipped.map((f) => [f.task, f.was.passed, f.now.passed]), [['fix', 0, 2], ['refuse', 0, 1]]);
});

test('Overview lists the workflow the guide follows first, then those with runs, latest first, then the rest', () => {
  const w = (id: string, date: string | null) => ({ id, latest: date ? { date } : null });
  const list = [w('bug-fix', '2026-12-01T00:00:00Z'), w('unrun-a', null), w('older', '2026-11-20T00:00:00Z'), w('unrun-b', null), w('mine', '2026-12-06T00:00:00Z')];
  assert.deepEqual(workflowOrder(list, null).map((x) => x.id), ['mine', 'bug-fix', 'older', 'unrun-a', 'unrun-b']);
  assert.deepEqual(workflowOrder(list, 'unrun-b').map((x) => x.id), ['unrun-b', 'mine', 'bug-fix', 'older', 'unrun-a'], 'the one the guide follows leads, run or not');
});

// First-use clarity: things said once, never "unknown and unknown", and the scope of skills shown.
test('Test draft groups its reference results and says nothing it does not know', () => {
  assert.deepEqual(refGroups([{ task: 'a', status: 'ok', detail: '' }, { task: 'b', status: 'untested', detail: 'No reference fix to check.' }, { task: 'c', status: 'untested', detail: '' }, { task: 'd', status: 'failed', detail: 'hidden-tests: FAIL' }]),
    { ok: ['a'], failed: [{ task: 'd', detail: 'hidden-tests: FAIL' }], none: 2 });
});

test('only your skills show unless a kind of tool skill is turned on', () => {
  const at = (kind: 'user' | 'plugin' | 'system' | 'synced' | 'catalog') => ({ realPath: '/x', hash: 'h', modifiedAt: '', frontmatter: {}, lineage: 'l', installs: [{ path: '/x', agent: 'claude-code' as const, kind, via: 'folder' as const }] });
  const yours = { builtIn: undefined, copies: [at('user')] };
  const plugin = { builtIn: 'claude-code' as const, copies: [at('plugin')] };
  const synced = { builtIn: 'claude-code' as const, copies: [at('synced')] };
  assert.deepEqual(toolKindsOf(plugin), ['plugin']);
  assert.equal(shownSkill(yours, []), true, 'yours always shows');
  assert.equal(shownSkill(plugin, []), false, 'a plugin skill is hidden by default');
  assert.equal(shownSkill(synced, ['plugin']), false, 'only the kinds turned on');
  assert.equal(shownSkill(plugin, ['plugin']), true);
});

test('the loop stepper puts you on the first step not done', () => {
  const now = (s: ReturnType<typeof loopSteps>) => s.find((x) => x.state === 'now')?.id;
  assert.equal(now(loopSteps({ approved: false, runs: 0, changed: false })), 'eval');
  assert.equal(now(loopSteps({ approved: true, runs: 1, changed: false })), 'change');
  assert.equal(now(loopSteps({ approved: true, runs: 1, changed: true })), 'rerun', 'a skill changed since the run: run it again');
  assert.equal(now(loopSteps({ approved: true, runs: 2, changed: false })), 'compare');
  const answered = loopSteps({ approved: true, runs: 2, changed: false, answer: 'hurt' });
  assert.deepEqual(answered.map((x) => x.state), Array(7).fill('done'), 'compared: every step is done');
  assert.deepEqual([answered[6]?.short, answered[6]?.glyph], ['Worse', '▼'], 'the last step answers Better? with the verdict');
  assert.equal(loopSteps({ approved: true, runs: 2, changed: true, answer: 'hurt' })[6]?.short, 'Better?', 'a skill changed since: the old answer no longer stands');
});

test('the drafting pane folds three or more quiet tool calls into one line', async () => {
  const { foldToolRuns } = await import('../app/renderer/screens/evals/evals.logic.ts');
  const read = { role: 'tool' as const, kind: 'read', text: 'Read a' };
  const said = { role: 'assistant' as const, text: 'hi' };
  const ask = { role: 'tool' as const, kind: 'other', ask: 'question', text: 'Asked' };
  const folded = foldToolRuns([said, read, read, read, ask, read, read]);
  assert.deepEqual(folded.map((g) => ('run' in g ? g.label : 'one')), ['one', 'Read 3 files', 'one', 'one', 'one'], 'a question and short runs stay in view');
});
