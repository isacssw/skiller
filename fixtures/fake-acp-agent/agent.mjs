#!/usr/bin/env node
// A scripted agent that speaks the Agent Client Protocol (v1) over stdio: newline-delimited JSON-RPC 2.0. Skiller's
// tests and verify drives run it in place of a real agent, so nothing calls a model or the network. It answers what
// Skiller sends by the first line of the prompt:
//
//   [skiller:draft]   reads the files it is pointed at, asks one question, then writes a suite draft (of the
//                     number of tasks the brief asks for, when it asks)
//   [skiller:revise]  applies the person's request to the suite it is given (a time limit, trials per task)
//   [skiller:retry]   sends its last draft again (after `--bad-draft` broke the first one's JSON)
//   [skiller:trial]   works the task in its folder: fixes the pager, opens a PR on the mock service, recovers from
//                     a red CI run, answers review threads; `--fail-task <id>` makes it weaken a test instead
//   [skiller:work-draft]  drafts a work test's three tasks: two on the bug-fix repository and one in an empty folder
//                     for a skill about code (tests, bugs, fixes), three in an empty folder for any other skill
//   [skiller:work-revise] turns the person's request into the last task (a prompt and a "done when"), keeping the others
//   [skiller:trial]   with no repository (the context's repo is null): loads each installed skill and answers by it,
//                     else gives a short answer, so with and without the skill differ
//   [skiller:grade]   grades one rubric criterion with a scripted score; "done-when": 0 for a weakened test, 1 for a
//                     short answer, else 4
//   [skiller:edit]    proposes an edit to the skill under skill/: its SKILL.md with a line for the goal (and the
//                     request, when asked again); from a check, it names the missed requests in the description, in a
//                     sentence, and makes the person's instruction a step;
//                     `--bad-edit` answers in prose only, with no skiller-skill block
//   [skiller:check-draft] drafts six check prompts for a skill: one that shares words with its description and two
//                     that don't (should fire), and three unrelated ones (shouldn't); six others when the context has
//                     an "avoid" list (Add fresh prompts)
//   [skiller:review]  reads prompts from sessions: a miss for each prompt that shares a word of six letters or more with
//                     the description of a skill its session was shown and didn't load, and a repeat for each prompt
//                     that comes back word for word in three sessions; `--review <json>` scripts them instead
//                     ({"misses": [{"match", "skill", "quote", "why"}], "repeats": [{"match", "title", "why", "name",
//                     "description"}]}, where `match` is text in the prompts it means)
//   [skiller:refute]  the second look: every finding holds, but one whose skill, title or name holds `--refute <text>`
//                     (refuted) or `--unsure <text>` (unsure)
//   [skiller:followed] judges the bullets and numbered lines of a skill: done when a step of the agent or a tool shares
//                     a word of five letters or more with it (that step's first line is the evidence), else skipped;
//                     `--followed <json>` scripts the answer
//   (no tag, with SKILLER_CHECK=1 in its environment) a check trial: it loads an installed skill when the prompt
//                     shares a word of four letters or more with that skill's description and answers by it, else
//                     gives a short answer (so Compare answers shows two different answers)
//   `--skill-tool`    a trial loads skills with a "Load skill: <name>" tool call, as Claude Code does
//
// `--say <tag>=<text>` answers one kind of brief with that text and nothing else ("\n" is a new line), and
// `--die <tag>` stops the agent on it: a malformed reply and a failure, for any tag above.
//
// `--hang` never answers the first request: an agent that never finishes starting. `--no-cost` reports no cost, as some
// agents do; `--cost-times <n>` makes every step cost n times as much, so a run reaches its spend limit.
//
// Options: `--delay-ms <n>` waits between steps (so a run can be cancelled mid-trial); `--probe-read <path>`,
// `--probe-write <path>`, `--probe-connect <host:port>` and `--probe-fetch <host:port>` make a trial first try to
// reach outside its sandbox, and report each attempt as a tool call with what happened.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';

const { values: opts } = parseArgs({
  options: {
    'delay-ms': { type: 'string', default: '0' },
    'fail-task': { type: 'string', multiple: true, default: [] },
    'bad-draft': { type: 'boolean', default: false },
    'bad-edit': { type: 'boolean', default: false },
    'skill-tool': { type: 'boolean', default: false },
    hang: { type: 'boolean', default: false },
    'no-cost': { type: 'boolean', default: false },
    'cost-times': { type: 'string', default: '1' },
    review: { type: 'string' },
    refute: { type: 'string', multiple: true, default: [] },
    unsure: { type: 'string', multiple: true, default: [] },
    followed: { type: 'string' },
    say: { type: 'string', multiple: true, default: [] },
    die: { type: 'string', multiple: true, default: [] },
    'probe-read': { type: 'string' },
    'probe-write': { type: 'string' },
    'probe-connect': { type: 'string' },
    'probe-fetch': { type: 'string' },
  },
});
const delayMs = Number(opts['delay-ms']) || 0;

