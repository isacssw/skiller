// `skiller followed`, `skiller review`, `skiller wrong` and `skiller right`: the commands that ask your agent. Each says
// first who will read what, and waits for a yes. What it says on the way goes to stderr, so stdout holds only the answer.
import { createInterface } from 'node:readline';
import type { AgentSettingsView, FollowedView, SessionReviewView, SkillerApi } from '../engine/types.ts';
import { COLUMNS, count, cut, lastDays, padEnd, plural, shortId, wrap, type Paint } from './text.ts';

export type Ask = { yes: boolean; tell: (line: string) => void; input: NodeJS.ReadStream; output: NodeJS.WriteStream; everyMs?: number; signal?: AbortSignal };

type Reader = { name: string; /** T3 Code runs the turn on its own server: Skiller can stop waiting for it, not stop it. */ stops: boolean };

/** Who will read it, as Settings has it. */
async function readerOf(engine: Pick<SkillerApi, 'agentSettings'>): Promise<Reader> {
  const s = await engine.agentSettings();
  // T3 Code is the default nobody chose: without it here, only you can say which agent may read this.
  if (!s.configured && !s.t3.installed) {
    const here = s.agents.filter((a) => a.installed);
    throw new Error(here.length ? `Pick the agent that reads it first: ${here.map((a) => `skiller agent ${a.id}`).join(', or ')}.` : 'This needs a coding agent, and none is installed here. skiller agent lists the ones Skiller knows.');
  }
  return s.backend === 't3' ? { name: 'T3 Code', stops: false } : { name: s.agents.find((a) => a.id === s.agent)?.name ?? 'Your agent', stops: true };
}

/** Says what is about to be sent, then asks y/N. With no terminal to answer on, only --yes goes ahead. */
async function agreed(what: string, ask: Ask): Promise<boolean> {
  for (const line of wrap(what)) ask.tell(line);
  if (ask.yes) return true;
  if (!ask.input.isTTY) throw new Error('Nothing was sent. Add --yes to go ahead.');
  // Ctrl-C and Ctrl-D close the question without an answer: that is a no.
  const answer = await new Promise<string>((resolve) => {
    const io = createInterface({ input: ask.input, output: ask.output });
    io.once('close', () => resolve(''));
    io.question('Go ahead? y/N ', (text) => { resolve(text); io.close(); });
  });
  if (/^y(es)?$/i.test(answer.trim())) return true;
  ask.tell('Nothing was sent.');
  return false;
}

/** What Ctrl-C does to what is being waited for, and says of it. */
type OnStop = { stop: () => Promise<unknown>; said: string };

/** `stop` ends the wait here; whether it also ends the agent depends on who runs it. */
const stopping = (reader: Reader, stop: () => Promise<unknown>): OnStop => ({
  stop,
  said: reader.stops ? 'Stopped, and so is the agent.' : `Stopped waiting, and its answer won't be kept. ${reader.name} is still running it: Skiller can't stop a turn there, so stop it in ${reader.name}.`,
});
/** Another Skiller started it: that one runs it, and keeps the answer. */
const joined = (what: string, command: string): OnStop => ({ stop: async () => {}, said: `Stopped waiting. The ${what} is still running in the Skiller that started it (the app, or another terminal). ${command} shows it when it's done.` });

/** Reads the view again until it is no longer running, or Ctrl-C. */
async function untilDone<T>(read: () => Promise<T>, running: (v: T) => boolean, { stop, said }: OnStop, ask: Ask): Promise<T> {
  for (;;) {
    const view = await read();
    if (!running(view)) return view;
    if (ask.signal?.aborted) {
      await stop();
      throw new Error(said);
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ask.everyMs ?? 1000);
      ask.signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
  }
}

/** Null: the person said no. */
export async function followed(engine: Pick<SkillerApi, 'receipt' | 'agentSettings' | 'checkFollowed' | 'cancelSessionReview'>, { id, skill }: { id: string; skill: string }, ask: Ask): Promise<FollowedView | null> {
  const before = await engine.receipt(id);
  if (!before.loaded.some((l) => l.skill === skill)) {
    const did = before.loaded.map((l) => l.skill).join(', ');
    throw new Error(`Session ${shortId(id)} did not load ${skill}, so there is nothing to follow. ${did ? `It loaded ${did}.` : 'It loaded no skill.'}`);
  }
  if (before.followBlocked) throw new Error(before.followBlocked);
  const of = (r: typeof before): FollowedView | undefined => r.followed.find((f) => f.skill === skill);
  let how = joined('check', `skiller session ${shortId(id)}`);
  let now = before;
  if (of(before)?.status === 'running') ask.tell('Another Skiller is checking this already. Waiting for its answer…');
  else {
    const reader = await readerOf(engine);
    if (!await agreed(`${reader.name} will read ${skill} and what was said and done in session ${shortId(id)} ("${cut(before.title, 40)}"). What looks like a password or key is taken out. It goes to that agent under your own sign-in, and nowhere else.`, ask)) return null;
    now = await engine.checkFollowed({ id, skill });
    how = stopping(reader, () => engine.cancelSessionReview({ id, skill }));
    ask.tell('Reading the session…');
  }
  const last = of(now)?.status === 'running' ? of(await untilDone(() => engine.receipt(id), (r) => of(r)?.status === 'running', how, ask)) : of(now);
  if (!last) throw new Error('The agent gave no answer.');
  if (last.status !== 'done') throw new Error(last.error ?? 'The check was stopped.');
  return last;
}

