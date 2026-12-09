// The sample home every recording runs on: the verify fixture (tests/fixture-home.ts, which the evals, the workflow
// map and the clash need) made to read like a real team's skills, plus skills in each agent's own folder: Claude Code,
// Codex, Cursor and Antigravity. Neutral names only: no real person, account, path or machine.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const fixture = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
// A seeded home is one Skiller hasn't used, so the first-launch tour would open over every flow. Flows start past it,
// as control-skiller's fixture does; VERIFY_TOUR=1 keeps it (journeys/onboarding.mjs drives the tour).
const pastTour = (home) => {
  if (process.env.VERIFY_TOUR !== '1') write(path.join(home, '.skiller/onboarding.json'), JSON.stringify({ version: 1, state: 'done', step: 'welcome' }));
};
const skill = (dir, name, description, body) => write(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: "${description}"\n---\n\n# ${name}\n\n${body.trim()}\n`);

/** Real-sounding descriptions and bodies for the fixture's skills; the lines the workflow map reads stay as they are. */
const DESCRIPTIONS = {
  'bald-mode': 'Routes a coding task to the right playbook (feature, bug fix, review) and keeps every worker on the same rules.',
  architect: 'Shape a change that crosses a module boundary before writing code: name the seam, the interface and the tests.',
  why: 'Dig through git history and old PRs to explain why code is the way it is before you change it.',
  deslop: 'Remove filler, dead code and needless comments from a diff before it is committed.',
  tdd: 'Red, green, refactor: write the failing test first, make it pass, then clean up.',
  'principle-laziness-protocol': 'Bias to deletion: the best change is the smallest one that solves the problem.',
  'grill-me': 'Interview the user one question at a time until a plan has no open questions.',
  orphan: 'Draft a weekly status update from merged PRs and closed tickets.',
};
const EXTRA_BODY = {
  architect: '\n\n## Steps\n\n1. Name the boundary the change crosses.\n2. Write the interface first, then the tests.\n3. Keep the diff small enough to review in one sitting.\n',
  why: '\n\n## Steps\n\n1. `git log -L` on the lines in question.\n2. Read the PR that introduced them.\n3. Summarise the reason in two sentences.\n',
  deslop: '\n\n## Checklist\n\n- No commented-out code.\n- No comments that restate the code.\n- No unused imports or helpers.\n',
  tdd: '\n\n## Loop\n\n1. Write one failing test that names the behaviour.\n2. Make it pass with the simplest code.\n3. Refactor with the tests green.\n',
  'grill-me': '\n\n## Rules\n\n- One question at a time.\n- Stop when every answer is concrete.\n',
  orphan: '\n\n## Steps\n\n1. List merged PRs since last Friday.\n2. Group them by theme.\n3. Write five bullet points, no more.\n',
};

/** Rewrites the description line (and adds a body) of the fixture skill at `file`, keeping everything the map reads. */
// Some installs are links to the stack's copy: polish each real file once.
let polished = new Set();
function polish(file, name) {
  if (!fs.existsSync(file) || polished.has(fs.realpathSync(file))) return;
  polished.add(fs.realpathSync(file));
  let text = fs.readFileSync(file, 'utf8');
  if (DESCRIPTIONS[name]) text = text.replace(/^description: ".*"$/m, `description: "${DESCRIPTIONS[name]}"`);
  if (EXTRA_BODY[name]) text = `${text.trimEnd()}${EXTRA_BODY[name]}`;
  fs.writeFileSync(file, text);
}

/**
 * The fixture home, polished, plus skills in each agent's own folder and a month of Claude Code and Codex sessions (so
 * Skills ranks by use: bald-mode 4×, architect 3×, tdd 2×, grill-me 1×). `home` must exist and be empty. `tour: true`
 * leaves the first-launch tour on.
 */
export function demoHome(home, { tour = false } = {}) {
  fixture.makeFixtureHome(home);
  polished = new Set();
  fixture.withFakeAgent(home, ['--delay-ms', '120']);
  fixture.withSessionLogs(home);
  if (!tour) pastTour(home);
  const stack = path.join(home, 'src/stack/skills');
  for (const name of Object.keys(DESCRIPTIONS)) {
    polish(path.join(stack, name, 'SKILL.md'), name);
    polish(path.join(home, '.agents/skills', name, 'SKILL.md'), name);
  }
  // The installer lock names a neutral public repo.
  const lock = path.join(home, '.agents/.skill-lock.json');
  write(lock, fs.readFileSync(lock, 'utf8').replaceAll('mattpocock/skills', 'example-org/skills'));
  // The two handoff skills: one name, two different jobs (the clash).
  polish(path.join(home, '.agents/skills/handoff/SKILL.md'), 'handoff');

  // Claude Code only: a skill kept in ~/.claude/skills (a real folder, not shared with the other agents).
  skill(path.join(home, '.claude/skills/incident-postmortem'), 'incident-postmortem', 'Write a blameless postmortem from an incident channel export: timeline, impact, root cause, actions.',
    '## Sections\n\n1. Summary\n2. Timeline (UTC)\n3. Impact\n4. Root cause\n5. Action items with owners\n');
  // Codex only.
  skill(path.join(home, '.codex/skills/commit-message'), 'commit-message', 'Write a conventional commit message from the staged diff.',
    '## Format\n\n`type(scope): summary` in under 72 characters, then a body that says why.\n');
  // Cursor only.
  skill(path.join(home, '.cursor/skills/react-component-review'), 'react-component-review', 'Review a React component for accessibility, state handling and render cost.',
    '## Look for\n\n- Labels on every control.\n- State that could be derived instead.\n- Effects that run on every render.\n');
  skill(path.join(home, '.cursor/skills/sql-migration-check'), 'sql-migration-check', 'Check a SQL migration for locks, missing indexes and irreversible steps before it ships.',
    '## Checks\n\n1. Does it lock a large table?\n2. Is there a down migration?\n3. Are new foreign keys indexed?\n');
  // Antigravity: two of yours, and one that ships with the IDE.
  skill(path.join(home, '.gemini/config/skills/api-docs-writer'), 'api-docs-writer', 'Write reference docs for an HTTP endpoint from its handler and tests.',
    '## Output\n\nMethod, path, parameters, an example request and response, and the errors it returns.\n');
  skill(path.join(home, '.gemini/config/skills/release-notes'), 'release-notes', 'Turn the merged PRs of a release into user-facing release notes.',
    '## Rules\n\n- Group by what users notice.\n- No internal ticket numbers.\n');
  skill(path.join(home, '.gemini/antigravity/builtin/skills/browser-use'), 'browser-use', 'Drive the built-in browser to check a page.', 'Ships with Antigravity.');
  return home;
}

/** An empty home: no agent folders at all, as on a new Mac. */
export function emptyHome(home) {
  for (const entry of fs.readdirSync(home)) fs.rmSync(path.join(home, entry), { recursive: true, force: true });
  // Skiller's own settings still name the scripted agent, so nothing real could ever run.
  fixture.withFakeAgent(home, ['--delay-ms', '120']);
  pastTour(home);
}

/** Replaces the fixture seed with the demo home. Use as a flow's `seed`. */
export function reseedDemo(home, options) {
  for (const entry of fs.readdirSync(home)) fs.rmSync(path.join(home, entry), { recursive: true, force: true });
  return demoHome(home, options);
}

export { fixture };
