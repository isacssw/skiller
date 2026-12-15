// The renderer's pure logic: the update row, the drift diff, the workflow map layout, ⌘K and the Overview's links.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import type { AppRelease, AppUpdatePhase, AppUpdateView } from '../src/app-updates.ts';
import type { ActionView, PlannedOp } from '../src/engine/types.ts';
import { diffCount, diffLines, diffParts } from '../app/renderer/ui/diff.logic.ts';
import { approveBlock, canApprove, latestStep, proposalBusy, proposalLine, skillRoles, workingSince, skillPickerRows, BACK_TO_RESULT } from '../app/renderer/ui/edit-proposal.logic.ts';
import { inboxBadge, inboxWords } from '../app/renderer/shell/inbox.logic.ts';
import { reviewLine, sentText, versionBy } from '../app/renderer/ui/proposal.logic.ts';
import { actionLine, groupByTarget, opLine } from '../app/renderer/ui/plan.logic.ts';
import { agentsCell, blurb, loadedBy, quietColumns, failedTargets, skillCalls, skillChecks } from '../app/renderer/screens/skills/skills.logic.ts';
import { addPicks, defaultTicks, isSkillName } from '../app/renderer/shell/add.logic.ts';
import { JUMP_MAX, jumpGroups, jumpItems, jumpMatch, rankJump } from '../app/renderer/shell/quickjump.logic.ts';
import { placeForKey } from '../app/renderer/shell/nav.logic.ts';
import { elapsedWords } from '../app/renderer/ui/working.logic.ts';
import { updateRow } from '../app/renderer/shell/update.logic.ts';
import { connectProblem, teamTile } from '../app/renderer/shell/team.logic.ts';
import { missingWords } from '../app/renderer/screens/settings/settings.logic.ts';
import { inboxCounts, inboxEmpty, inboxSummary, inFilter, itemActions, itemMeta, itemSentence } from '../app/renderer/screens/inbox/inbox.logic.ts';
import { shareOff, teamActions, teamBadge, teamRowsFor } from '../app/renderer/screens/skills/team.logic.ts';
import { memberControls, SERVER_DOCS_URL, stoppable, teamStatusLine } from '../app/renderer/screens/settings/team-settings.logic.ts';
import { opensInBrowser } from '../src/links.ts';
import { agentLine, proposable, teamRunOff } from '../app/renderer/screens/evals/team-evals.logic.ts';
import type { Proposal, TeamSkill, TrialEvent } from '../src/engine/model.ts';
import type { EvalsView, InboxItem, TeamSkillRow, TeamView } from '../src/engine/types.ts';
import { shownSkill, toolKindsOf } from '../app/renderer/ui/tool-skills.logic.ts';
import { CELL, duration, failuresFirst, liveSteps, money, rowTrial, runCounts, runStatusWord, taskWhyLine } from '../app/renderer/screens/evals/evals.logic.ts';
import { markdownBlocks, skillDocument, splitFrontmatter } from '../app/renderer/ui/markdown.logic.ts';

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

