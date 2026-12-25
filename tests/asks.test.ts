// Which words in a prompt ask for a skill: 48 that do and 71 that don't. No false alarm is allowed; some misses are.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askMatchers, findAsks } from '../src/engine/asks.ts';

const SKILLS = ['show-visually', 'grill-me', 'launch-video', 'council', 'why', 'access', 'docs', 'review', 'pdf', 'tdd', 'deslop', 'unslop', 'dataviz'];
const matchers = askMatchers(SKILLS);
const found = (text: string): string => findAsks(text, matchers).map((a) => a.skill).join(' ');

/** What is typed, then the skills it asks for. */
const ASKS: [string, string][] = [
  ['Use the pdf skill to read the invoice.', 'pdf'],
  ['use the skill council on this plan', 'council'],
  ['use skill grill-me', 'grill-me'],
  ['Please use the skill called launch-video.', 'launch-video'],
  ['use the tdd and council skills', 'tdd council'],
  ['Use the pdf, docs and review skills on it.', 'pdf docs review'],
  ['call the council skill', 'council'],
  ['Now call the grill-me skill on the plan.', 'grill-me'],
  ['You should use the council skill here.', 'council'],
  ['I would like you to use the review skill.', 'review'],
  ['I\'d like you to use the show-visually skill for this', 'show-visually'],
  ['We would like to use the council skill now.', 'council'],
  ['Use the show-visually skill to explain what happens when a job fails.', 'show-visually'],
  ['use the tdd skill to fix the crash when the file is empty', 'tdd'],
  ['Use the council skill to check if the plan holds.', 'council'],
  ['use tdd', 'tdd'],
  ['Fix the pager and use tdd.', 'tdd'],
  ['run deslop on this branch', 'deslop'],
  ['then run unslop on the README', 'unslop'],
  ['Please apply deslop to the diff.', 'deslop'],
  ['load dataviz and draw the chart', 'dataviz'],
  ['Can you run deslop before we merge?', 'deslop'],
  ['fix the pager with tdd', 'tdd'],
  ['Draw the numbers with dataviz, please.', 'dataviz'],
  ['clean up the branch, then run deslop', 'deslop'],
  ['use unslop instead of deslop', 'unslop'],
  ['use deslop, not unslop', 'deslop'],
  ['$tdd', 'tdd'],
  ['review it with /council', 'council'],
  ['Make the plan, then use /grill-me', 'grill-me'],
  ['use $dataviz for the graph', 'dataviz'],
  ['try the council skill on it', 'council'],
  ['Let\'s use the launch-video skill.', 'launch-video'],
  ['run show-visually', 'show-visually'],
  ['can you use grill me and ask me about it', 'grill-me'],
  ['Review this with the council skill', 'council'],
  ['could you load the docs skill first?', 'docs'],
  ['Make sure to use the tdd skill for the parser.', 'tdd'],
  ['Don\'t forget to run deslop.', 'deslop'],
  ['Do these:\n1. fix the pager\n2. run deslop\n3. commit', 'deslop'],
  ['Use the access skill in this repo.', 'access'],
  ['The plan is long. Use the council skill before you start.', 'council'],
  // Said in ways it doesn't try to understand.
  ['council skill please', 'council'],
  ['the tdd skill, on this one', 'tdd'],
  ['give the pager the deslop treatment', 'deslop'],
  ['I want the council skill for this', 'council'],
  ['deslop this', 'deslop'],
  ['go through it, tdd skill style', 'tdd'],
];

const NOT_ASKS = [
  'use the pdf skill tests as a model', 'run the pdf skill tests', 'use the pdf skill file as the template', 'use the pdf skill folder for it', 'use the pdf skill format', 'apply the pdf skill changes', 'use the pdf skill icon here',
  'use the pdf skill frontmatter', 'use the pdf skill\'s description', 'run deslop\'s tests', 'run show-visually tests', 'use the launch-video frontmatter', 'use the tdd approach', 'run deslop.sh', 'run tdd --watch',
  'use access', 'run why', 'use council', 'use council to decide', 'run docs', 'use review', 'use pdf', 'use pdf for the export', 'export it with pdf', 'fix it with access', 'load docs', 'start with why',
  'We write the test first and use tdd.', 'We use tdd here.', 'They then run deslop on it.', 'I use the council skill a lot', 'The docs say you should use the tdd skill.', 'He told me you should use tdd', 'a page that works with tdd', 'I am happy with tdd', 'the trouble with tdd',
  'the repo was cleaned with deslop', 'Can you use the pdf skill in Codex?', 'can you use the pdf skill without Claude?', 'does it run deslop?', 'did you use tdd?', 'should we use tdd?', 'don\'t use tdd', 'never run deslop', 'stop, do not run deslop', 'instead of tdd',
  'Use the tdd skill when the tests are red.', 'use the council skill if you think it helps', 'if it fails, use tdd', 'use the council skill to judge it when you are done', 'use the tdd skill to fix the bug if you have time', 'run deslop later', 'you would use the tdd skill',
  'Add this to AGENTS.md: use tdd for every fix', 'He wrote "then use tdd" there', '```\nuse tdd\n```', '> run deslop', 'use tdd as the name', 'use deslop in the title', 'install deslop', 'fix the deslop skill', 'why is deslop slow', 'use the pdf and docs folders', 'use the tdd and docs skill files',
  'call the council skill "Judges" instead', 'You should have used the tdd skill', 'the tdd skill should use the docs skill files', 'explain how to use the skill council', 'which skill, council?', 'set use tdd: true', 'use tdd: true',
];

test('asks: at least four of five are found, and only what they name', (t) => {
  const missed = ASKS.filter(([text, skills]) => found(text) !== skills);
  t.diagnostic(`${ASKS.length - missed.length} of ${ASKS.length} asks found, ${NOT_ASKS.length} non-asks`);
  assert.ok(ASKS.length >= 40);
  assert.ok(missed.length / ASKS.length <= 0.2, missed.map(([text]) => `${text} -> ${found(text)}`).join('\n'));
  // A miss is allowed; another skill than the one named is not.
  for (const [text, skills] of missed) assert.ok(found(text).split(' ').every((s) => !s || skills.split(' ').includes(s)), `${text} -> ${found(text)}`);
});

test('a name is found whichever way its parts are joined', () => {
  const odd = askMatchers(['code-review', 'code-audit', 'Test_Driven']);
  const asked = (text: string): string[] => findAsks(text, odd).map((a) => a.skill);
  for (const text of ['use the code-review skill', 'use the Code Review skill', 'use the code_review skill']) assert.deepEqual(asked(text), ['code-review'], text);
  assert.deepEqual(asked('use the test-driven skill'), ['Test_Driven']);
});

test('no false alarm', () => {
  assert.ok(NOT_ASKS.length >= 40);
  assert.deepEqual(NOT_ASKS.filter((text) => found(text)).map((text) => `${text} -> ${found(text)}`), []);
});
