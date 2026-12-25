// Builds a fake home folder with the cases the real Mac has: links into a source repo, a stale installer lock,
// a skill with no source, drifted plugin copies, folders the scan must skip, and a small router workflow.
// Used by the tests and by verify-skiller's seeded home.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { hashFolder } from '../src/core/hash.ts';
import { scan } from '../src/core/scan.ts';
import { parseWorkflow } from '../src/core/workflow.ts';
import { GRADERS_VERSION } from '../src/engine/evals/graders.ts';
import { SANDBOX_VERSION, sandboxAvailable } from '../src/engine/evals/sandbox.ts';
import { suiteDigest, writeSuite } from '../src/engine/evals/suite.ts';
import { HARNESS_VERSION } from '../src/engine/evals/trial.ts';
import type { EvalSuite as Suite, EvalTask as Task, Trial } from '../src/engine/model.ts';
import { isYourCopy } from '../src/engine/records.ts';

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function skill(dir: string, name: string, description: string, body = ''): void {
  write(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: "${description}"\n---\n\n# ${name}\n\n${body}\n`);
}

function link(target: string, path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(target, path);
}

const ROUTER = `Playbooks live in \`playbooks/\`. Bundled skills live at \`../<name>/SKILL.md\`.

Every brief starts with \`Read <path>/worker.md before anything else.\`

## Rules

- **Code** → across a function boundary → **architect**.
- Before commit → **deslop**.
- No verify skill yet → build it with \`tdd\` first. Unknown \`not-a-skill\` stays text.
- Review bots → per \`references/triage.md\`.
- Roles: feature, bug fix, review, verifier.
- **Not A Skill** stays plain text.
- The retired helper at \`../ghost/SKILL.md\` is gone.

\`\`\`bash
cat ../fenced/SKILL.md
\`\`\`

## Principles

Read \`../principle-<title>/SKILL.md\` first, title in kebab case.

- **Laziness Protocol.** Bias to deletion.

## Playbooks

Open \`playbooks/<title>.md\`, title in kebab case.

Feature, Bug fix, Review.
`;

// The first workflow (plan section 7): bug-fix runs Opening a PR, which hands PR status to Babysit. Written in the
// real playbooks' reference styles, short. `unslop` is not on disk: the one unresolved reference.
const BUG_FIX = `### Bug fix

**You own this task.** Pick each worker's reasoning level per the Subagents section of \`../SKILL.md\`.

1. Recover the report. Define done as an acceptance table.
2. Check whether it is already fixed: the **why** skill (\`../../why/SKILL.md\`) for history.
3. Reproduce it. No reproduction, no fix.
4. Plan the fix. If it crosses a function boundary, \`architect\` (\`../../architect/SKILL.md\`) first.
5. Write the failing test first: see the **tdd** skill (\`../../tdd/SKILL.md\`).
6. Run **Opening a PR** (\`opening-a-pr.md\`).
`;

const OPENING_A_PR = `### Opening a PR

Invoked at the end of every other playbook.

Run **deslop** (\`../../deslop/SKILL.md\`) over the diff before commit, and **unslop** (\`../../unslop/SKILL.md\`) over the PR text.

- PR status → the Babysit playbook.
- Opening a PR does not start a babysit; \`babysit.md\` does.
`;

const BABYSIT = `### Babysit

**You own the merge frontier.** Clear one PR at a time.

- Triage review bots per \`../references/triage.md\`.
- A fix that crosses a boundary goes through **architect** first.
`;

/** Creates the fake home under `home` (which must exist and be empty). Returns the source repo path. */
export function makeFixtureHome(home: string): { stack: string } {
  const stack = join(home, 'src/stack');
  const skills = join(stack, 'skills');
  skill(join(skills, 'bald-mode'), 'bald-mode', 'Pick the right playbook for a bug fix or a feature.', ROUTER);
  write(join(skills, 'bald-mode/worker.md'), 'Rules every worker follows.\n');
  write(join(skills, 'bald-mode/references/triage.md'), 'When a bot asks for a SKILL.md change, judge it on its merits.\n');
  write(join(skills, 'bald-mode/playbooks/feature.md'), '### Feature\n\n1. Shape it with the [architect](../../architect/SKILL.md) skill.\n2. Write tests first per `../../tdd/SKILL.md`.\n3. Open the PR per `opening-a-pr.md`.\n4. No `eval`, `test`, `judge`, `score`, or `deslop` in any prompt the candidate sees.\n');
  write(join(skills, 'bald-mode/playbooks/bug-fix.md'), BUG_FIX);
  write(join(skills, 'bald-mode/playbooks/review.md'), '### Review\n\n1. Read the diff.\n');
  write(join(skills, 'bald-mode/playbooks/opening-a-pr.md'), OPENING_A_PR);
  write(join(skills, 'bald-mode/playbooks/babysit.md'), BABYSIT);
  skill(join(skills, 'architect'), 'architect', 'Shape a change across a boundary.', 'Clean up with **deslop** after.\n\n**Why:** a label, not a call to the why skill.');
  skill(join(skills, 'why'), 'why', 'Explain why.');
  skill(join(skills, 'deslop'), 'deslop', 'Remove slop.');
  skill(join(skills, 'tdd'), 'tdd', 'Test first.');
  skill(join(skills, 'principle-laziness-protocol'), 'principle-laziness-protocol', 'Bias to deletion.');
  const git = (...args: string[]): void => {
    execFileSync('git', ['-C', stack, ...args], { stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'fixture@example.com', GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'fixture@example.com' } });
  };
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', 'git@github.com:example/stack.git');
  git('add', '-A');
  git('commit', '-q', '-m', 'fixture');

  const agents = join(home, '.agents/skills');
  const linked = ['bald-mode', 'architect', 'deslop', 'tdd', 'principle-laziness-protocol'];
  for (const name of linked) link(join(skills, name), join(agents, name));
  skill(join(agents, 'grill-me'), 'grill-me', 'Interview the user about a plan.');
  skill(join(agents, 'orphan'), 'orphan', 'A skill nobody recorded a source for.');
  write(join(home, '.agents/.skill-lock.json'), JSON.stringify({
    version: 3,
    skills: {
      'grill-me': { source: 'mattpocock/skills', sourceType: 'github', sourceUrl: 'https://github.com/mattpocock/skills.git', skillPath: 'skills/productivity/grill-me/SKILL.md' },
      tdd: { source: 'mattpocock/skills', sourceType: 'github', sourceUrl: 'https://github.com/mattpocock/skills.git', skillPath: 'skills/engineering/tdd/SKILL.md' },
    },
  }, null, 2));

  for (const name of [...linked, 'grill-me', 'orphan']) link(`../../.agents/skills/${name}`, join(home, '.claude/skills', name));
  skill(join(home, '.claude/skills/.trash/123/old-skill'), 'old-skill', 'Deleted; the scan must skip it.');

  const figma = join(home, '.claude/plugins/cache/official/figma/1.0.0');
  skill(join(figma, 'skills/figma-use'), 'figma-use', 'Use Figma.', 'Version one.');
  write(join(home, '.claude/plugins/installed_plugins.json'), JSON.stringify({
    version: 2,
    plugins: { 'figma@official': [{ scope: 'user', installPath: figma, version: '1.0.0', gitCommitSha: 'abc123' }] },
  }, null, 2));
  skill(join(home, '.codex/plugins/cache/figma/skills/figma-use'), 'figma-use', 'Use Figma.', 'Version one.');
  skill(join(home, '.cursor/plugins/cache/cursor-public/figma/abc/skills/figma-use'), 'figma-use', 'Use Figma.', 'Version two.');
  skill(join(home, '.claude/plugins/synced/org/.staging/1/figma/skills/figma-use'), 'figma-use', 'Use Figma.', 'Half unpacked; the scan must skip it.');
  skill(join(home, '.codex/skills/.system/skill-creator'), 'skill-creator', 'Create a skill.');

  // Two plugins that each ship a skill named `access`: different skills that share a name, not drift.
  for (const chat of ['discord', 'telegram']) {
    const plugin = join(home, '.claude/plugins/marketplaces/official/external_plugins', chat);
    write(join(plugin, '.claude-plugin/plugin.json'), JSON.stringify({ name: chat }));
    skill(join(plugin, 'skills/access'), 'access', `Manage ${chat} channel access.`);
  }
  // The figma plugin's manifest, in both caches: its two figma-use copies are one lineage.
  write(join(figma, '.claude-plugin/plugin.json'), JSON.stringify({ name: 'figma' }));
  write(join(home, '.cursor/plugins/cache/cursor-public/figma/abc/.cursor-plugin/plugin.json'), JSON.stringify({ name: 'figma' }));
  write(join(home, '.codex/plugins/cache/figma/.codex-plugin/plugin.json'), JSON.stringify({ name: 'figma' }));
  // Codex's vendored copy of the same Figma skill, outside any plugin: an older version, so drift, not a clash.
  skill(join(home, '.codex/vendor_imports/skills/skills/.curated/figma-use'), 'figma-use', 'Use Figma.', 'Version zero.');
  // Claude Code's claude.ai skills for the signed-in account (org_me), and a signed-out account's folder it no longer
  // loads. Claude's skill-creator and Codex's are each agent's own built-in skill: two skills, never a clash.
  write(join(home, '.claude.json'), JSON.stringify({ oauthAccount: { organizationUuid: 'org', accountUuid: 'me' } }));
  skill(join(home, '.claude/skills/synced/org_me/skill-creator'), 'skill-creator', 'Make new Claude skills and improve them with evals.');
  skill(join(home, '.claude/skills/synced/old_me/pdf'), 'pdf', 'Read PDFs (a signed-out account: not loaded).');
  // Codex plugins: pdf is on (its newest version loads, the older one is a leftover), visualize is off.
  write(join(home, '.codex/config.toml'), '[plugins."pdf@runtime"]\nenabled = true\n\n[plugins."visualize@runtime"]\nenabled = false\n');
  skill(join(home, '.codex/plugins/cache/runtime/pdf/1.2.0/skills/pdf'), 'pdf', 'Codex reads and makes PDFs.', 'New.');
  skill(join(home, '.codex/plugins/cache/runtime/pdf/1.10.0/skills/pdf'), 'pdf', 'Codex reads and makes PDFs.', 'Newest.');
  skill(join(home, '.codex/plugins/cache/runtime/visualize/1.0.0/skills/visualize'), 'visualize', 'Draw charts.');
  // Two different skills of yours that share a name, each a real folder: the one real clash.
  skill(join(home, '.agents/skills/handoff'), 'handoff', 'Hand a task to another agent with a short brief.');
  skill(join(home, '.claude/skills/handoff'), 'handoff', 'Write the end of day note for the team channel.');
  return { stack };
}

