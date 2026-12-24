#!/usr/bin/env node
// The `skiller` command: `skiller --help` lists it (src/cli/usage.ts), docs/cli.md documents the JSON. This file reads
// the arguments, asks the engine the app runs (src/engine) and prints; the words are in src/cli/*.ts.
import './cli/node-version.ts';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { cardPage, cardView } from './cli/card.ts';
import { followedCard, followedCardPage, followedCardSays } from './cli/card-followed.ts';
import { currentSessions } from './cli/current.ts';
import { invocation, version } from './cli/name.ts';
import { followed, renderAgents, renderReview, review, type Ask } from './cli/review.ts';
import { printOverview, printScan, printWorkflow } from './cli/scan.ts';
import { findSession, followedLines, followedNext, lastSession, renderSession, renderSessions } from './cli/sessions.ts';
import { jsonText, lastDays, NO_PAINT, paintFor, terminal } from './cli/text.ts';
import { USAGE } from './cli/usage.ts';
import { renderWeek, weekView } from './cli/week.ts';
import { createEngine, type Engine } from './engine/index.ts';
import type { ReceiptDetail } from './engine/types.ts';
import { HERE } from './lib/platform.ts';
import { REPOSITORY } from './links.ts';
import { serverCommand } from './server/cli.ts';

const OPTIONS = {
  json: { type: 'boolean', default: false }, home: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
  days: { type: 'string' }, last: { type: 'boolean', default: false }, current: { type: 'boolean', default: false }, session: { type: 'string' },
  yes: { type: 'boolean', short: 'y', default: false }, out: { type: 'string' }, names: { type: 'boolean', default: false },
  followed: { type: 'string' }, quote: { type: 'boolean', default: false },
} as const;

const MAX_DAYS = 365;
function daysOf(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new Error(`--days is a whole number from 1 to ${MAX_DAYS}.`);
  return days;
}

/** The session this runs inside: what the agent's shell says, else the newest one of this folder. */
async function currentReceipt(engine: Engine, home: string): Promise<ReceiptDetail> {
  for (const id of currentSessions(home, process.cwd(), process.env)) {
    try { return await engine.receipt(id); } catch { /* the shell named a session with no log here: try the next */ }
  }
  throw new Error('No Claude Code or Codex session found for this folder.');
}

const paint = paintFor(process.stdout, process.env);

/** Every command prints with these two, the team server's too: what a log, a folder or an answer holds can't act on the terminal. */
for (const [how, colour] of [['log', paint !== NO_PAINT], ['error', false]] as const) {
  const print = console[how].bind(console);
  console[how] = (text: string) => { print(terminal(text, colour)); };
}