test('diffLines prefix/suffix trimming matches full LCS across edge cases', () => {
  const refLcsLen = (a: string[], b: string[]) => {
    const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
      }
    }
    return dp[0]![0]!;
  };
  const cases: [string, string][] = [
    ['', ''],
    ['', 'a\nb'],
    ['a\nb', ''],
    ['a\nb\nc', 'a\nb\nc'],
    ['a\nb\nc', 'a\nB\nc'],
    ['a\nb\nc\nd', 'a\nb\nx\ny\nc\nd'],
    ['a\nb\nc\nd', 'a\nd'],
    ['a\na', 'a\nb\na'],
    ['a\nb\na', 'a\na'],
    ['a\nb\nb', 'a\nb'],
    ['b\na\nb', 'a\nb\nb'],
    ['p1\np2\nx\ny\ns1\ns2', 'p1\np2\ny\nz\ns1\ns2'],
  ];
  for (const [before, after] of cases) {
    const out = diffLines(before, after);
    const x = before === '' ? [] : before.split('\n');
    const y = after === '' ? [] : after.split('\n');
    assert.deepEqual(out.filter((l) => l.kind !== 'add').map((l) => l.text), x, `reconstructs before for ${JSON.stringify([before, after])}`);
    assert.deepEqual(out.filter((l) => l.kind !== 'del').map((l) => l.text), y, `reconstructs after for ${JSON.stringify([before, after])}`);
    assert.equal(out.filter((l) => l.kind === 'same').length, refLcsLen(x, y), `exact LCS length for ${JSON.stringify([before, after])}`);
  }
  // Trailing newline shared by before and an appended section: matches earlier blank line so unchanged lines still fold.
  const beforeDoc = '---\nname: architect\ndescription: "old"\n---\n\n# architect\n\nBody.\n\n**Why:** note.\n';
  const afterDoc = '---\nname: architect\ndescription: "new"\n---\n\n# architect\n\nBody.\n\n**Why:** note.\n\n## Checks\n\n- Check.\n';
  const docParts = diffParts(diffLines(beforeDoc, afterDoc), 3);
  assert.equal(docParts.some((p) => p.kind === 'folded'), true, 'unchanged middle lines stay folded when appending with trailing newline');
});

test('⌘K: the letters you typed are marked where the ranking found them, and results group places before skills', () => {
  assert.deepEqual(jumpMatch('tdd-helper', 'tdd'), [0, 3]);
  assert.deepEqual(jumpMatch('make-tdd', 'tdd'), [5, 8]);
  assert.deepEqual(jumpMatch('architect', 'chi'), [2, 5]);
  assert.equal(jumpMatch('architect', ''), null);
  assert.equal(jumpMatch('architect', 'zz'), null);
  const items = jumpItems(undefined).concat([{ id: 'skill:settle', kind: 'skill', label: 'settle', detail: 'Skill', target: { screen: 'skills' } }]);
  const groups = jumpGroups(rankJump(items, 'sett'));
  assert.deepEqual(groups.map((g) => [g.title, g.items.map((x) => [x.item.label, x.index])]), [['Go to', [['Settings', 0]]], ['Skills', [['settle', 1]]]]);
});

test('⌘1, ⌘2, ⌘, open the places; ⌘3 the Inbox only with a team', () => {
  assert.equal(placeForKey('1', false), 'skills');
  assert.equal(placeForKey('2', false), 'evals');
  assert.equal(placeForKey(',', false), 'settings');
  assert.equal(placeForKey('3', false), undefined);
  assert.equal(placeForKey('3', true), 'inbox');
  assert.equal(placeForKey('k', true), undefined);
});

test('the Working line says how long only past 3 s: 12s, 1m 05s, 1h 02m', () => {
  assert.equal(elapsedWords(2999), null);
  assert.equal(elapsedWords(12_400), '12s');
  assert.equal(elapsedWords(65_000), '1m 05s');
  assert.equal(elapsedWords(3_720_000), '1h 02m');
});