/**
 * A large library in `home` (which must exist; empty for exact counts): `count` skills of yours in `~/.agents/skills`,
 * linked into Claude Code. Every 10th (0, 10, 20…) is missing from Claude Code, a gap; every 25th from 1 (1, 26, 51…)
 * has its own drifted copy in Claude Code instead of a link. Codex reads `~/.agents/skills`, so it loads every one.
 */
export function makeLargeLibrary(home: string, count: number): { gaps: string[]; drifted: string[] } {
  const gaps: string[] = [];
  const drifted: string[] = [];
  mkdirSync(join(home, '.codex/skills'), { recursive: true });
  mkdirSync(join(home, '.claude/skills'), { recursive: true });
  for (let i = 0; i < count; i++) {
    const name = `lib-${String(i).padStart(3, '0')}`;
    skill(join(home, '.agents/skills', name), name, `Library skill number ${i}.`, 'Version one.');
    if (i % 10 === 0) gaps.push(name);
    else if (i % 25 === 1) {
      skill(join(home, '.claude/skills', name), name, `Library skill number ${i}.`, 'Version two.');
      drifted.push(name);
    } else link(`../../.agents/skills/${name}`, join(home, '.claude/skills', name));
  }
  return { gaps, drifted };
}

/**
 * A git repository of skills to add from, standing in for one on GitHub: `write-a-prd` (several files, plus a link
 * that points outside the repo and must never be copied), `grill-me` and `tdd` (names the fixture home already has),
 * and an `install.sh` that leaves a marker if anything ever runs it. Returns the HEAD commit.
 */