async function main(): Promise<number> {
  if (process.argv[2] === 'server') return serverCommand(process.argv.slice(3), homedir());
  const { values, positionals } = parseArgs({ allowPositionals: true, options: OPTIONS });
  const [command = 'week', target] = positionals;
  if (values.help) { console.log(USAGE); return 0; }
  if (values.version) { console.log(`Skiller ${version()} (github.com/${REPOSITORY})`); return 0; }

  const home = resolve(values.home ?? homedir());
  const engine = createEngine({ home });
  const run = invocation(process.env);
  const now = new Date();
  const print = <T>(value: T, human: (v: T) => string): number => {
    console.log(values.json ? jsonText(value) : human(value));
    return 0;
  };
  /** Runs what asks the agent: Ctrl-C ends the wait, and what was started here is told to stop. */
  const asking = async <T>(work: (ask: Ask) => Promise<T>): Promise<T> => {
    const stop = new AbortController();
    const onSignal = (): void => stop.abort();
    process.once('SIGINT', onSignal);
    try {
      return await work({ yes: values.yes, tell: (line) => console.error(line), input: process.stdin, output: process.stderr, signal: stop.signal });
    } finally {
      process.removeListener('SIGINT', onSignal);
      await engine.close();
    }
  };

  switch (command) {
    case 'week':
      return print(await weekView(engine, daysOf(values.days, 7)), (v) => renderWeek(v, { paint, run, here: HERE }));
    case 'sessions':
      return print(await engine.receipts({ days: daysOf(values.days, 7) }), (v) => renderSessions(v, { paint, run, now }));
    case 'session': {
      if (!target && !values.last && !values.current) throw new Error(`Which session? skiller session <id>, --last or --current. skiller sessions lists them.`);
      const receipt = values.current ? await currentReceipt(engine, home) : await engine.receipt(target ? await findSession(engine, home, target) : await lastSession(engine));
      const { skills } = values.json || !receipt.unmet.some((u) => u.fix === 'install') ? { skills: [] } : await engine.scan();
      const folderOf = (name: string): string | undefined => skills.find((s) => s.name === name && !s.builtIn)?.copies[0]?.realPath.replace(realpathSync(home), '~');
      return print(receipt, (r) => renderSession(r, { paint, run, now, folderOf }));
    }
    case 'followed': {
      if (!target) throw new Error('Followed which skill? skiller followed <skill>');
      const id = values.session ? await findSession(engine, home, values.session) : await lastSession(engine, target);
      const answer = await asking((ask) => followed(engine, { id, skill: target }, ask));
      if (!answer) return 1;
      const { loaded } = await engine.receipt(id);
      return print({ session: id, ...answer }, (f) => { const next = followedNext(f, { loaded, id, paint, run }); return [...followedLines(f, paint), ...(next.length ? ['', ...next] : [])].join('\n'); });
    }
    case 'review': {
      const view = values.last ? await engine.sessionReview() : await asking((ask) => review(engine, daysOf(values.days, 30), ask));
      return view ? print(view, (v) => renderReview(v, { paint, run })) : 1;
    }
    case 'right':
    case 'wrong': {
      if (!target) throw new Error(`Which finding? skiller ${command} <finding>. skiller review --last lists them.`);
      const right = command === 'right';
      const view = await engine.judgeFinding({ id: target, right });
      const miss = view.misses.find((m) => m.id === target);
      const fix = right && miss ? ` In the app, Sessions adds it to ${miss.skill}'s test.` : '';
      return print(view, (v) => `${right ? 'Marked right.' : 'Marked wrong. It never comes back.'}${fix} So far: ${v.verdicts.right} right, ${v.verdicts.wrong} wrong.`);
    }
    case 'agent': {
      if (target) await engine.updateAgentSettings(target === 't3' ? { backend: 't3' } : { backend: 'acp', agent: target });
      return print(await engine.agentSettings(), (s) => renderAgents(s, { paint, run }));
    }
    case 'card': {
      const save = (page: string, holds: string): number => {
        const file = resolve(values.out ?? 'skiller-card.html');
        if (existsSync(file) && !readFileSync(file, 'utf8').includes('<!-- skiller-card -->')) throw new Error(`${file} is already there and is not a Skiller card. Pick another name with --out.`);
        writeFileSync(file, page);
        console.log(`Wrote ${file}\nOpen it in a browser and press Save PNG. ${holds}`);
        return 0;
      };
      if (values.followed !== undefined) {
        const card = await followedCard(engine, { skill: values.followed, session: values.session ? await findSession(engine, home, values.session) : null, quote: values.quote });
        if (values.json) return print(card, () => '');
        // It names a skill and one of its rules, so what it shows is said before there is a file.
        console.log(followedCardSays(card));
        return save(followedCardPage(card), 'Look before you share it.');
      }
      if (values.quote || values.session) throw new Error('--quote and --session go with --followed <skill>.');
      const days = daysOf(values.days, 30);
      const view = await cardView(engine, days, values.names);
      if (!values.json && (!view.sessions || !view.skills)) throw new Error(view.skills ? `No sessions in ${lastDays(days)}, so there is no number to show yet.` : 'No skills of yours yet, so there is no number to show.');
      if (values.json) return print(view, () => '');
      return save(cardPage(view), `It holds ${view.names.length ? 'numbers and skill names' : 'numbers only'}.`);
    }
    case 'scan': return print(await engine.scan(), printScan);
    case 'overview': return print(await engine.overview(), printOverview);
    case 'workflow':
      if (!target) throw new Error('Which workflow? skiller workflow <skill | skill/playbooks/name.md>');
      return print(await engine.workflow(target), printWorkflow);
    default:
      console.error(`There is no "skiller ${command}". skiller --help lists the commands.`);
      return 1;
  }
}

// `skiller scan | head` closes the pipe early: that is the reader's choice, not an error.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') throw error;
  process.exit(0);
});

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
