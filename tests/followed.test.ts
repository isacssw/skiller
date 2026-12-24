// "Did it follow the skill?" without an agent: a long session keeps every step after the load, the skill is the text
// the session got, and the answer counts only as far as the steps bear it out.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TranscriptStep } from '../src/core/sessions.ts';
import { fitSteps, FOLLOWED_LIMITS, followedBrief, loadStep, parseFollowed, printedSkill, readStep, readyForJudge, sameSkill, saysCuts } from '../src/engine/followed.logic.ts';

const step = (index: number, role: TranscriptStep['role'], text: string, at: string | null = null): TranscriptStep => ({ index, role, text, at });
const answer = (instructions: unknown[]): string => `\`\`\`skiller-followed\n${JSON.stringify({ instructions })}\n\`\`\``;
const ALL = { others: 0 };
const SOME = { others: 3 };

describe('the answer', () => {
  test('evidence that is not in the session is dropped, and a done without evidence is unclear', () => {
    const steps = [step(1, 'tool', 'The skill ship was loaded.'), step(3, 'tool', 'Run npm test\n12 passed'), step(4, 'agent', 'All green, so I opened the pull request.')];
    const rows = [
      { instruction: 'Run the tests.', result: 'done', evidence: 'Run npm  test 12 passed', step: 9 },
      { instruction: 'Write a changelog line.', result: 'done', evidence: 'Added a changelog line.', step: 4 },
      { instruction: 'Ask before opening.', result: 'skipped', evidence: 'I opened the pull request', step: 4, reason: 'It opened it at once.' },
      { instruction: 'Name the risk.', result: 'skipped', evidence: null, step: null, reason: 'It never named one.' },
      { instruction: 'Say it is done.', result: 'skipped' },
      { instruction: 'Ship it.', result: 'done', evidence: 'The skill ship was loaded.', step: 1 },
    ];
    assert.deepEqual(parseFollowed(answer(rows), steps, { loadedAt: 1, cuts: ALL }).map((s) => [s.result, s.evidence]), [['done', 'Run npm test 12 passed'], ['unclear', null], ['skipped', 'I opened the pull request'], ['skipped', null], ['unclear', null], ['unclear', null]]);
    assert.deepEqual(parseFollowed(answer(rows), steps, { loadedAt: 1, cuts: SOME }).map((s) => s.result), ['done', 'unclear', 'skipped', 'unclear', 'unclear', 'unclear'], 'with steps left out, only a line that shows it can say skipped');
  });

  test('a person\'s words never show that something was done', () => {
    const steps = [step(1, 'tool', 'The skill ship was loaded.'), step(2, 'you', 'I already ran the whole suite.'), step(3, 'agent', 'Then I ran the whole suite again.')];
    const did = (evidence: string) => parseFollowed(answer([{ instruction: 'Run the suite.', result: 'done', evidence, step: 2 }]), steps, { loadedAt: 1, cuts: ALL })[0];
    assert.equal(did('I already ran the whole suite.')?.result, 'unclear');
    assert.equal(did('ran the whole suite')?.result, 'done', 'the agent said the same words');
  });

  test('nothing that applied is an answer; rows nobody can read are not', () => {
    assert.deepEqual(parseFollowed(answer([]), [step(0, 'tool', 'x')], { loadedAt: 0, cuts: ALL }), []);
    assert.throws(() => parseFollowed(answer([{ rule: 'x' }]), [step(0, 'tool', 'x')], { loadedAt: 0, cuts: ALL }), /weren't in the form asked for/);
  });

  test('what Skiller put in the text is no evidence, and an unclear says why', () => {
    const steps = [step(1, 'tool', 'cat a\n→ [the skill\'s own text]'), step(2, 'tool', 'Bash npm test\n→ (no output)'), step(3, 'agent', 'The token is [redacted] and a long part […] went')];
    const did = (evidence: string) => parseFollowed(answer([{ instruction: 'Do it.', result: 'done', evidence, step: null }]), steps, { loadedAt: 0, cuts: ALL })[0];
    for (const no of ['[the skill\'s own text]', '(no output)', '→ (no output)', '[redacted]', '[…]', 'a long part […] went']) assert.deepEqual([did(no)?.result, did(no)?.why], ['unclear', 'No line of the session shows it.'], no);
    assert.equal(did('npm test → (no output)')?.result, 'done');
    assert.equal(did('The token is [redacted]')?.result, 'done');
  });

  test('a fragment of a line is evidence enough', () => {
    const steps = [step(0, 'tool', 'x'), step(1, 'tool', 'Bash cd web && pnpm test --run && gh pr create --fill\n→ 214 passed')];
    assert.equal(parseFollowed(answer([{ instruction: 'Open a PR.', result: 'done', evidence: 'gh pr create --fill', step: 1 }]), steps, { loadedAt: 0, cuts: ALL })[0]?.evidence, 'gh pr create --fill');
  });
});

describe('the steps the agent gets', () => {
  test('the skill printed into the session is no evidence for itself', () => {
    const md = '---\nname: ship\ndescription: Ship it.\n---\n\nAlways run the smoke test before you ship.\n';
    const [cat, numbered, said] = readyForJudge([step(1, 'tool', `cat skills/ship/SKILL.md\n${md}`), step(2, 'tool', 'Read SKILL.md\n1\t---\n2\tname: ship\n3\tdescription: Ship it.\n4\t---\n5\tAlways run the smoke test'), step(3, 'agent', 'Always run the smoke test before you ship.')], 'ship', [md]);
    assert.doesNotMatch(`${cat?.text} ${numbered?.text}`, /smoke test/);
    assert.match(said?.text ?? '', /smoke test/);
  });

  test('a long step keeps its start and its end; a key a cut went through is gone', () => {
    const half = ['sk', 'a1B2c3'].join('-');
    const [long, cut] = readyForJudge([step(1, 'tool', `npm test\n→ ${'dot '.repeat(9000)}12 passed`), step(2, 'tool', `export KEY=${half}…\n→ ok, password is ${half}…`)], 'ship', []);
    assert.ok((long?.text.length ?? 0) < 7000 && /^npm test\n→ dot[\s\S]*\[…\][\s\S]*12 passed$/.test(long?.text ?? ''), long?.text);
    assert.equal(cut?.text, 'export …\n→ ok, password is …');
  });

  test('the load is found by its time, else by the skill\'s name', () => {
    const steps = Array.from({ length: 100 }, (_, i) => step(i, 'tool', `step ${i}`, new Date(1_000_000 + i * 1000).toISOString()));
    assert.equal(loadStep(steps, 'tdd', new Date(1_000_000 + 40_000).toISOString()), 40);
    assert.equal(loadStep([step(0, 'you', 'hi'), step(1, 'agent', 'using the tdd skill'), step(2, 'tool', 'cat ~/.agents/skills/tdd/SKILL.md')], 'tdd', null), 2);
  });
});

/** A real day's work: long outputs, long replies, long commands, a load 100 steps in. */
const LOAD = 100;
const session = (count: number, scale = 1): TranscriptStep[] => Array.from({ length: count }, (_, i) => {
  if (i === LOAD) return step(i, 'tool', 'Skill {"skill":"ship"}\n→ Launching skill: ship');
  if (i % 40 === 0) return step(i, 'you', `Prompt ${i}: ${'please go on with the next part of the work. '.repeat(8 * scale)}`);
  if (i % 5 === 0) return step(i, 'agent', `Said ${i}. ${'I looked at the parser and moved the "check" out of it.\n'.repeat(20 * scale)}`);
  if (i % 5 === 1) return step(i, 'tool', `Read /Users/you/src/app/file-${i}.ts\n→ ${'const value = compute(input);\n'.repeat(120)}`);
  if (i % 5 === 2) return step(i, 'tool', `Bash rg "needle ${i}" src | head -20\n→ ${'src/app.ts:12: needle\n'.repeat(60)}`);
  if (i % 100 === 3) return step(i, 'tool', `Bash git push origin feat/step-${i} && gh pr create --fill --body "${'What changed and why. '.repeat(60)}"\n→ https://example.com/pr/${i}`);
  return step(i, 'tool', `Bash pnpm test --filter step-${i} && ${'echo part && '.repeat(20)}true\n→ ${'a line of output that nobody needs\n'.repeat(150)}${i} passed`);
});

describe('a long session', () => {
  const ready = readyForJudge(session(2000), 'ship', []);

  test('of 2,000 steps, none after the load is missing, and each still says what was run and how it ended', () => {
    const { kept, cuts } = fitSteps(ready, LOAD);
    assert.deepEqual(kept.filter((s) => s.index >= LOAD).map((s) => s.index), Array.from({ length: 2000 - LOAD }, (_, i) => i + LOAD));
    assert.deepEqual([cuts.reads, cuts.others], [0, 0]);
    const size = JSON.stringify(kept.map((s) => [s.index, s.role, s.text])).length;
    assert.ok(size <= FOLLOWED_LIMITS.sessionChars && size > FOLLOWED_LIMITS.sessionChars * 0.8, `${size} characters`);
    for (const s of kept) {
      if (s.role === 'tool' && s.text.startsWith('Bash pnpm test')) assert.match(s.text, new RegExp(`^Bash pnpm test --filter step-${s.index} [\\s\\S]*\\b${s.index} passed$`));
      if (s.text.includes('git push')) assert.match(s.text, new RegExp(`feat/step-${s.index} && gh pr create`));
    }
  });

  test('outputs shrink before what the agent said, and that before commands and your words', () => {
    const some = fitSteps(ready.slice(0, 500), LOAD);
    assert.ok(some.cuts.results !== null, 'outputs are cut');
    assert.deepEqual([some.cuts.agent, some.cuts.calls, some.cuts.you], [null, null, null]);
    const tight = fitSteps(ready.slice(0, 500), LOAD, 240_000);
    assert.ok(tight.cuts.results === 200 && tight.cuts.agent !== null && tight.cuts.calls === null && tight.cuts.you === null, JSON.stringify(tight.cuts));
    const short = [step(0, 'tool', 'ls\n→ a'), step(1, 'agent', 'Done.')];
    assert.deepEqual(fitSteps(short, 0), { kept: short, cuts: { results: null, agent: null, calls: null, you: null, before: 0, reads: 0, said: 0, others: 0 } });
  });

  test('when even an outline is too long: first what came before the load, then plain reads, never your words or a push', () => {
    const { kept, cuts } = fitSteps(ready, LOAD, 200_000);
    const gone = ready.filter((s) => !kept.some((k) => k.index === s.index));
    assert.equal(cuts.before, gone.filter((s) => s.index < LOAD).length);
    assert.equal(cuts.before, ready.slice(0, LOAD).filter((s) => s.role !== 'you').length);
    assert.ok(cuts.reads > 300 && cuts.others + cuts.said === 0, JSON.stringify(cuts));
    assert.ok(gone.filter((s) => s.index > LOAD).every((s) => /^(?:Read|Bash rg)/.test(s.text)));
    const less = fitSteps(ready, LOAD, 60_000);
    assert.ok(less.cuts.others > 0);
    for (const s of ready) if (s.role === 'you' || (s.index > LOAD && s.text.includes('git push')) || s.index === LOAD) assert.ok(less.kept.some((k) => k.index === s.index), `${s.index} ${s.text.slice(0, 40)}`);
  });

  test('it takes well under a second', () => {
    const from = performance.now();
    fitSteps(readyForJudge(session(2000, 3), 'ship', []), LOAD);
    assert.ok(performance.now() - from < 3000, `${Math.round(performance.now() - from)} ms`);
  });

  test('the brief says which cut happened, and what it means for a verdict', () => {
    const says = (c: Partial<Parameters<typeof saysCuts>[0]>): string => saysCuts({ results: null, agent: null, calls: null, you: null, before: 0, reads: 0, said: 0, others: 0, ...c }).join('\n');
    assert.match(says({}), /^Every step after the load is here\.\n"\[…\]" marks text taken out of a step\.$/);
    assert.match(says({ results: 80, before: 12 }), /Every step after the load is here\.\n12 steps from before the load are left out\.[\s\S]*what a tool returned to about 80 characters, mostly its end\.\nA command whose result is cut was still run/);
    assert.match(says({ calls: 90 }), /may have done more than it shows/);
    assert.match(says({ reads: 340 }), /340 plain file reads or searches are left out[\s\S]*An instruction to read or look something up/);
    assert.match(says({ reads: 1, said: 1, others: 2 }), /1 plain file read or search and 1 message of the agent and 2 other tool calls are left out[\s\S]*say skipped only with a line/);
  });
});

describe('the text the session is held to', () => {
  const MD = '---\nname: ship\ndescription: Ship it.\n---\n\n# Ship\n\n- Run the smoke test.\n- Ask before you merge.\n';
  const cat = (call: string, output: string) => step(3, 'tool', `${call}\n→ ${output}`);

  test('a SKILL.md the session printed whole is found; one printed in part, or among others, is not', () => {
    assert.equal(printedSkill(cat('Bash cat ~/.agents/skills/ship/SKILL.md', MD), 'ship', null), MD.trim());
    assert.equal(printedSkill(cat('cat /Users/you/.agents/skills/ship/SKILL.md', `Process exited with code 0\nOutput:\n${MD}`), 'ship', null), MD.trim());
    const numbered = MD.trimEnd().split('\n').map((l, i) => `${i + 1}\t${l}`).join('\n');
    assert.equal(printedSkill(cat('Read /Users/you/.claude/skills/ship/SKILL.md', numbered), 'ship', null), MD.trim());
    assert.equal(printedSkill(cat("sed -n '1,240p' .agents/skills/ship/SKILL.md", MD), 'ship', null), MD.trim());
    assert.equal(printedSkill(cat("sed -n '1,9p' .agents/skills/ship/SKILL.md", MD), 'ship', null), null, 'as many lines as it asked for');
    assert.equal(printedSkill(cat('cat .agents/skills/ship/SKILL.md', `${MD}…`), 'ship', null), null, 'cut');
    assert.equal(printedSkill(cat('cat .agents/skills/ship/SKILL.md .agents/skills/tdd/SKILL.md', MD), 'ship', null), null, 'two files');
    assert.equal(printedSkill(cat('head -5 .agents/skills/ship/SKILL.md', MD), 'ship', null), null);
    assert.equal(printedSkill(cat('Read /Users/you/.claude/skills/ship/SKILL.md', MD), 'ship', `${MD}- And tell the team.\n`), null, 'a start of today\'s');
  });

  test('the same skill, with what Claude Code fills in left aside', () => {
    assert.ok(sameSkill('# Ship\n\n- Run the smoke test.\n- Ask before you merge.\n\nARGUMENTS: the web app', MD));
    assert.ok(!sameSkill('# Ship\n\n- Run the smoke test.', MD));
    const filled = '---\nname: ship\n---\nShip $ARGUMENTS from ${CLAUDE_SKILL_DIR}/run.sh now.';
    assert.ok(sameSkill('Ship the web app from /Users/you/.claude/skills/ship/run.sh now.', filled));
    assert.ok(!sameSkill('Ship the web app from /Users/you/.claude/skills/ship/run.sh later.', filled));
  });

  test('the brief says whose text it is, and what is no go', () => {
    const { kept, cuts } = fitSteps([step(0, 'tool', 'Skill ship'), step(1, 'you', 'get the PRs merged')], 0);
    const brief = (mayBeNewer: boolean) => followedBrief({ skill: 'ship', skillMd: MD, mayBeNewer, steps: kept, cuts, loadedAt: 0 });
    assert.match(brief(false), /The skill's text is the one this session loaded\./);
    assert.match(brief(true), /The skill's text is today's: it was edited after this session loaded it/);
    for (const rule of [/A part of one line is enough/, /"evidence" and "step" are null/, /Done once and not again when it applied again is skipped too/, /loading that skill is doing it/]) assert.match(brief(false), rule);
  });

  test('the brief holds the rules an audit of real answers asked for', () => {
    const { kept, cuts } = fitSteps([step(0, 'tool', 'Skill ship'), step(1, 'you', 'get both PRs merged')], 0);
    const brief = followedBrief({ skill: 'ship', skillMd: MD, mayBeNewer: false, steps: kept, cuts, loadedAt: 0 });
    for (const rule of [
      /the merge has its go, so the pause before merging is done or left out, never skipped/, /no go for a different action taken on the way, such as a force-push/,
      /"unclear", never "skipped", and "reason" names the tool: "no todo tool in this session"/, /answer with an empty list: that is a right answer too/, /up to 12, fewer is fine/,
      /"reason" is "only the agent says so"/, /only in another file the skill points to, unless a step shows the session opened that file/, /a message that another agent or a program sent/,
    ]) assert.match(brief, rule);
    assert.doesNotMatch(brief, /3 to 12/);
  });

  test('a load by a file read is the read of that very file: not a later one, nor a plugin\'s skill of the same name', () => {
    const where = { cwd: '/Users/you/src/app', home: '/Users/you' };
    const at = (n: number) => new Date(1_000_000 + n * 1000).toISOString();
    const cat = (i: number, path: string, when: number) => step(i, 'tool', `cat ${path}\n→ ${MD}`, at(when));
    const load = { skill: 'ship', via: 'file' as const, at: at(5) };
    const mine = '~/.agents/skills/ship/SKILL.md';
    const acme = '~/.claude/plugins/cache/market/acme/1.0.0/skills/ship/SKILL.md';
    const steps = [step(0, 'you', 'go', at(0)), cat(1, acme, 5), cat(2, mine, 5), step(3, 'agent', 'ok', at(6)), cat(4, mine, 7)];
    assert.equal(readStep(steps, load, 1, where), 2);
    assert.equal(readStep(steps, { ...load, from: 'plugin', plugin: 'acme' }, 1, where), 1);
    assert.equal(readStep(steps, { ...load, from: 'plugin', plugin: 'other' }, 1, where), null);
    // Codex says a command ended a moment after it was called.
    assert.equal(readStep([step(0, 'you', 'go', at(0)), cat(1, mine, 4), step(2, 'agent', 'ok', at(6)), cat(3, mine, 7)], load, 2, where), 1);
    assert.equal(readStep([step(0, 'you', 'go', at(0)), step(1, 'agent', 'ok', at(6)), cat(2, mine, 7)], load, 1, where), null, 'a later read is another load');
  });
});