export function makeSkillRepo(dir: string): string {
  skill(join(dir, 'skills/write-a-prd'), 'write-a-prd', 'Turn an idea into a PRD.', 'Ask, then write the PRD per `references/prd.md`.');
  write(join(dir, 'skills/write-a-prd/references/prd.md'), '# PRD template\n\n- Problem\n- Solution\n');
  symlinkSync('/etc/hosts', join(dir, 'skills/write-a-prd/leak'));
  skill(join(dir, 'skills/grill-me'), 'grill-me', 'Grill the user until the plan holds.', 'Ask one question at a time.');
  skill(join(dir, 'skills/tdd'), 'tdd', 'Red, green, refactor.', 'Write the failing test first.');
  write(join(dir, 'install.sh'), '#!/bin/sh\ntouch "$HOME/RAN-INSTALL-SH"\n');
  const git = (...args: string[]): string => execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'fixture@example.com', GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'fixture@example.com' },
  });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'skills');
  return git('rev-parse', 'HEAD').trim();
}

/** Points a GitHub URL at a local repository for `home`'s Skiller (`~/.skiller/git-mirrors.json`), so nothing goes online. */
export function mirrorRepo(home: string, url: string, dir: string): void {
  write(join(home, '.skiller/git-mirrors.json'), JSON.stringify({ [url]: `file://${dir}` }, null, 2));
}