/** Null: the person said no. */
export async function review(engine: Pick<SkillerApi, 'receipts' | 'agentSettings' | 'sessionReview' | 'startSessionReview' | 'cancelSessionReview'>, days: number, ask: Ask): Promise<SessionReviewView | null> {
  const before = await engine.sessionReview();
  if (before.blocked) throw new Error(before.blocked);
  let how = joined('review', 'skiller review --last');
  if (before.status === 'running') ask.tell('Another Skiller is reviewing your sessions already. Waiting for its answer…');
  else {
    const { sessions } = await engine.receipts({ days });
    const prompts = sessions.reduce((n, s) => n + s.prompts, 0);
    if (!prompts) throw new Error(`You typed no prompts in ${lastDays(days)}, so there is nothing to review.`);
    const reader = await readerOf(engine);
    if (!await agreed(`${reader.name} will read the prompts you typed in ${lastDays(days)} (${count(prompts)} in ${plural(sessions.length, 'session')}) and the names and descriptions of your skills. What looks like a password or key is taken out. They go to that agent under your own sign-in, and nowhere else.`, ask)) return null;
    await engine.startSessionReview({ days });
    how = stopping(reader, () => engine.cancelSessionReview());
    ask.tell('Reading your prompts. This can take a few minutes…');
  }
  const view = await untilDone(() => engine.sessionReview(), (v) => v.status === 'running', how, ask);
  if (view.status !== 'done') throw new Error(view.error ?? 'The review was stopped.');
  return view;
}

/** The agents Skiller can ask, and the one it asks now. */
export function renderAgents(s: AgentSettingsView, { paint, run }: { paint: Paint; run: string }): string {
  const rows = [{ id: 't3', name: 'T3 Code', installed: s.t3.installed, missing: null, picked: s.backend === 't3' && (s.configured || s.t3.installed) }, ...s.agents.map((a) => ({ id: a.id, name: a.name, installed: a.installed, missing: a.missing, picked: s.backend === 'acp' && a.id === s.agent }))];
  const picked = rows.find((r) => r.picked);
  return [
    paint.strong(picked ? `${picked.name} reads your sessions when you ask it to.` : 'No agent picked yet.'), '',
    ...rows.map((r) => `  ${padEnd(r.id, 12)}${padEnd(r.name, 15)}${r.picked ? 'picked' : r.installed ? 'ready' : paint.quiet(cut(r.missing ?? 'not installed', COLUMNS - 29))}`),
    '', `Pick one  ${paint.strong(`${run} agent <id>`)}  ${paint.quiet('the app uses the same one for drafts')}`,
  ].join('\n');
}

export function renderReview(v: SessionReviewView, { paint, run }: { paint: Paint; run: string }): string {
  if (v.status === 'none') return `No review yet. ${run} review asks your agent for one.`;
  const quote = (s: string): string => paint.quiet(`"${cut(s, COLUMNS - 6)}"`);
  const text = (s: string): string[] => wrap(s, 0, COLUMNS - 2).map((l) => `  ${l}`);
  const judged = (f: { id: string; right: boolean | null }): string => paint.quiet(`  ${f.id}${f.right === true ? '  you said right' : ''}`);
  const out: string[] = [];
  if (v.status !== 'done') out.push(v.status === 'failed' ? `The last review failed: ${v.error ?? 'no reason given'}` : v.status === 'running' ? 'A review is going. These are from the one before.' : 'The last review was stopped. These are from the one before.', '');
  const read = `${v.judge ?? 'Your agent'} read ${plural(v.read.prompts, 'prompt')} from ${plural(v.read.sessions, 'session')}${v.costUsd === null ? '' : `, $${v.costUsd.toFixed(2)}`}.`;
  if (!v.misses.length && !v.repeats.length) out.push(paint.strong('Nothing to fix: no missed skill, and nothing you keep asking for.'), paint.quiet(read));
  else {
    const found = [v.misses.length ? `${plural(v.misses.length, 'prompt')} should have loaded a skill` : '', v.repeats.length ? `${plural(v.repeats.length, 'request')} you repeat with no skill for ${v.repeats.length === 1 ? 'it' : 'them'}` : ''];
    out.push(paint.strong(found.filter(Boolean).join(', ')), paint.quiet(read));
  }
  for (const m of v.misses) {
    out.push('', `${paint.needs('Missed')}  ${paint.strong(m.skill)}${m.project ? paint.quiet(`  ${m.project}`) : ''}  ${paint.quiet(shortId(m.session))}`);
    out.push(`  ${quote(m.quote)}`, ...text(m.why), judged(m));
  }
  for (const r of v.repeats) {
    out.push('', `Repeated  ${paint.strong(cut(r.title, 48))}  ${paint.quiet(plural(r.sessions.length, 'session'))}`);
    for (const s of r.sessions.slice(0, 3)) out.push(`  ${quote(s.quote)}`);
    out.push(...text(r.why), ...text(`A skill for it: ${r.suggested.name}. ${r.suggested.description}`), judged(r));
  }
  const first = [...v.misses, ...v.repeats].find((f) => f.right === null);
  if (first) out.push('', `Next  ${paint.strong(`${run} right ${first.id}`)}  ${paint.quiet('or wrong: it never comes back')}`);
  return out.join('\n');
}