test('⌘K: screens with no query; then exact, prefix, word start, anywhere; capped', () => {
  const scan = { home: '/h', scannedAt: '', locations: [], skills: ['tdd', 'tdd-helper', 'make-tdd', 'grill-me'].map((name) => ({
    id: name, name, description: '', drift: false, clash: false,
    copies: [{ realPath: `/h/${name}`, hash: 'x', modifiedAt: '', frontmatter: {}, lineage: 'user', installs: [{ path: `/h/${name}`, agent: 'shared' as const, kind: 'user' as const, via: 'folder' as const }] }],
  })) };
  const items = jumpItems(scan);
  assert.deepEqual(rankJump(items, '').map((i) => i.label), ['Skills', 'Tests', 'Settings']);
  assert.deepEqual(rankJump(items, 'tdd').map((i) => i.id), ['skill:tdd', 'skill:tdd-helper', 'skill:make-tdd']);
  assert.deepEqual(rankJump(items, 'sett').map((i) => i.target), [{ screen: 'settings' }]);
  assert.deepEqual(rankJump(items, 'grill')[0]?.target, { screen: 'skills', focus: { label: 'grill-me', names: ['grill-me'], select: 'grill-me' } });
  assert.deepEqual(rankJump(items, 'tests').map((i) => i.target), [{ screen: 'evals' }]);
  assert.deepEqual(rankJump(items, 'inb'), []);
  assert.deepEqual(rankJump(jumpItems(scan, [], true), 'inb').map((i) => i.target), [{ screen: 'inbox' }]);
  assert.deepEqual(rankJump(items, 'map'), []);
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

test('the Inbox count in words: what waits, by kind, counting only what needs you', () => {
  const draft = (id: string): InboxItem => ({ kind: 'eval-draft', id, act: true, suiteId: id, title: id, version: 1, createdAt: '' });
  const proposal = (why: 'review' | 'changes-requested' | 'waiting', act: boolean): InboxItem => ({ kind: 'proposal', id: why, act, proposal: {} as Proposal, why });
  const drafts = { inbox: [draft('a')], count: 1 };
  assert.equal(inboxBadge(undefined), undefined);
  assert.equal(inboxBadge({ ...drafts, status: { state: 'unpaired' } }), undefined, 'a local draft alone never shows Inbox');
  const status = { state: 'offline', team: 'acme', member: { id: 'ana', name: 'Ana', role: 'owner' }, address: '', syncedAt: null, error: null } as const;
  assert.deepEqual(inboxBadge({ ...drafts, status }), { count: 1, words: '1 test draft to review' }, 'a paired team keeps its Inbox offline');
  assert.equal(inboxWords([draft('a'), draft('b')], 2), '2 test drafts to review');
  assert.equal(inboxWords([draft('a'), proposal('review', true), proposal('waiting', false), { kind: 'update', id: 'u', act: true, skill: 'tdd', from: 1, to: 2, edits: false }], 3),
    '1 test draft to review, 1 team proposal to review, 1 team update', 'yours waiting on someone else is not counted');
  assert.equal(inboxWords([proposal('changes-requested', true)], 1), '1 of yours sent back with changes');
  assert.equal(inboxWords(undefined, 2), '2 waiting in the Inbox', 'before the Inbox is read: the number');
});

test('a toast says what happened as a sentence', () => {
  const a = { title: "Apply the agent's edit to diagnosing-bugs", failed: 0 } as ActionView;
  assert.equal(actionLine(a), "Applied the agent's edit to diagnosing-bugs.");
  assert.equal(actionLine({ ...a, title: 'Save deslop' }), 'Saved deslop.');
  assert.equal(actionLine({ ...a, title: 'Undo: Save deslop' }), 'Undid “Save deslop”.');
  assert.equal(actionLine({ ...a, title: 'Link 3 skills into Codex' }), 'Linked 3 skills into Codex.');
  assert.equal(actionLine({ ...a, title: 'Sync missing: 3 links' }), 'Synced the missing 3 links.', 'an older action in History');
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

test('Add from GitHub ticks nothing in a repository of many (one alone is ticked); a name you already have installs only under a new name', () => {
  const found = (name: string, clash: boolean) => ({ name, description: 'd', path: name, skillMd: '', files: 1, links: 0, problem: null, clash: clash ? { source: 'mattpocock/skills', path: '~/x', skillMd: '' } : null });
  const f = { id: 'f', url: 'u', display: 'example/skills', commit: 'c', skills: [found('grill-me', true), found('write-a-prd', false)] };
  const ticks = defaultTicks(f);
  assert.deepEqual(ticks, { 'grill-me': { on: false, as: 'grill-me-skills' }, 'write-a-prd': { on: false, as: '' } });
  assert.deepEqual(addPicks(f, ticks), []);
  assert.deepEqual(defaultTicks({ ...f, skills: [found('write-a-prd', false)] }), { 'write-a-prd': { on: true, as: '' } }, 'a repository of one skill: that one');
  assert.deepEqual(addPicks(f, { ...ticks, 'write-a-prd': { on: true, as: '' } }), [{ name: 'write-a-prd' }]);
  assert.deepEqual(addPicks(f, { ...ticks, 'grill-me': { on: true, as: 'grill-harder' } }), [{ name: 'grill-me', as: 'grill-harder' }]);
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
  assert.equal(duration(65), '1m 05s', 'one format with the running clock');
  assert.equal(duration(90 * 60), '1h 30m');
});

test('a running try shows its newest steps, first line each; before the agent acts, its setup step, never a bare Starting', () => {
  const at = '2026-12-13T10:00:01.000Z';
  const ev = (kind: TrialEvent['kind'], text: string): TrialEvent => ({ at, kind, text, ok: null });
  assert.deepEqual(liveSteps([], null), []);
  assert.deepEqual(liveSteps([ev('setup', 'An empty folder'), ev('setup', 'Sandbox: writes only here')], null).map((r) => [r.kind, r.text]), [['setup', 'An empty folder']], 'only set up: the first setup step');
  const steps = liveSteps([
    ev('setup', 'An empty folder'),
    ev('skill', 'loaded grill-me'),
    ev('agent', '\nFollowing grill-me.\n1. Name the goal.'),
    ev('network', 'Refused a connection to x.com'),
  ], null);
  assert.deepEqual(steps.map((r) => r.text), ['loaded grill-me', 'Following grill-me.'], 'newest last, first line, no refused connection');
  assert.equal(liveSteps(['a', 'b', 'c', 'd'].map((t) => ev('tool', `Read ${t}`)), null).length, 3, 'the newest three');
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
  assert.equal(up.state === 'up' && teamTile({ ...up, state: 'mismatch' }, NOW).detail, 'other version', 'a version mismatch is not called offline');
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
  assert.equal(itemSentence(items[0]!), 'Ben suggested a change to review-guide.');
  assert.equal(itemSentence(items[1]!), 'Your suggestion for review-guide waits for an owner or admin.');
  assert.equal(itemSentence(items[2]!), 'Ben proposed a deep check for review-guide.');
  assert.equal(itemSentence(items[3]!), 'The team updated tdd to v3. You have v1, with your own edits.');
  assert.equal(itemSentence(items[4]!), 'Your agent wrote test tasks for bug-fix. Review them before you run the test.');
  assert.equal(itemSentence({ kind: 'proposal', id: 'p4', act: true, proposal: proposal({ kind: 'share', baseVersion: null, status: 'changes-requested', reviewerName: 'Ana' }), why: 'changes-requested' }),
    'Ana asked for changes to your share of review-guide.');
  assert.deepEqual(itemMeta(items[0]!), { kind: '#3 Suggestion', at: items[0]!.kind === 'proposal' ? items[0]!.proposal.createdAt : null });
  assert.deepEqual(itemMeta(items[3]!), { kind: 'Team update', at: null }, 'an update has no date to show');
  assert.deepEqual(itemMeta(items[4]!), { kind: 'Test draft', at: 'x' });
  assert.deepEqual(itemActions(items[0]!), ['approve', 'reject'], 'a teammate\'s proposal is reviewed on its row');
  assert.deepEqual(itemActions(items[1]!), [], 'waiting on someone else: nothing to do');
  assert.deepEqual(itemActions(items[3]!), [], 'an update opens from its row: no Open button that does the same');
  assert.deepEqual(itemActions(items[4]!), ['open-draft', 'discard-draft'], 'a draft: Open or Discard');
  assert.equal(inboxSummary(0), 'Test drafts and team changes that need your OK land here.');
  assert.equal(inboxSummary(1), '1 needs your OK · test drafts and team changes land here');
  assert.equal(inboxSummary(2), '2 need your OK · test drafts and team changes land here');
  assert.match(inboxEmpty(false).lines.join(' '), /Connect to a team in Settings/);
  assert.doesNotMatch(inboxEmpty(true).lines.join(' '), /Connect/, 'connected: no nudge to connect');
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
  const sub = teamView({ ...v, can: { ...can, allowEvals: 'acme\'s agent runs on a subscription login: only the owner runs team deep checks.' } });
  assert.match(memberControls(v.members[2]!, sub).evals ?? '', /only the owner runs team deep checks/);
  assert.equal(memberControls(v.members[2]!, teamView({ ...v, settings: { agentKind: 'api-key', agentLabel: 'pi', evalRunners: ['cal'] } })).allowed, true);
  assert.deepEqual(stoppable(teamView({ me: { id: 'ben', name: 'Ben', role: 'admin' }, skills: [row({ state: 'available' }, { sharedByYou: true }), row({ state: 'available' }, { name: 'tdd' })] })), ['review-guide']);
});

test('team evals: why Run is off, the agent line, and which suites can be proposed', () => {
  assert.equal(teamRunOff(teamView({ can: { ...can, runEvals: 'only the owner runs team deep checks' } })), 'only the owner runs team deep checks');
  assert.match(agentLine(teamView()), /subscription login \(Claude\): only the owner runs team deep checks/);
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

test('an edit the agent proposes: where it is, and when Approve is offered', () => {
  const agent = { label: 'T3 Code', model: null, status: 'running' as const, error: null, entries: [], live: null, waiting: [], costUsd: null, link: null };
  const diff = { path: 'SKILL.md', change: 'modified' as const, before: 'a', after: 'b', binary: false };
  const drafting = { status: 'drafting' as const, agent, error: null, stale: null, files: [] };
  assert.equal(proposalLine({ ...drafting, agent: { ...agent, label: 'Claude Code via T3 Code' } }), '', 'while it works, the working mark says who');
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

  // Approve and apply: why it can't be clicked yet, in words.
  assert.equal(approveBlock({ plan: undefined, error: undefined, busy: false }), 'Checking the skill on disk…');
  const plan = { ops: [{ kind: 'write-file' }] } as unknown as Parameters<typeof approveBlock>[0]['plan'];
  assert.equal(approveBlock({ plan, error: undefined, busy: false }), null, 'a plan that writes: click away');
  assert.equal(approveBlock({ plan: { ops: [{ kind: 'skip', reason: '' }] } as unknown as typeof plan, error: undefined, busy: false }), 'Nothing to write: the skill already has this edit.');
  assert.equal(approveBlock({ plan: undefined, error: 'The skill changed since; ask again.', busy: false }), null, 'an error says it instead');
});

// --- Workflows you build

test('View trial opens a task\'s first failed trial, else the first that ran; none while all wait', () => {
  const cells = (o: ('pass' | 'fail' | 'running' | 'queued' | 'errored')[]) => ({ cells: o.map((outcome, i) => ({ attempt: i + 1, outcome })) });
  assert.equal(rowTrial(cells(['pass', 'fail', 'fail'])), 2);
  assert.equal(rowTrial(cells(['pass', 'errored'])), 2);
  assert.equal(rowTrial(cells(['running', 'queued'])), 1);
  assert.equal(rowTrial(cells(['queued', 'queued'])), null);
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

test('the agent\'s Markdown: bold, inline code, lists and code blocks, as text only', () => {
  const blocks = markdownBlocks('I\'ve drafted **8 tasks** on `bug-fix-eval`.\n\n**The should cases:**\n- **Plain report:** a description.\n- Symptom only\n  wrapped `line`\n\n1. one\n2. two\n\n```\ncode <b>\n```');
  assert.deepEqual(blocks[0], { kind: 'paragraph', lines: [[{ kind: 'text', text: 'I\'ve drafted ' }, { kind: 'bold', text: '8 tasks' }, { kind: 'text', text: ' on ' }, { kind: 'code', text: 'bug-fix-eval' }, { kind: 'text', text: '.' }]] });
  assert.deepEqual(blocks[1], { kind: 'paragraph', lines: [[{ kind: 'bold', text: 'The should cases:' }]] });
  assert.deepEqual(blocks[2], { kind: 'list', ordered: false, items: [{ spans: [{ kind: 'bold', text: 'Plain report:' }, { kind: 'text', text: ' a description.' }], sub: [] }, { spans: [{ kind: 'text', text: 'Symptom only' }, { kind: 'text', text: ' ' }, { kind: 'text', text: 'wrapped ' }, { kind: 'code', text: 'line' }], sub: [] }] });
  assert.deepEqual(blocks[3], { kind: 'list', ordered: true, items: [{ spans: [{ kind: 'text', text: 'one' }], sub: [] }, { spans: [{ kind: 'text', text: 'two' }], sub: [] }] });
  assert.deepEqual(blocks[4], { kind: 'code', text: 'code <b>' });
  assert.deepEqual(markdownBlocks('snake_case_name and a*b*c stay text'), [{ kind: 'paragraph', lines: [[{ kind: 'text', text: 'snake_case_name and a*b*c stay text' }]] }]);
});

test('a SKILL.md splits into its frontmatter fields, name and description first, and the Markdown below', () => {
  const { frontmatter, body } = splitFrontmatter('---\nlicense: MIT\ndescription: "Turn an idea: into a PRD."\nname: write-a-prd\nwhen: >\n  folded\n  text\ntools:\n  - Read\n  - Bash\n---\n\n# Title\n');
  assert.deepEqual(frontmatter, [
    { key: 'name', value: 'write-a-prd' },
    { key: 'description', value: 'Turn an idea: into a PRD.' },
    { key: 'license', value: 'MIT' },
    { key: 'when', value: 'folded text' },
    { key: 'tools', value: 'Read, Bash' },
  ]);
  assert.equal(body, '\n# Title\n');
  assert.deepEqual(splitFrontmatter('# No frontmatter\n---\n'), { frontmatter: null, body: '# No frontmatter\n---\n' });
  assert.deepEqual(splitFrontmatter('---\nname: x---y\nnever closed\n'), { frontmatter: null, body: '---\nname: x---y\nnever closed\n' }, 'a --- inside a value does not close it');
  assert.deepEqual(splitFrontmatter('---\r\nname: x\r\n---\r\nbody').frontmatter, [{ key: 'name', value: 'x' }]);
});

test('a SKILL.md body: headings by level, nested and task lists, fenced code, quotes, tables and rules', () => {
  const md = [
    '# One', '## Two ##', '### Three', '#### Four', '',
    '- a', '  - a1', '    1. deep', '- [x] done', '- [ ] open', '',
    '3. three', '4. four', '',
    '```bash', 'echo "<b>hi</b>"', '  indented', '```', '',
    '> quoted **bold**', '> more', '',
    '| Key | Value |', '| :-- | --: |', '| `a` | [docs](https://example.com/x) |', '| b |', '',
    '---', '',
    'Text with <script>alert(1)</script> and ~~old~~.',
  ].join('\n');
  const { frontmatter, blocks } = skillDocument(md);
  assert.equal(frontmatter, null);
  assert.deepEqual(blocks.filter((b) => b.kind === 'heading').map((b) => b.kind === 'heading' && [b.level, b.text[0]?.text]), [[1, 'One'], [2, 'Two'], [3, 'Three'], [4, 'Four']]);
  assert.deepEqual(blocks[4], { kind: 'list', ordered: false, items: [
    { spans: [{ kind: 'text', text: 'a' }], sub: [{ kind: 'list', ordered: false, items: [
      { spans: [{ kind: 'text', text: 'a1' }], sub: [{ kind: 'list', ordered: true, items: [{ spans: [{ kind: 'text', text: 'deep' }], sub: [] }] }] },
    ] }] },
    { spans: [{ kind: 'text', text: 'done' }], task: true, sub: [] },
    { spans: [{ kind: 'text', text: 'open' }], task: false, sub: [] },
  ] });
  assert.deepEqual(blocks[5], { kind: 'list', ordered: true, start: 3, items: [{ spans: [{ kind: 'text', text: 'three' }], sub: [] }, { spans: [{ kind: 'text', text: 'four' }], sub: [] }] });
  assert.deepEqual(blocks[6], { kind: 'code', text: 'echo "<b>hi</b>"\n  indented', lang: 'bash' });
  assert.deepEqual(blocks[7], { kind: 'quote', blocks: [{ kind: 'paragraph', lines: [[{ kind: 'text', text: 'quoted ' }, { kind: 'bold', text: 'bold' }], [{ kind: 'text', text: 'more' }]] }] });
  assert.deepEqual(blocks[8], { kind: 'table', align: ['left', 'right'], head: [[{ kind: 'text', text: 'Key' }], [{ kind: 'text', text: 'Value' }]], rows: [
    [[{ kind: 'code', text: 'a' }], [{ kind: 'link', text: 'docs', href: 'https://example.com/x' }]],
    [[{ kind: 'text', text: 'b' }], []],
  ] });
  assert.deepEqual(blocks[9], { kind: 'rule' });
  assert.deepEqual(blocks[10], { kind: 'paragraph', lines: [[{ kind: 'text', text: 'Text with <script>alert(1)</script> and ' }, { kind: 'strike', text: 'old' }, { kind: 'text', text: '.' }]] }, 'HTML stays text');
  assert.equal(blocks.length, 11);
});

test('a list item\'s code fence and a blank line between items stay in the list', () => {
  const blocks = markdownBlocks('1. Run it:\n\n   ```\n   pnpm test\n   ```\n\n2. Read it.\nAfter.');
  assert.deepEqual(blocks, [
    { kind: 'list', ordered: true, items: [
      { spans: [{ kind: 'text', text: 'Run it:' }], sub: [{ kind: 'code', text: 'pnpm test' }] },
      { spans: [{ kind: 'text', text: 'Read it.' }], sub: [] },
    ] },
    { kind: 'paragraph', lines: [[{ kind: 'text', text: 'After.' }]] },
  ]);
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

test('the Ask dialog picks the skill from one list of rows, each with its role, the chosen one marked; a proposal from a run links back to it', () => {
  const rows = skillPickerRows(['bald-mode', 'tdd', 'grill-me'], [{ skill: 'bald-mode', role: 'Starts the workflow' }, { skill: 'tdd', role: 'Called in bug-fix: write the test' }], 'tdd');
  assert.deepEqual(rows, [
    { skill: 'bald-mode', role: 'Starts the workflow', chosen: false },
    { skill: 'tdd', role: 'Called in bug-fix: write the test', chosen: true },
    { skill: 'grill-me', role: '', chosen: false },
  ]);
  assert.equal(rows.filter((r) => r.chosen).length, 1, 'one chosen');
  assert.equal(BACK_TO_RESULT, '← Back to the result', 'no run number as a name');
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

test('Skill calls list names and marks missing skills', () => {
  assert.deepEqual(skillCalls(['architect', 'tdd'], ['unslop']), [{ name: 'architect', missing: false }, { name: 'tdd', missing: false }, { name: 'unslop', missing: true }]);
  assert.deepEqual(skillCalls([], ['unslop']), [{ name: 'unslop', missing: true }]);
  assert.deepEqual(skillCalls([], []), []);
});

test('Settings › Agent: a missing agent says nothing beside its badge; a missing adapter names the command', () => {
  assert.equal(missingWords('Skiller can\'t find `gemini`. Install it, or pick another agent.'), null);
  assert.equal(missingWords('Skiller can\'t find `codex-acp`, Codex\'s ACP adapter. Install it, or pick another agent.'), 'Needs `codex-acp`.');
  assert.equal(missingWords(null), null);
});