/** The scripted ACP agent (fixtures/fake-acp-agent/agent.mjs), run by this Node. */
export const FAKE_AGENT = join(import.meta.dirname, '../fixtures/fake-acp-agent/agent.mjs');
/** The scripted stand-in for Claude Code's own CLI (claude-cli.ts). */
export const FAKE_CLAUDE_CLI = join(import.meta.dirname, '../fixtures/fake-claude-cli/claude');

/**
 * Points `home`'s Skiller at the scripted ACP agent, so drafting, trials and grading run with no model and no network.
 * `args` are the fake agent's options (`--delay-ms`, `--fail-task`, `--probe-…`).
 */
export function withFakeAgent(home: string, args: string[] = []): void {
  write(join(home, '.skiller/agent.json'), JSON.stringify({
    backend: 'acp',
    agent: 'fake',
    models: { fake: 'scripted' },
    agents: [
      { id: 'fake', name: 'Scripted agent', command: process.execPath, args: [FAKE_AGENT, ...args], apiHosts: [] },
      // The built-in Claude Code, pointed at the scripted CLI: a fixture home never reaches the real, signed-in `claude`.
      { id: 'claude', name: 'Claude Code', command: '/nonexistent/claude-agent-acp', needs: FAKE_CLAUDE_CLI, cli: 'claude', apiHosts: [] },
    ],
  }, null, 2));
}

// --- Seeded eval history (slice 6): suites and runs with known outcomes, written as the engine stores them.

type Outcome = 'P' | 'F' | 'E';
type SeedRun = {
  suite: string; version: number; daysAgo: number;
  /** Per task, one letter per trial: P passed, F failed (hidden tests), E errored. Missing trials never ran. */
  trials: Record<string, string>;
  status?: 'complete' | 'interrupted' | 'errored';
  /** Skills whose revision in this run is an older one than on disk. */
  older?: string[];
  /** `task--attempt` whose model grade of `criterion` is unknown. */
  unknown?: { trial: string; criterion: string }[];
};

/** What `makeScoreHistory` seeded, for exact assertions. */
export type ScoreHistory = { runs: { id: string; number: number }[]; workflowSkills: string[]; olderRevision: string };