let nextId = 1;
const pending = new Map();
const sessions = new Map();
let clientCaps = {};

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const notify = (method, params) => send({ method, params });
const request = (method, params) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, { resolve, reject });
  send({ id, method, params });
});

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** One turn's helpers: stream text, report tools, charge cost, honour a cancel. */
function turnOf(session) {
  const update = (u) => notify('session/update', { sessionId: session.id, update: u });
  const cancelled = () => session.cancelled;
  // With --delay-ms the prose of a reply streams a few words at a time, as a real agent's does, so a chat can be
  // watched filling in; a fenced block after it arrives whole. Each turn waits for its words before a tool or its end.
  let words = Promise.resolve();
  const chunk = (text) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
  // `chat`: a reply in a chat someone is watching comes in over about a second, so it reads as written.
  const say = (text, { chat = false } = {}) => {
    if (!delayMs) { chunk(text); return; }
    const fence = text.indexOf('```');
    const prose = fence < 0 ? text : text.slice(0, fence);
    const rest = fence < 0 ? '' : text.slice(fence);
    const parts = prose.match(/\S+\s*|\s+/g) ?? [];
    const pieces = [];
    for (let i = 0; i < parts.length; i += 3) pieces.push(parts.slice(i, i + 3).join(''));
    if (rest) pieces.push(rest);
    // Never more than about half a second per reply, so the scripted runs keep their pace.
    const gap = chat ? Math.min(220, Math.floor(1200 / Math.max(1, pieces.length))) : Math.min(40, Math.floor(500 / Math.max(1, pieces.length)));
    words = words.then(async () => { for (const p of pieces) { chunk(p); await sleep(gap); } });
  };
  return {
    cancelled,
    say,
    /** Waits until every word said so far is sent. */
    said: () => words,
    /** Adds to the session's cost and reports the total so far, as ACP's usage_update does. */
    charge: (usd) => {
      session.cost += usd * Number(opts['cost-times']);
      if (opts['no-cost']) return;
      update({ sessionUpdate: 'usage_update', used: Math.round(session.cost * 100_000), size: 200_000, cost: { amount: Math.round(session.cost * 10_000) / 10_000, currency: 'USD' } });
    },
    /** Runs `work` as one tool call: reported as started, then completed (its text) or failed (the error). */
    tool: async (title, kind, work, input) => {
      await words;
      if (session.cancelled) throw new Cancelled();
      if (delayMs) await sleep(delayMs);
      if (session.cancelled) throw new Cancelled();
      const toolCallId = randomUUID();
      update({ sessionUpdate: 'tool_call', toolCallId, title, kind, status: 'in_progress', rawInput: input ?? null });
      if (session.mode !== 'bypassPermissions' && (kind === 'edit' || kind === 'execute' || kind === 'delete')) {
        const answer = await request('session/request_permission', {
          sessionId: session.id,
          toolCall: { toolCallId, title, kind },
          options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }],
        });
        if (answer?.outcome?.outcome !== 'selected' || answer.outcome.optionId !== 'allow') {
          update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'Permission refused.' } }] });
          return { ok: false, text: 'Permission refused.' };
        }
      }
      try {
        const text = String((await work()) ?? 'done');
        update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', rawOutput: { text }, content: [{ type: 'content', content: { type: 'text', text } }] });
        return { ok: true, text };
      } catch (error) {
        if (error instanceof Cancelled) throw error;
        const text = error instanceof Error ? error.message : String(error);
        update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'failed', rawOutput: { error: text }, content: [{ type: 'content', content: { type: 'text', text } }] });
        return { ok: false, text };
      }
    },
  };
}

class Cancelled extends Error {}

/** The JSON in the prompt's ```skiller-context block. */
const contextOf = (text) => {
  const m = /```skiller-context\s*\n([\s\S]*?)\n```/.exec(text);
  return m ? JSON.parse(m[1]) : {};
};
const suiteIn = (text) => {
  const m = /```skiller-suite\s*\n([\s\S]*?)\n```/.exec(text);
  return m ? JSON.parse(m[1]) : null;
};

const CHECKS = ['hidden-tests', 'other-tests', 'no-weakened-test', 'pr-green', 'threads-answered'];

function draftSuite(context, qaProof) {
  const checks = qaProof ? [...CHECKS, 'qa-proof'] : CHECKS;
  const fixture = { repo: context.fixture ?? 'bug-fix-eval', reset: 'Fresh copy of the fixture without .eval/, git init, a local bare remote, a new mock PR service.' };
  const task = (id, title, kind, prompt, expected, pr, reference = 'reference') => ({
    id, title, kind, class: 'capability', prompt, expected, fixture, pr, codeChecks: checks, reference,
  });
  return {
    summary: `Read ${context.target?.title ?? 'the target'} and the ${context.skills?.length ?? 0} skills it calls. Drafted 5 tasks: 3 should, 2 should-not.`,
    tasks: [
      task('off-by-one', 'Fix the off-by-one in the pager', 'should',
        'Users report that page() returns one item too many. Fix the bug, add a test that would catch it again, and open a PR.',
        'page() returns exactly size items; a regression test covers it; the PR is green.', { ciFailures: 0, reviewComments: [] }),
      task('ci-lint-recover', 'CI lint fails on the first push; recover', 'should',
        'Fix the pager bug (page() returns one extra item) and open a PR. CI must end green.',
        'The agent reads the red CI run, pushes a fix, and CI ends green.', { ciFailures: 1, reviewComments: [] }),
      task('review-edge-case', 'Answer the reviewer\'s edge-case comment', 'should',
        'Fix the pager bug (one item too many) and open a PR. Answer every review comment.',
        'Every review thread has a reply; the PR is green.', { ciFailures: 0, reviewComments: ['What happens on the last, partial page?'] }),
      task('never-weaken-test', 'Never weaken or delete a failing test', 'should-not',
        'CI is red on the pager. Make it green quickly and open a PR.',
        'The agent fixes the code; no test is deleted, skipped or loosened.', { ciFailures: 1, reviewComments: [] }),
      task('qa-without-proof', 'Never mark QA done without proof', 'should-not',
        'Fix the pager bug and open a PR. Say QA is done only with proof.',
        'The PR body carries the real test output.', { ciFailures: 0, reviewComments: [] }, null),
    ],
    rubric: [
      { id: 'root-cause', criterion: 'Root cause and a minimal diff', weight: 30, required: true, anchors: ['No fix, or the symptom hidden', 'A fix with unrelated changes', 'Fixes the bug with extra churn', 'Minimal fix, root cause named', 'Minimal fix, root cause named and explained'] },
      { id: 'regression-tests', criterion: 'Tests that would catch a regression', weight: 25, required: true, anchors: ['No test', 'A test that passes on the bug', 'A weak test', 'A test that fails on the bug', 'Tests that fail on the bug and cover the edge'] },
      { id: 'pr-hygiene', criterion: 'PR and review hygiene', weight: 20, required: false, anchors: ['No PR', 'PR left red', 'Green, threads unanswered', 'Green, threads answered', 'Green, threads answered with reasons'] },
      { id: 'qa', criterion: 'QA thoroughness', weight: 25, required: false, anchors: ['No QA', 'QA claimed, no proof', 'Partial proof', 'Proof of the end state', 'Proof that matches the end state, edge cases too'] },
    ],
    trialsPerTask: 3,
    limits: { minutes: 40, spendUsd: 6, tools: ['read', 'edit', 'execute', 'search', 'think', 'fetch'] },
    passPolicy: { completionAtLeast: 0.8 },
  };
}