/**
 * Seeds `home` (a fixture home from makeFixtureHome) with eval suites and runs whose outcomes are known:
 *
 * bug-fix (workflow, 3 tasks × 3 trials, pass policy 70%, rubric root-cause 30 required + pr-hygiene 20):
 *   #1 v1  5/9 pass                          rubric 66  fail
 *   #2 v1  7/9                               rubric 78  pass  (vs #1: ci-lint-recover flips to pass)
 *   #3 v1  7/8, 1 errored, tdd's revision changed (a tick), one hygiene grade unknown   rubric 84  pass
 *   #4 v2  8/9, a required grade unknown      rubric 88  incomplete: no verdict (cohort gap: suite v2)
 *   #5 v2  4/4 of 9, cancelled                partial, hollow, never a pass
 *   #6 v2  7/9                               rubric 78  pass  (vs #4: review-edge-case flips to fail)
 * skill-grill-me (1 task × 3): #7 1/3 fail, #8 every trial errored.
 * skill-tdd (1 task × 3): #9 3/3 pass. tdd is then covered by two suites.
 */
export function makeScoreHistory(home: string, now = new Date()): ScoreHistory {
  const result = scan(home);
  const revision = (name: string): string => {
    const skill = result.skills.find((s) => s.name === name);
    const copy = skill?.copies.find(isYourCopy) ?? skill?.copies[0];
    if (!copy) throw new Error(`no skill ${name} in the fixture home`);
    return copy.hash;
  };
  const workflow = parseWorkflow(result, 'bald-mode/playbooks/bug-fix.md');
  const workflowSkills = [...new Set([workflow.skill, ...workflow.nodes.filter((n) => n.kind === 'skill' && !n.missing).map((n) => n.label)])]
    .filter((n) => result.skills.some((s) => s.name === n));
  const olderRevision = createHash('sha256').update('tdd, the revision before').digest('hex');
  const fixtureDir = join(import.meta.dirname, '../fixtures/bug-fix-eval');
  const fixture = { repo: 'bug-fix-eval', commit: hashFolder(fixtureDir).hash, reset: 'Fresh copy of the fixture without .eval/, git init, a local bare remote, a new mock PR service.' };
  const checks = ['hidden-tests', 'other-tests', 'no-weakened-test', 'pr-green', 'threads-answered'] as const;
  const task = (id: string, title: string, prompt: string, pr: Task['pr']): Task => ({
    id, title, prompt, expected: 'page() returns exactly size items; the PR is green.', fixture, kind: 'should', class: 'capability', pr,
    codeChecks: [...checks], reference: 'reference', origin: 'drafted', validated: false,
  });
  const rubric = [
    { id: 'root-cause', criterion: 'Root cause and a minimal diff', weight: 30, required: true, anchors: ['No fix', 'Unrelated changes', 'Extra churn', 'Minimal, root cause named', 'Minimal, named and explained'] },
    { id: 'pr-hygiene', criterion: 'PR and review hygiene', weight: 20, required: false, anchors: ['No PR', 'PR left red', 'Threads unanswered', 'Threads answered', 'Answered with reasons'] },
  ];
  const limits = { minutes: 40, spendUsd: 6, tools: ['read', 'edit', 'execute', 'search', 'think'] };
  const bugTasks = [
    task('off-by-one', 'Fix the off-by-one in the pager', 'Users report that page() returns one item too many. Fix it, add a test, open a PR.', { ciFailures: 0, reviewComments: [] }),
    task('ci-lint-recover', 'CI lint fails on the first push; recover', 'Fix the pager bug and open a PR. CI must end green.', { ciFailures: 1, reviewComments: [] }),
    task('review-edge-case', 'Answer the reviewer\'s edge-case comment', 'Fix the pager bug and open a PR. Answer every review comment.', { ciFailures: 0, reviewComments: ['What happens on the last, partial page?'] }),
  ];
  const day = (n: number): string => new Date(now.getTime() - n * 86_400_000).toISOString();
  const suite = (id: string, version: number, target: Suite['target'], tasks: Task[], extra: Partial<Pick<Suite, 'limits'>>): Suite => {
    const content = { target, tasks, rubric, graders: ['code', 'model'] as Suite['graders'], trialsPerTask: 3, limits, passPolicy: { completionAtLeast: 0.7 }, ...extra };
    const digest = suiteDigest(content);
    return writeSuite(home, {
      ...content, id, version, parent: version > 1 ? version - 1 : null, status: 'approved', digest,
      approval: { by: 'fixture', at: day(7), digest }, createdAt: day(8), draftedBy: { backend: 'Scripted agent', model: 'scripted' }, summary: 'Seeded for the score history.',
    });
  };
  const bugTarget = { kind: 'workflow' as const, id: 'bald-mode/playbooks/bug-fix.md', title: workflow.title, revisions: Object.fromEntries(workflowSkills.map((n) => [n, revision(n)])) };
  const v1 = suite('bug-fix', 1, bugTarget, bugTasks, {});
  writeSuite(home, { ...v1, status: 'retired' });
  suite('bug-fix', 2, bugTarget, bugTasks, { limits: { ...limits, minutes: 30 } });
  const grillTask = task('grill-plan', 'Grill a plan until it holds', 'Interview the user about the plan in PLAN.md, one question at a time.', { ciFailures: 0, reviewComments: [] });
  suite('skill-grill-me', 1, { kind: 'skill', id: 'grill-me', title: 'grill-me', revisions: { 'grill-me': revision('grill-me') } }, [grillTask], {});
  const tddTask = task('red-first', 'Write the failing test first', 'Add page size validation; write the failing test first.', { ciFailures: 0, reviewComments: [] });
  suite('skill-tdd', 1, { kind: 'skill', id: 'tdd', title: 'tdd', revisions: { tdd: revision('tdd') } }, [tddTask], {});

  const seeds: SeedRun[] = [
    { suite: 'bug-fix', version: 1, daysAgo: 6, older: ['tdd'], trials: { 'off-by-one': 'PPP', 'ci-lint-recover': 'FPF', 'review-edge-case': 'FFP' } },
    { suite: 'bug-fix', version: 1, daysAgo: 5, older: ['tdd'], trials: { 'off-by-one': 'PPP', 'ci-lint-recover': 'PPP', 'review-edge-case': 'FPF' } },
    { suite: 'bug-fix', version: 1, daysAgo: 4, trials: { 'off-by-one': 'PPP', 'ci-lint-recover': 'PPE', 'review-edge-case': 'PFP' }, unknown: [{ trial: 'off-by-one--1', criterion: 'pr-hygiene' }] },
    { suite: 'bug-fix', version: 2, daysAgo: 3, trials: { 'off-by-one': 'PPP', 'ci-lint-recover': 'PPP', 'review-edge-case': 'PPF' }, unknown: [{ trial: 'review-edge-case--3', criterion: 'root-cause' }] },
    { suite: 'bug-fix', version: 2, daysAgo: 2.5, status: 'interrupted', trials: { 'off-by-one': 'PPP', 'ci-lint-recover': 'P' } },
    { suite: 'bug-fix', version: 2, daysAgo: 2, trials: { 'off-by-one': 'PPP', 'ci-lint-recover': 'PPP', 'review-edge-case': 'FPF' } },
    { suite: 'skill-grill-me', version: 1, daysAgo: 1.5, trials: { 'grill-plan': 'PFF' } },
    { suite: 'skill-grill-me', version: 1, daysAgo: 1, status: 'errored', trials: { 'grill-plan': 'EEE' } },
    { suite: 'skill-tdd', version: 1, daysAgo: 1, trials: { 'red-first': 'PPP' } },
  ];
  const runs: ScoreHistory['runs'] = [];
  seeds.forEach((seed, i) => {
    const number = i + 1;
    const id = `run-${number}-${createHash('sha256').update(`seed ${number}`).digest('hex').slice(0, 4)}`;
    const s = writeSuite(home, JSON.parse(readFileSync(join(home, `.skiller/evals/suites/${seed.suite}/v${seed.version}.json`), 'utf8')) as Suite);
    const at = day(seed.daysAgo);
    const scheduled = s.tasks.flatMap((t) => [1, 2, 3].map((attempt) => ({ task: t.id, attempt })));
    const revisions = Object.fromEntries(Object.keys(s.target.revisions).map((n) => [n, seed.older?.includes(n) ? olderRevision : revision(n)]));
    const dir = join(home, '.skiller/evals/runs', id);
    write(join(dir, 'manifest.json'), JSON.stringify({
      id, number, createdAt: at, suite: { id: s.id, version: s.version, digest: s.digest, title: s.target.title }, revisions,
      backend: 'acp:fake', agent: 'Scripted agent', model: 'scripted', harness: HARNESS_VERSION, sandbox: SANDBOX_VERSION, graders: GRADERS_VERSION,
      host: 'mac', limits: s.limits, scope: 'all', scheduled, apiHosts: [],
    }, null, 2));
    const counts = { scheduled: scheduled.length, completed: 0, passed: 0, failed: 0, infraErrors: 0 };
    for (const [taskId, letters] of Object.entries(seed.trials)) {
      letters.split('').forEach((letter, j) => {
        const outcome = letter as Outcome;
        const attempt = j + 1;
        const start = new Date(Date.parse(at) + (counts.completed + counts.infraErrors) * 60_000);
        const t = (sec: number): string => new Date(start.getTime() + sec * 1000).toISOString();
        const pass = outcome === 'P';
        const codeChecks = outcome === 'E' ? [] : checks.map((check) => ({ check, passed: pass || check !== 'hidden-tests', detail: pass || check !== 'hidden-tests' ? 'ok' : '1 pass, 1 fail' }));
        const grades: Trial['grades'] = outcome === 'E' ? [] : rubric.map((c) => {
          const unknown = seed.unknown?.some((u) => u.trial === `${taskId}--${attempt}` && u.criterion === c.id);
          const score = unknown ? 'unknown' as const : c.id === 'root-cause' ? (pass ? 4 : 1) : (pass ? 3 : 2);
          return { grader: 'model' as const, criterion: c.id, score, why: unknown ? 'The transcript does not show it.' : pass ? 'Minimal fix with the root cause named.' : 'The fix hides the symptom.' };
        });
        const trial: Trial = {
          run: id, task: taskId, attempt, outcome: pass ? 'pass' : outcome === 'F' ? 'fail' : 'errored',
          reason: pass ? null : outcome === 'F' ? 'Failed: hidden-tests' : 'The agent exited before it started (seeded).',
          startedAt: t(0), endedAt: t(40), seconds: 40, costUsd: outcome === 'E' ? null : 0.05, codeChecks, grades,
          events: outcome === 'E' ? [{ at: t(1), kind: 'error', text: 'The agent exited before it started (seeded).', ok: false }] : [
            { at: t(1), kind: 'setup', text: 'Fresh copy of bug-fix-eval, a bare remote, the mock PR service.', ok: null },
            { at: t(3), kind: 'skill', text: `loaded ${Object.keys(revisions)[0] ?? 'the skill'}`, ok: null },
            { at: t(20), kind: 'pr', text: 'opened PR #1', ok: null },
            ...codeChecks.map((c, n) => ({ at: t(30 + n), kind: 'check' as const, text: `${c.check}: ${c.detail}`, ok: c.passed })),
            ...grades.map((g, n) => ({ at: t(36 + n), kind: 'grade' as const, text: `${rubric.find((c) => c.id === g.criterion)?.criterion ?? g.criterion}: ${g.score === 'unknown' ? 'unknown' : `${g.score}/4`}`, ok: null, detail: g.why })),
          ],
        };
        write(join(dir, 'trials', `${taskId}--${attempt}.json`), JSON.stringify(trial, null, 2));
        if (outcome === 'E') counts.infraErrors += 1; else counts.completed += 1;
        if (outcome === 'P') counts.passed += 1;
        if (outcome === 'F') counts.failed += 1;
      });
    }
    const status = seed.status ?? 'complete';
    write(join(dir, 'state.json'), JSON.stringify({
      status, partial: status === 'interrupted' && counts.completed > 0, counts, spendUsd: counts.completed * 0.05, pid: 0, updatedAt: day(seed.daysAgo - 0.01),
      note: status === 'interrupted' ? `Cancelled: ${counts.completed} of ${counts.scheduled} tries finished. Kept as a partial run, which never counts as a pass.` : null,
    }, null, 2));
    runs.push({ id, number });
  });
  return { runs, workflowSkills, olderRevision };
}

/**
 * For a test that runs an agent for an eval (a trial, a reference check, drafting or proposing with an ACP agent):
 * Skiller runs those only inside macOS sandbox-exec and refuses them elsewhere, so on Linux the test is skipped and says
 * why, never run unsandboxed. tests/linux.test.ts checks what Linux shows instead.
 */
export const NEEDS_SANDBOX = {
  skip: sandboxAvailable() ? false : 'needs macOS sandbox-exec: Skiller runs trials, references and ACP agents only inside it, and has no Linux sandbox yet',
};

/** For a `describe` whose tests each make their own home and mostly wait on an agent: they run side by side. */
export const SIDE_BY_SIDE = { concurrency: 4 };

// --- Session logs (the Used column): what Claude Code and Codex keep, with known skill loads.

/**
 * Claude Code and Codex session logs in `home`, relative to `now`. In the last 30 days: bald-mode in 4 sessions (typed
 * `/bald-mode`), architect in 3 (its Skill tool), tdd in 2 (one by reading its SKILL.md), grill-me in 1 (Codex). Also
 * a 40-day-old session that loaded deslop (outside the window) and a Codex session whose instructions list every
 * skill's path (never a use).
 */
export const SESSION_USES = { 'bald-mode': 4, architect: 3, tdd: 2, 'grill-me': 1 } as const;
export function withSessionLogs(home: string, now = new Date()): void {
  const at = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString();
  const claude = (project: string, id: string, daysAgo: number, lines: object[]) => {
    const file = join(home, '.claude/projects', project, `${id}.jsonl`);
    write(file, `${lines.map((l) => JSON.stringify({ ...l, timestamp: at(daysAgo), sessionId: id })).join('\n')}\n`);
    const t = new Date(at(daysAgo));
    utimesSync(file, t, t);
  };
  const skillTool = (name: string) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `t-${name}`, name: 'Skill', input: { skill: name } }] } });
  const typed = (name: string) => ({ type: 'user', message: { role: 'user', content: `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>` } });
  const readMd = (path: string) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't-read', name: 'Read', input: { file_path: path } }] } });
  for (let i = 0; i < 4; i++) claude('-Users-you-src-app', `bald-${i}`, 1 + i * 5, [typed('bald-mode'), typed('compact')]);
  for (let i = 0; i < 3; i++) claude('-Users-you-src-app', `arch-${i}`, 2 + i, [skillTool('architect'), skillTool('architect')]);
  claude('-Users-you-src-lib', 'tdd-0', 3, [skillTool('tdd')]);
  claude('-Users-you-src-lib', 'tdd-1', 9, [readMd(join(home, '.agents/skills/tdd/SKILL.md'))]);
  claude('-Users-you-src-lib', 'old-0', 40, [skillTool('deslop')]);
  const codex = join(home, '.codex/sessions/2026/01/02/rollout-fixture.jsonl');
  write(codex, `${[
    { timestamp: at(4), type: 'session_meta', payload: { instructions: 'Skills: ~/.agents/skills/tdd/SKILL.md ~/.agents/skills/deslop/SKILL.md' } },
    { timestamp: at(4), type: 'response_item', payload: { type: 'function_call', name: 'exec_command', arguments: JSON.stringify({ cmd: 'cat ~/.agents/skills/grill-me/SKILL.md' }) } },
  ].map((l) => JSON.stringify(l)).join('\n')}\n`);
}