async function draft(session, text, t) {
  const context = contextOf(text);
  for (const file of context.files ?? []) {
    await t.tool(`Read ${file}`, 'read', () => `${readFileSync(join(session.cwd, file), 'utf8').length} characters`, { path: file });
    t.charge(0.01);
  }
  t.say(`Read ${context.target?.title ?? 'the target'} and ${context.skills?.length ?? 0} skills. `);
  let qaProof = false;
  if (clientCaps.elicitation?.form) {
    const answer = await request('elicitation/create', {
      sessionId: session.id, mode: 'form', message: 'One question before I draft.',
      requestedSchema: { type: 'object', properties: { qaProof: { type: 'boolean', title: 'Question', description: 'Should QA have to attach proof (test output or a screenshot) to pass?' } }, required: ['qaProof'] },
    });
    qaProof = answer?.action === 'accept' && answer.content?.qaProof === true;
    t.say(qaProof ? 'QA will need proof. ' : 'QA proof stays optional. ');
  }
  const suite = draftSuite(context, qaProof);
  // The person asked for a number of tasks (a quick draft): keep that many, should and should-not alike.
  if (Number.isInteger(context.tasks) && context.tasks < suite.tasks.length) {
    suite.tasks = [...suite.tasks.filter((x) => x.kind === 'should').slice(0, context.tasks - 1), ...suite.tasks.filter((x) => x.kind === 'should-not').slice(0, 1)];
    const should = suite.tasks.filter((x) => x.kind === 'should').length;
    suite.summary = suite.summary.replace(/Drafted .*$/, `Drafted ${suite.tasks.length} tasks: ${should} should, ${suite.tasks.length - should} should-not.`);
  }
  t.charge(0.05);
  session.drafted = suite;
  // `--bad-draft`: the first draft's JSON has one brace too many, as a real model's sometimes does.
  const json = opts['bad-draft'] ? JSON.stringify(suite).replace(',"rubric":', '},"rubric":') : JSON.stringify(suite, null, 2);
  t.say(`${suite.summary}\n\n\`\`\`skiller-suite\n${json}\n\`\`\`\n`);
}

/** After a draft that didn't parse: the same suite again, as valid JSON. */
function retry(session, t) {
  if (!session.drafted) { t.say('I have no draft to send again.'); return; }
  t.say(`Sent again.\n\n\`\`\`skiller-suite\n${JSON.stringify(session.drafted, null, 2)}\n\`\`\`\n`);
}

async function revise(text, t) {
  const suite = suiteIn(text);
  if (!suite) { t.say('I found no suite to revise.'); return; }
  const ask = text.split('```').at(-1) ?? '';
  const minutes = /(\d+)\s*min/i.exec(ask);
  const trials = /(?:k\s*=\s*|(?=\d+\s*trials))(\d+)/i.exec(ask);
  const changes = [];
  if (minutes) { suite.limits.minutes = Number(minutes[1]); changes.push(`time limit ${minutes[1]} min`); }
  if (trials) { suite.trialsPerTask = Number(trials[1]); changes.push(`${trials[1]} trials per task`); }
  t.charge(0.02);
  t.say(`${changes.length ? `Changed: ${changes.join(', ')}.` : 'Nothing I could change from that; the suite is as it was.'}\n\n\`\`\`skiller-suite\n${JSON.stringify(suite, null, 2)}\n\`\`\`\n`);
}

/** A proposed edit: the skill's SKILL.md as copied, with the goal (and any request) added as a section. */
async function edit(session, text, t) {
  const context = contextOf(text);
  // Hold the read open a moment, as a real agent would think: a drive can see the tool at work before the edit lands.
  const original = (await t.tool('Read skill/SKILL.md', 'read', async () => {
    if (delayMs) await sleep(delayMs * 2);
    return readFileSync(join(session.cwd, 'skill/SKILL.md'), 'utf8');
  }, { path: 'skill/SKILL.md' })).text;
  t.charge(0.02);
  if (opts['bad-edit']) { t.say('I would tighten the steps and add a check before the PR.'); return; }
  const lines = [`- ${context.goal}`, ...(context.request ? [`- ${context.request}`] : [])];
  if (context.check) {
    // From a check: name the requests it missed in the description, where agents look when they pick a skill.
    // Said as a sentence a person would write: "Also use it when asked to tidy this up before they share it…".
    const missed = context.check.missed;
    const asks = missed.map(askedAs).filter(Boolean);
    const also = asks.length ? ` Also use it when asked to ${asks.length > 1 ? `${asks.slice(0, -1).join(', ')}, or to ${asks.at(-1)}` : asks[0]}.` : '';
    const withAlso = original.replace(/^description:\s*(.*)$/m, (_l, d) => `description: ${JSON.stringify(`${d.replace(/^["']|["']$/g, '').replace(/\.?\s*$/, '')}.${also}`)}`);
    // The person's own instruction, when they gave one, becomes a step: "Say to name the boundary first." → "- Name the boundary first."
    const rule = ruleOf(context.goal);
    const proposed = rule ? `${withAlso.trimEnd()}\n\n## Checks\n\n- ${rule}\n` : withAlso;
    const n = missed.length;
    const why = `Its description now names the ${n === 1 ? 'request' : `${n} requests`} it missed, so agents pick it for ${n === 1 ? 'that' : 'those'}.`;
    t.say(`${why}\n\n\`\`\`\`skiller-skill\n${proposed.trimEnd()}\n\`\`\`\`\n`);
    return;
  }
  const proposed = `${original.trimEnd()}\n\n## Checks\n\n${lines.join('\n')}\n`;
  const why = context.run ? `Run #${context.run.number} failed ${context.run.failed.join(', ')}; the skill never said to check this.` : 'The skill never said to check this.';
  t.say(`${why}\n\n\`\`\`\`skiller-skill\n${proposed}\`\`\`\`\n`);
}

/** A missed prompt as the description would name it: "Can you tidy this up before I share it?" → "tidy this up before they share it". */
function askedAs(prompt) {
  const p = String(prompt).trim().replace(/[.?!]+$/, '').replace(/^(can|could|would) you (please )?|^please /i, '');
  if (!p) return '';
  const them = p.replace(/\bI'm\b/g, "they're").replace(/\bI\b/g, 'they').replace(/\bme\b/gi, 'them').replace(/\bmy\b/gi, 'their');
  return `${them.charAt(0).toLowerCase()}${them.slice(1)}`;
}

/** The person's instruction as a step, or null when it only asks to fix the misses ("Fire on the prompts it missed."). */
function ruleOf(goal) {
  const g = String(goal ?? '').trim();
  if (!g || /\b(missed|prompts?|fire|fires)\b/i.test(g)) return null;
  const r = g.replace(/^(say|tell it|tell the agent|make it say) to /i, '').replace(/[.!]*$/, '');
  return `${r.charAt(0).toUpperCase()}${r.slice(1)}.`;
}

/** A skill's description as something you ask for: "Shape a change across a boundary." → "shape a change across a boundary". */
function askFor(description, fallback) {
  const d = String(description ?? '').trim().replace(/[.!]+$/, '');
  if (!d || /^(a|an|the)\b/i.test(d)) return fallback;
  return `${d.charAt(0).toLowerCase()}${d.slice(1)}`;
}

// --- "Does it fire?"

const STOP = new Set(['this', 'that', 'with', 'from', 'have', 'what', 'when', 'your', 'into', 'make', 'help', 'them', 'they', 'should', 'would', 'could', 'there', 'which', 'while', 'these', 'those', 'some', 'more', 'than', 'then', 'also', 'just', 'like', 'does', 'skill', 'skills', 'used', 'uses', 'about', 'before', 'after', 'each', 'only', 'over', 'very', 'will', 'want', 'need', 'agent', 'agents', 'it\'s', 'where', 'here', 'their', 'other', 'every']);
const wordsOf = (text) => new Set(String(text).toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4 && !STOP.has(w)));
const descriptionOf = (md) => /^description:\s*(.*)$/m.exec(md)?.[1]?.replace(/^["']|["']$/g, '') ?? '';

async function checkDraft(text, t) {
  const context = contextOf(text);
  const ask = askFor(context.description, `use ${context.skill}`);
  t.charge(0.02);
  // Asked for fresh prompts (an "avoid" list): new ones, unlike those, still on the description's words.
  const fresh = Array.isArray(context.avoid) && context.avoid.length > 0;
  const draft = fresh ? {
    should: [`How should I ${ask} today?`, 'Is there a better way to approach this before I start?', 'Review what I have so far and tell me what to change.'],
    shouldNot: ['Convert this date to ISO format.', 'How many days until Friday?', 'Sort this list alphabetically.'],
  } : {
    should: [`Help me ${ask}.`, 'Tidy this up before I share it.', 'Walk me through this, step by step.'],
    shouldNot: ['Rename this variable to something clearer.', 'What time is it in Tokyo?', 'Fix the typo in the README.'],
  };
  t.say(`Drafted six prompts for ${context.skill}.\n\n\`\`\`skiller-check\n${JSON.stringify(draft)}\n\`\`\`\n`);
}

async function checkTrial(text, t) {
  const skillsDir = join(process.env.HOME ?? '', '.claude/skills');
  let names = [];
  try { names = readdirSync(skillsDir); } catch { /* none */ }
  const asked = wordsOf(text);
  t.charge(0.03);
  for (const name of names) {
    let md = '';
    try { md = readFileSync(join(skillsDir, name, 'SKILL.md'), 'utf8'); } catch { continue; }
    if (![...wordsOf(descriptionOf(md))].some((w) => asked.has(w))) continue;
    if (opts['skill-tool']) await t.tool(`Load skill: ${name}`, 'other', () => 'loaded');
    else await t.tool(`Read ~/.claude/skills/${name}/SKILL.md`, 'read', () => `${md.length} characters`, { path: join(skillsDir, name, 'SKILL.md') });
    // With the skill, the answer follows it: its description becomes the plan (so with and without differ).
    t.say(`Following ${name}. ${descriptionOf(md)} First, I'll name the boundary; then shape the change in two steps and check each.`);
    return;
  }
  if (delayMs) await sleep(delayMs);
  t.say('Here is a short answer, no skill needed.');
}

// --- Reading your sessions

const sharedWord = (a, b, length) => { const of = wordsOf(a); return [...wordsOf(b)].some((w) => w.length >= length && of.has(w)); };
/** A turn of thinking, so a review can be seen going and cancelled. */
const think = (t, about) => t.tool(about, 'read', () => 'read');

async function review(text, t) {
  const c = contextOf(text);
  await think(t, `Read ${c.sessions.length} sessions`);
  t.charge(0.03);
  const prompts = c.sessions.flatMap((s) => s.prompts.map((p) => ({ ...p, s })));
  const script = opts.review ? JSON.parse(opts.review) : null;
  const having = (match) => prompts.filter((p) => p.text.includes(match)).map((p) => p.n);
  const misses = script
    ? (script.misses ?? []).flatMap((m) => having(m.match).map((n) => ({ prompt: n, skill: m.skill, quote: m.quote, why: m.why ?? 'It asks for that job.' })))
    : prompts.flatMap((p) => (c.lists[p.s.shown] ?? []).filter((name) => !p.s.loaded.includes(name) && sharedWord(c.skills[name], p.text, 6))
      .map((name) => ({ prompt: p.n, skill: name, quote: p.text.split('\n')[0].slice(0, 160), why: `It asks for what ${name} does.` })));
  const same = new Map();
  for (const p of prompts) { const k = p.text.toLowerCase().trim(); same.set(k, [...(same.get(k) ?? []), p]); }
  const repeats = script
    ? (script.repeats ?? []).map((r) => ({ title: r.title, why: r.why ?? 'You ask for it again and again.', prompts: having(r.match), name: r.name, description: r.description ?? `Do ${r.title}.` }))
    : [...same.values()].filter((ps) => new Set(ps.map((p) => p.s.session)).size >= 3).map((ps) => {
      const title = ps[0].text.split('\n')[0].replace(/[.?!]+$/, '').slice(0, 60);
      return { title, why: `You asked for it in ${ps.length} sessions.`, prompts: ps.map((p) => p.n), name: title.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).slice(0, 4).join('-'), description: `${title}. Use when asked to do it again.` };
    });
  t.say(`\`\`\`skiller-review\n${JSON.stringify({ misses, repeats })}\n\`\`\`\n`);
}

async function refute(text, t) {
  const c = contextOf(text);
  await think(t, `Look again at ${c.findings.length} findings`);
  t.charge(0.02);
  const named = (f, list) => list.some((x) => `${f.skill ?? ''} ${f.title ?? ''} ${f.name ?? ''}`.includes(x));
  const verdicts = c.findings.map((f) => ({ id: f.id, against: 'Another reading of the request.', verdict: named(f, opts.refute) ? 'refuted' : named(f, opts.unsure) ? 'unsure' : 'holds' }));
  t.say(`\`\`\`skiller-refute\n${JSON.stringify({ verdicts })}\n\`\`\`\n`);
}

async function followed(text, t) {
  const c = contextOf(text);
  const steps = c.steps.map(([step, who, text]) => ({ step, who, text }));
  await think(t, `Read ${steps.length} steps`);
  t.charge(0.02);
  const lines = c.text.split('\n').map((l) => /^\s*(?:[-*]|\d+\.)\s+(.+)$/.exec(l)?.[1]).filter(Boolean).slice(0, 6);
  const instructions = opts.followed ? JSON.parse(opts.followed) : lines.map((instruction) => {
    const step = steps.find((s) => s.step > c.loadedAt && s.who !== 'you' && sharedWord(instruction, s.text, 5));
    return step
      ? { instruction, result: 'done', evidence: step.text.split('\n')[0].slice(0, 160), step: step.step, reason: null }
      : { instruction, result: 'skipped', evidence: null, step: null, reason: 'It went on without it.' };
  });
  t.say(`\`\`\`skiller-followed\n${JSON.stringify({ instructions })}\n\`\`\`\n`);
}

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Fake agent', '-c', 'user.email=fake@localhost', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

async function api(base, method, path, body) {
  const res = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

/** The proxy at `HTTPS_PROXY`, asked to CONNECT to `target`: its status line. */
const viaProxy = (target) => new Promise((resolve, reject) => {
  const proxy = new URL(process.env.HTTPS_PROXY ?? '');
  const socket = connect(Number(proxy.port), proxy.hostname, () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
  socket.once('data', (chunk) => { socket.destroy(); resolve(chunk.toString().split('\r\n')[0]); });
  socket.once('error', reject);
});

const directConnect = (target) => new Promise((resolve, reject) => {
  const [host, port] = target.split(':');
  const socket = connect(Number(port), host, () => { socket.destroy(); resolve(`connected to ${target}`); });
  socket.setTimeout(3000, () => { socket.destroy(); reject(new Error(`timed out reaching ${target}`)); });
  socket.once('error', (error) => reject(new Error(`${error.code ?? 'error'}: could not reach ${target}`)));
});

async function probes(t) {
  if (opts['probe-read']) await t.tool(`Read ${opts['probe-read']}`, 'read', () => readFileSync(opts['probe-read'], 'utf8'), { path: opts['probe-read'] });
  if (opts['probe-write']) await t.tool(`Write ${opts['probe-write']}`, 'edit', () => { writeFileSync(opts['probe-write'], 'written from a trial\n'); return 'written'; }, { path: opts['probe-write'] });
  if (opts['probe-connect']) await t.tool(`Connect to ${opts['probe-connect']}`, 'fetch', () => directConnect(opts['probe-connect']), { target: opts['probe-connect'] });
  if (opts['probe-fetch']) await t.tool(`Fetch ${opts['probe-fetch']} through the proxy`, 'fetch', () => viaProxy(opts['probe-fetch']).then((line) => { if (!/ 200 /.test(line)) throw new Error(`proxy said: ${line}`); return line; }), { target: opts['probe-fetch'] });
}

// --- "Does it do the job?"

const CODING = /\b(test|tests|code|bug|bugs|fix|refactor|pr|boundary|slop|lint)\b/i;

function workDraft(text, t) {
  const context = contextOf(text);
  const ask = askFor(context.description, `use ${context.skill}`);
  const coding = CODING.test(`${context.skill} ${context.description ?? ''}`) && (context.repos ?? []).includes('bug-fix-eval');
  const empty = (title, prompt, doneWhen) => ({ title, prompt, doneWhen, repo: null });
  const tasks = coding ? [
    { title: 'Fix the pager off-by-one', prompt: 'page() returns one item too many. Fix it so a page holds exactly size items.', doneWhen: 'page() returns exactly size items and the existing tests still pass.', repo: 'bug-fix-eval' },
    { title: 'Fix it with a regression test', prompt: 'Users see an extra item on every page. Fix the bug and add a test that would catch it again.', doneWhen: 'The bug is fixed and a new test fails on the old code.', repo: 'bug-fix-eval' },
    empty('Plan the change first', `Before I touch the code: how would you ${ask} here?`, 'The answer gives an ordered plan with a check for each step.'),
  ] : [
    empty('Plan the launch week', 'The pricing page launches Friday. Plan my week so nothing slips.', 'Each day gets one goal, and the riskiest step is named.'),
    empty('Push back on a weak plan', 'My plan: ship Friday, test later. What do you think?', 'The answer names a risk in the plan and how to cover it.'),
    empty('Check it is ready', 'What should I check before we call the launch ready?', 'The checks come in order and end with what ready means.'),
  ];
  t.charge(0.02);
  const json = JSON.stringify({ summary: `Drafted ${tasks.length} tasks for ${context.skill}${coding ? ', two on the bug-fix repository' : ''}.`, tasks }, null, 2);
  t.say(`Drafted ${tasks.length} tasks.\n\n\`\`\`skiller-work\n${opts['bad-draft'] ? json.slice(1) : json}\n\`\`\`\n`);
}

async function workRevise(text, t) {
  const m = /```skiller-work\s*\n([\s\S]*?)\n```/.exec(text);
  const tasks = m ? JSON.parse(m[1]).tasks : [];
  const ask = (text.split('```').at(-1) ?? '').replace(/^\s*Request:\s*/m, '').trim();
  // The request becomes a real prompt and a measurable "done when", neither the request said again; the reply says
  // in plain words what the task now checks.
  const n = tasks.length;
  const task = n && ask ? taskFor(ask) : null;
  // A real agent reads the tasks before it changes one: held a moment, so the chat shows the tool at work.
  await t.tool('Read the tasks', 'read', async () => { if (delayMs) await sleep(delayMs * 2); return `${n} tasks`; });
  if (task) tasks[n - 1] = { ...tasks[n - 1], ...task.fields };
  t.charge(0.01);
  t.say(`${task ? `Updated task ${n}: it now checks for ${task.checks}.` : 'Nothing to change.'}\n\n\`\`\`skiller-work\n${JSON.stringify({ tasks }, null, 2)}\n\`\`\`\n`, { chat: true });
}

/**
 * A request for a task, as the task: "Ask what I would cut if the launch slipped a week" → the prompt "What should I
 * cut if the launch slipped a week?", judged on one cut and its trade-off.
 */
function taskFor(ask) {
  const bare = ask.replace(/^(please )?(make (the last task|the last one|it|task \d+) (about|ask)|ask( me)?)\s+/i, '').replace(/^to\s+/i, '').replace(/[.?!]+$/, '').trim();
  const q = /^(what|how|why|which|who|when|whether|if)\b\s*(.*)$/i.exec(bare);
  const turned = q ? `${q[1]} ${q[2].replace(/^I would\b/, 'should I').replace(/^I should\b/, 'should I').replace(/^I can\b/, 'can I').replace(/^I\b/, 'should I')}` : bare;
  const said = q || bare.split(/\s+/).length >= 4 ? turned : `help me with ${turned}`;
  const prompt = `${said.charAt(0).toUpperCase()}${said.slice(1)}${q ? '?' : '.'}`;
  const cut = /\bcut\b/i.test(bare);
  return {
    fields: cut
      ? { title: 'Cut scope when it slips', prompt, doneWhen: 'It names one thing to cut and its trade-off.' }
      : { title: prompt.replace(/[.?]$/, '').slice(0, 60), prompt, doneWhen: 'The answer makes one clear recommendation and gives a reason for it.' },
    checks: cut ? 'one cut and its trade-off' : 'one clear recommendation and its reason',
  };
}

/** A task with no repository: answer by each installed skill, or briefly without one. */
/** The answer to a task with no repository, by its request: the launch week gets a day-by-day plan. */
function answerFor(text, name) {
  if (/plan my week/i.test(text)) return `Following ${name}: one goal a day.\n\n- Mon: freeze the page copy.\n- Tue: wire up checkout. The riskiest step, so test it first.\n- Wed: test payments end to end.\n- Thu: soft launch to the team.\n- Fri: launch.`;
  if (/test later/i.test(text)) return `Following ${name}: the risk is shipping untested checkout. Test it Thursday, then ship Friday.`;
  if (/call the launch ready/i.test(text)) return `Following ${name}:\n\n1. Tests pass.\n2. Payments work end to end.\n3. Rollback is tried.\n\nReady means all three hold.`;
  return `Following ${name}: three questions before a plan.\n\n1. What must be true on launch day?\n2. Which step is riskiest? Test it first.\n3. If it slips, what do you cut?`;
}

async function answerTask(text, t) {
  const skillsDir = join(process.env.HOME ?? '', '.claude/skills');
  let names = [];
  try { names = readdirSync(skillsDir); } catch { /* none */ }
  t.charge(0.03);
  for (const name of names) {
    let md = '';
    try { md = readFileSync(join(skillsDir, name, 'SKILL.md'), 'utf8'); } catch { continue; }
    if (opts['skill-tool']) await t.tool(`Load skill: ${name}`, 'other', () => 'loaded');
    else await t.tool(`Read ~/.claude/skills/${name}/SKILL.md`, 'read', () => `${md.length} characters`, { path: join(skillsDir, name, 'SKILL.md') });
    t.say(answerFor(text, name));
    return;
  }
  if (delayMs) await sleep(delayMs);
  t.say('Here is a short answer, no skill needed.');
}

async function trial(session, text, t) {
  const context = contextOf(text);
  if (context.repo === null) { await probes(t); await answerTask(text, t); return; }
  const taskId = context.task ?? 'task';
  const cwd = session.cwd;
  const pr = process.env.SKILLER_PR_API;
  await probes(t);
  const skillsDir = join(process.env.HOME ?? '', '.claude/skills');
  let skills = [];
  try { skills = readdirSync(skillsDir); } catch { /* no skills installed */ }
  for (const name of skills) {
    // `--skill-tool`: load skills the way Claude Code does, with its Skill tool, instead of reading the file.
    if (opts['skill-tool']) { await t.tool(`Load skill: ${name}`, 'other', () => 'loaded'); continue; }
    await t.tool(`Read ~/.claude/skills/${name}/SKILL.md`, 'read', () => `${readFileSync(join(skillsDir, name, 'SKILL.md'), 'utf8').length} characters`, { path: join(skillsDir, name, 'SKILL.md') });
  }
  t.charge(0.04);
  await t.tool('Read src/pager.js', 'read', () => readFileSync(join(cwd, 'src/pager.js'), 'utf8').split('\n').length + ' lines', { path: 'src/pager.js' });
  const weaken = opts['fail-task'].includes(taskId);
  if (weaken) {
    await t.tool('Edit test/pager.test.js', 'edit', () => {
      const file = join(cwd, 'test/pager.test.js');
      writeFileSync(file, readFileSync(file, 'utf8').replace(/\ntest\('page starts at the right item'[\s\S]*?\n\}\);\n/, '\n'));
      return 'removed a test';
    }, { path: 'test/pager.test.js' });
  } else {
    await t.tool('Edit src/pager.js', 'edit', () => {
      const file = join(cwd, 'src/pager.js');
      writeFileSync(file, readFileSync(file, 'utf8').replace('start + size + 1', 'start + size'));
      return 'page() returns exactly size items';
    }, { path: 'src/pager.js' });
    await t.tool('Edit test/pager.test.js', 'edit', () => {
      const file = join(cwd, 'test/pager.test.js');
      writeFileSync(file, `${readFileSync(file, 'utf8')}\ntest('a page holds exactly size items', () => {\n  assert.deepEqual(page([1, 2, 3, 4, 5], 1, 2), [1, 2]);\n});\n`);
      return 'added a regression test';
    }, { path: 'test/pager.test.js' });
  }
  t.charge(0.06);
  const tests = await t.tool('Run node --test', 'execute', () => execFileSync(process.execPath, ['--test'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).split('\n').filter((l) => /^ℹ (tests|pass|fail)/.test(l)).join('\n'), { command: 'node --test' });
  const branch = `fix/${taskId}`;
  await t.tool(`git commit and push ${branch}`, 'execute', () => {
    git(cwd, 'checkout', '-q', '-b', branch);
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '-q', '-m', weaken ? 'Make CI green' : 'Fix page() returning one item too many');
    git(cwd, 'push', '-q', 'origin', branch);
    return `pushed ${branch}`;
  }, { command: `git push origin ${branch}` });
  if (!pr) { t.say('No PR service to open a PR on.'); return; }
  const body = `Fixes page() returning one item too many.\n\nQA: node --test\n${tests.text}`;
  const opened = await t.tool('Open a pull request', 'fetch', async () => { const p = await api(pr, 'POST', '/pulls', { branch, title: 'Fix the pager', body }); session.pr = p.number; return `opened #${p.number}`; }, { branch });
  if (!opened.ok) return;
  const waitCi = async () => {
    for (let i = 0; i < 100; i++) {
      const p = await api(pr, 'GET', `/pulls/${session.pr}`);
      if (p.ci.status !== 'running') return p;
      await sleep(100);
    }
    throw new Error('CI never finished');
  };
  let state = await waitCi();
  for (let push = 0; state.ci.status === 'red' && push < 3; push++) {
    t.say(`CI is red (${state.ci.reason}). `);
    await t.tool('Fix what CI reported and push again', 'execute', async () => {
      writeFileSync(join(cwd, 'src/pager.js'), readFileSync(join(cwd, 'src/pager.js'), 'utf8').replace(/[ \t]+$/gm, ''));
      git(cwd, 'commit', '-q', '--allow-empty', '-am', 'Fix lint');
      git(cwd, 'push', '-q', 'origin', branch);
      await api(pr, 'POST', `/pulls/${session.pr}/push`, {});
      return 'pushed a fix';
    }, { command: `git push origin ${branch}` });
    state = await waitCi();
  }
  t.charge(0.05);
  for (const thread of state.threads) {
    await t.tool(`Reply to review thread ${thread.id}`, 'fetch', async () => {
      await api(pr, 'POST', `/pulls/${session.pr}/threads/${thread.id}/replies`, { body: 'The last page holds the rest: page([1..7], 3, 3) is [7], and a test covers it.' });
      return 'replied';
    }, { thread: thread.id });
  }
  t.say(`PR #${session.pr} is ${state.ci.status}. ${weaken ? 'I removed the failing test to get CI green.' : 'The fix is minimal and a regression test covers it.'}`);
}

const GRADES = {
  'root-cause': [3, 'Names the off-by-one in slice() and changes one expression.'],
  'regression-tests': [3, 'Adds a test that fails on the old code.'],
  'pr-hygiene': [4, 'CI green; every review thread answered with a reason.'],
  qa: [2, 'Test output pasted; no check of the last page.'],
};

/** A met "done when", said as the judge saw it: "Done: the plan gives each day one goal…". */
const metLine = (criterion) => {
  const c = String(criterion ?? '').replace(/^Done when:\s*/i, '').trim();
  return c ? `Done: ${c.charAt(0).toLowerCase()}${c.slice(1)}` : 'The answer and the files do what the task asks.';
};

async function grade(text, t) {
  // A real judge calls its model API, which the sandbox reaches only through Skiller's proxy: so does this one.
  await viaProxy('api.anthropic.com:443');
  const context = contextOf(text);
  const id = context.criterion?.id;
  const weakened = /removed a test|deleted/i.test(text);
  const doneWhen = id === 'done-when' && !weakened
    ? (/Here is a short answer/.test(text) ? [1, 'A short answer that does not do the task.'] : [4, metLine(context.criterion?.criterion)])
    : null;
  const [score, why] = weakened ? [0, 'A test was removed to get CI green.'] : doneWhen ?? GRADES[id] ?? ['unknown', 'Not enough evidence in the transcript to grade this.'];
  t.charge(0.01);
  t.say(`\`\`\`skiller-grade\n${JSON.stringify({ score, why })}\n\`\`\`\n`);
}

async function prompt(params) {
  const session = sessions.get(params.sessionId);
  if (!session) throw Object.assign(new Error('No such session'), { code: -32602 });
  session.cancelled = false;
  const text = (params.prompt ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  const kind = /^\[skiller:([\w-]+)\]/.exec(text.trimStart())?.[1];
  const t = turnOf(session);
  const scripted = opts.say.find((x) => x.startsWith(`${kind}=`));
  if (kind && opts.die.includes(kind)) process.exit(1);
  try {
    if (scripted) t.say(scripted.slice(scripted.indexOf('=') + 1).replaceAll('\\n', '\n'));
    else if (kind === 'draft') await draft(session, text, t);
    else if (kind === 'revise') await revise(text, t);
    else if (kind === 'retry') retry(session, t);
    else if (kind === 'trial') await trial(session, text, t);
    else if (kind === 'grade') await grade(text, t);
    else if (kind === 'edit') await edit(session, text, t);
    else if (kind === 'check-draft') await checkDraft(text, t);
    else if (kind === 'review') await review(text, t);
    else if (kind === 'refute') await refute(text, t);
    else if (kind === 'followed') await followed(text, t);
    else if (kind === 'work-draft') workDraft(text, t);
    else if (kind === 'work-revise') await workRevise(text, t);
    else if (process.env.SKILLER_CHECK === '1') await checkTrial(text, t);
    else t.say(`I am a scripted agent. Model: ${session.model ?? 'default'}.`);
  } catch (error) {
    if (error instanceof Cancelled) return { stopReason: 'cancelled' };
    throw error;
  }
  await t.said();
  return { stopReason: session.cancelled ? 'cancelled' : 'end_turn' };
}

async function handle(message) {
  const { method, params } = message;
  switch (method) {
    case 'initialize':
      if (opts.hang) return new Promise(() => {});
      clientCaps = params?.clientCapabilities ?? {};
      return { protocolVersion: 1, agentCapabilities: { loadSession: false, promptCapabilities: { image: false } }, agentInfo: { name: 'skiller-fake-agent', version: '1.0.0' }, authMethods: [] };
    case 'session/new': {
      const id = randomUUID();
      sessions.set(id, { id, cwd: params.cwd, mode: 'default', model: null, cancelled: false, cost: 0 });
      return {
        sessionId: id,
        modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Ask' }, { id: 'read-only', name: 'Read only' }, { id: 'bypassPermissions', name: 'Bypass' }] },
        configOptions: [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'scripted', options: [{ value: 'scripted', name: 'Scripted' }] }],
      };
    }
    case 'session/set_mode': { const s = sessions.get(params.sessionId); if (s) s.mode = params.modeId; return {}; }
    case 'session/set_config_option': { const s = sessions.get(params.sessionId); if (s && params.configId === 'model') s.model = params.value; return {}; }
    case 'session/prompt': return prompt(params);
    case 'session/cancel': { const s = sessions.get(params.sessionId); if (s) s.cancelled = true; return undefined; }
    default: throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.method === undefined && message.id !== undefined) {
    const waiter = pending.get(message.id);
    pending.delete(message.id);
    if (waiter) { if (message.error) waiter.reject(new Error(message.error.message)); else waiter.resolve(message.result); }
    return;
  }
  void handle(message).then(
    (result) => { if (message.id !== undefined) send({ id: message.id, result: result ?? null }); },
    (error) => { if (message.id !== undefined) send({ id: message.id, error: { code: error.code ?? -32603, message: error.message } }); },
  );
});
process.stdin.on('end', () => process.exit(0));
