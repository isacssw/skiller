// "Does it do the job?" (level 2 of a skill's test): three tasks in plain words, each with "done when", that the
// person can edit. Run says its cap and is the approval of exactly those tasks under that cap. "Without the skill" is
// one more click, and each result says which it was. The drafting chat sits behind a link. No expert controls: the
// cap, trials and pass bar are defaults in the engine (src/engine/evals/work.ts).
import { useCallback, useEffect, useState } from 'react';
import type { WorkTask, WorkTestResult, WorkTestView } from '../../../src/engine/types.ts';
import { bridge } from '../bridge.ts';
import { Button } from './Button.tsx';
import { cx } from './cx.ts';
import { errorText } from './error.ts';
import { InfoTip } from './InfoTip.tsx';
import { Input } from './Input.tsx';
import { TextArea } from './TextArea.tsx';
import { Working } from './Working.tsx';
import { Skeleton } from './Skeleton.tsx';
import { capLine, chatLines, doneLine, fixOffered, isDirty, modeWord, progressLine, runLabel, runOff, taskInputs, taskMark, taskWhyLine, vsLine, whereLine, WORK_NAME } from './work-test.logic.ts';

const TONE = { right: 'text-bone', wrong: 'text-blood-hot', quiet: 'text-grave', up: 'text-bone', down: 'text-blood-hot', same: 'text-fog' } as const;

/** A task's mark: a crisp glyph in a small ring, blood only for a miss. */
const RING = { right: 'border-line-strong bg-ink-hot text-bone', wrong: 'border-blood/50 bg-blood-soft text-blood-hot', quiet: 'border-line text-grave' } as const;
/** A field that sits flat on its card until pointed at or focused. */
const SOFT = 'border-transparent! bg-transparent! px-2! hover:border-line! focus:border-fog! disabled:text-fog';

/** The last view per skill: opened again, it shows at once. */
const seen = new Map<string, WorkTestView>();

/**
 * @public Rendered in the skill drawer by its own change; exported now so both share one contract.
 * A skill's work test. `onRun` gets a run's id when one starts and when a result is opened, so the host can show
 * the run full width. `suiteId` picks a suite other than the skill's own. `onFix` opens the fix dialog on a run whose
 * tasks are not all done, in the drawer; left out where the skill can't be edited or a fix is already open.
 * `revision` changes when the skill does (a fix applied, an Undo): the test is read again, never run again by itself.
 */
export function WorkTest({ name, onRun, onFix, suiteId, revision, onLive }: {
  /** Whether an agent is at work here (drafting the tasks, a run): the drawer marks the tab. */
  onLive?: ((live: boolean) => void) | undefined;
  name: string; onRun: (id: string) => void; onFix?: ((runId: string) => void) | undefined; suiteId?: string | undefined; revision?: string | undefined;
}) {
  const api = bridge().api;
  const key = `${name}\n${suiteId ?? ''}`;
  const [view, setShown] = useState<WorkTestView | undefined>(() => seen.get(key));
  const setView = useCallback((v: WorkTestView) => { seen.set(key, v); setShown(v); }, [key]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [edited, setEdited] = useState<WorkTask[] | null>(null);
  const [chat, setChat] = useState(false);
  const target = suiteId ? { skill: name, suiteId } : { skill: name };

  const read = useCallback(() => {
    api.workTest(suiteId ? { skill: name, suiteId } : { skill: name }).then((v) => { setView(v); setError(undefined); }, (e: unknown) => setError(errorText(e)));
  }, [api, name, suiteId, setView]);
  useEffect(read, [read, revision]);
  const live = view?.state === 'running' || view?.state === 'drafting';
  useEffect(() => { onLive?.(live); }, [live, onLive]);
  useEffect(() => () => onLive?.(false), [onLive]);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(read, 700);
    return () => clearInterval(t);
  }, [live, read]);
  // New tasks from the agent replace unsaved edits only when there are none.
  useEffect(() => { if (view && edited && !isDirty(view.tasks, edited)) setEdited(null); }, [view, edited]);

  const act = (p: Promise<WorkTestView>, after?: (v: WorkTestView) => void) => {
    setBusy(true);
    setError(undefined);
    p.then((v) => { setView(v); after?.(v); }, (e: unknown) => setError(errorText(e))).finally(() => setBusy(false));
  };

  if (!view) return error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : <div role="status" aria-label="Reading the test"><Skeleton lines={3} /></div>;

  const tasks = edited ?? view.tasks;
  const dirty = edited !== null && isDirty(view.tasks, edited);
  const off = runOff(view, dirty);
  const start = (without: boolean) => {
    if (!view.digest) return;
    act(api.runWorkTest({ ...target, digest: view.digest, without }), (v) => { if (v.running) onRun(v.running.runId); });
  };
  const change = (i: number, patch: Partial<WorkTask>) => setEdited(tasks.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  // Where the tasks run, said once when it is the same for all of them; per task when they differ.
  const wheres = tasks.map(whereLine);
  const sharedWhere = wheres.length > 0 && wheres.every((w) => w === wheres[0]) ? wheres[0] : undefined;
  const ready = view.state === 'ready';

  return (
    <section className="space-y-4" data-testid="work-test" data-state={view.state} aria-label={WORK_NAME}>
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-semibold text-bone">{WORK_NAME}</h3>
        <InfoTip label="About this test">
          {view.agent ?? 'Your agent'} does each task in a sandbox with {name} installed. A judge reads the answer and the files against its “done when”; a task on a repository must also pass that repository’s tests. Nothing is written to the skill.
        </InfoTip>
      </div>

      {view.running ? (
        <div className="flex min-h-8 items-center gap-2" data-testid="work-running">
          <Working>{modeWord(view.running.mode)} · {progressLine(view.running)}</Working>
          <Button size="sm" tone="ghost" className="ml-auto" onClick={() => onRun(view.running?.runId ?? '')}>Open</Button>
          <Button size="sm" tone="ghost" disabled={busy} onClick={() => { const id = view.running?.runId; if (id) { setBusy(true); api.cancelRun(id).then(read, (e: unknown) => setError(errorText(e))).finally(() => setBusy(false)); } }}>Cancel</Button>
        </div>
      ) : null}

      {view.latest ? <Result key={view.latest.runId} result={view.latest} onOpen={onRun} onFix={onFix && fixOffered(view.latest) && !view.running ? onFix : undefined} main /> : null}
      {view.without ? <Result key={view.without.runId} result={view.without} onOpen={onRun} main={!view.latest} /> : null}

      {view.state === 'empty' ? (
        <div className="space-y-3" data-testid="work-empty">
          <p className="text-sm text-fog">Your agent does three real tasks with {name}, each with “done when” in plain words.</p>
          {view.draft.status === 'failed' ? <p role="alert" className="text-xs font-medium text-blood-hot" data-testid="work-draft-error">{view.draft.error}</p> : null}
          <Button disabled={busy} onClick={() => act(api.draftWorkTest(target))} data-testid="work-draft">{view.draft.status === 'failed' ? 'Draft again' : 'Test the work'}</Button>
        </div>
      ) : null}

      {view.state === 'drafting' && view.tasks.length === 0 ? (
        <div className="space-y-3">
          <Working testid="work-drafting">{view.agent ?? 'Your agent'} is writing three tasks…</Working>
          {/* Three cards the size of the tasks on their way. */}
          <div aria-hidden className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="rounded-xl border border-line bg-panel p-4">
                <Skeleton className={i === 1 ? 'w-40' : 'w-52'} />
                <Skeleton lines={2} className="mt-4" />
                <div className="mt-4 border-t border-line pt-3"><Skeleton className="w-3/4" /></div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tasks.length > 0 ? (
        <div className="space-y-2">
          {sharedWhere ? <p className="text-xs text-grave" data-testid="work-where">{sharedWhere}</p> : null}
          <ol className="space-y-3" aria-label="Tasks">
            {tasks.map((t, i) => (
              // A card per task: its title, the request, and "Done when" set apart below a hairline. The fields sit
              // flat until you point at or focus one, so three tasks read as tasks, not as a form.
              <li key={t.id} className="rise-in rounded-xl border border-line bg-panel px-4 pt-3 pb-3.5 transition-colors duration-150 focus-within:border-line-strong hover:border-line-strong" data-task={t.id}>
                <div className="flex items-start gap-2.5">
                  <span aria-hidden className="mt-1.5 w-4 shrink-0 text-xs font-medium tabular-nums text-grave">{i + 1}</span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <Input aria-label={`Task ${i + 1} title`} className={cx(SOFT, 'block w-full font-semibold')} value={t.title} disabled={!ready} onChange={(e) => change(i, { title: e.target.value })} />
                    {/* As tall as its text: the whole prompt reads without scrolling. */}
                    <TextArea aria-label={`Task ${i + 1} prompt`} className={cx(SOFT, 'block min-h-10 w-full resize-none! leading-5 field-sizing-content')} rows={2} value={t.prompt} disabled={!ready} onChange={(e) => change(i, { prompt: e.target.value })} />
                  </div>
                </div>
                <label className="mt-2 flex items-start gap-2.5 border-t border-line pt-2.5">
                  <span className="w-4 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block px-2 text-xs font-medium text-grave">Done when</span>
                    <TextArea aria-label={`Task ${i + 1} done when`} className={cx(SOFT, 'block w-full resize-none! leading-5 field-sizing-content')} rows={1} value={t.doneWhen} disabled={!ready} onChange={(e) => change(i, { doneWhen: e.target.value })} />
                  </span>
                </label>
                {sharedWhere ? null : <p className="mt-1.5 pl-[34px] text-xs text-grave">{whereLine(t)}</p>}
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {dirty ? (
        <div className="flex gap-2">
          <Button tone="handle" disabled={busy} onClick={() => act(api.saveWorkTasks({ ...target, tasks: taskInputs(tasks) }), () => setEdited(null))} data-testid="work-save">Save</Button>
          <Button tone="ghost" disabled={busy} onClick={() => setEdited(null)}>Discard</Button>
        </div>
      ) : null}

      {error ? <p role="alert" className="text-xs font-medium text-blood-hot">{error}</p> : null}

      {view.tasks.length > 0 ? (
        // The run bar: Run with its cap, the run without the skill, and the chat; the cap in full below.
        <div className="space-y-2 rounded-xl border border-line bg-void/40 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button tone="handle" disabled={busy || off !== null} title={off ?? capLine(view.cap)} onClick={() => start(false)} data-testid="work-run">{runLabel(view.cap)}</Button>
            {/* After an edit (a fix applied, or by hand) the work test waits for you: it costs real agent time. */}
            {view.latest?.edited && !view.running ? <span className="text-xs text-bone" data-testid="work-edited">Edited since. Run again</span> : null}
            <Button tone="ghost" disabled={busy || off !== null} title={off ?? `The same tasks with ${name} left out`} onClick={() => start(true)} data-testid="work-run-without">Without the skill</Button>
            <button type="button" className="no-drag ml-auto text-xs text-grave underline-offset-2 hover:text-bone hover:underline" aria-expanded={chat} onClick={() => setChat(!chat)} data-testid="work-chat-link">
              {chat ? 'Hide the chat' : 'Change them with the agent'}
            </button>
          </div>
          <p className="text-xs text-grave tabular-nums" data-testid="work-cap">{capLine(view.cap)}. Run approves these tasks under this cap.</p>
          {view.blocked ? <p className="text-xs text-fog" data-testid="work-blocked">{view.blocked}</p> : null}
        </div>
      ) : null}

      {chat && view.tasks.length > 0 ? <Chat suiteId={view.suiteId} link={view.chat.link} busy={view.state === 'drafting'} messages={view.chat.messages} onAsked={read} /> : null}
    </section>
  );
}

function Result({ result: r, onOpen, onFix, main }: { result: WorkTestResult; onOpen: (id: string) => void; onFix?: ((runId: string) => void) | undefined; main: boolean }) {
  const vs = vsLine(r);
  return (
    <div className="rise-in" data-testid={`work-result-${r.mode}`} data-mode={r.mode}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className={cx('font-semibold tracking-tight tabular-nums', main ? 'text-3xl text-bone' : 'text-lg text-fog')} data-testid="work-score">{doneLine(r)}</span>
        <span className="text-xs text-grave">{modeWord(r.mode).toLowerCase()}</span>
        {vs ? <span className={cx('text-sm font-semibold', TONE[vs.tone])} data-testid="work-vs">{vs.text}</span> : null}
        <span className="ml-auto flex shrink-0 gap-2">
          {onFix ? <Button size="sm" tone="handle" onClick={() => onFix(r.runId)} data-testid="work-fix">Fix it</Button> : null}
          <Button size="sm" tone="ghost" onClick={() => onOpen(r.runId)}>Open</Button>
        </span>
      </div>
      {r.partial && r.note ? <p className="mt-1 text-xs text-fog">{r.note}</p> : null}
      {main ? (
        <ul className="mt-3 space-y-1.5">
          {r.tasks.map((t) => {
            const m = taskMark(t.outcome);
            return (
              <li key={t.id} className="flex items-start gap-2.5 text-[13px] leading-5" data-outcome={t.outcome}>
                <span aria-hidden className={cx('grid size-5 shrink-0 place-items-center rounded-full border text-[11px] leading-none font-semibold', RING[m.tone])}>{m.glyph}</span>
                <span className="min-w-0"><span className="text-bone">{t.title}</span>{t.why ? <span className="text-xs text-grave"> · {taskWhyLine(t.why)}</span> : null}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

function Chat({ suiteId, link, busy, messages, onAsked }: { suiteId: string; link: string | null; busy: boolean; messages: number; onAsked: () => void }) {
  const api = bridge().api;
  const [lines, setLines] = useState<ReturnType<typeof chatLines>>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string>();
  const load = useCallback(() => { api.studio(suiteId).then((s) => setLines(chatLines(s.agent.entries)), (e: unknown) => setError(errorText(e))); }, [api, suiteId]);
  // Read again whenever the agent's turn ends or a message lands, even one that finished between two polls.
  useEffect(load, [load, busy, messages]);
  const ask = () => {
    if (!message.trim()) return;
    setError(undefined);
    api.askAgent({ suiteId, message: message.trim() }).then(() => { setMessage(''); load(); onAsked(); }, (e: unknown) => setError(errorText(e)));
  };
  return (
    <div className="space-y-2 rounded-xl border border-line p-3" data-testid="work-chat">
      <ul className="max-h-60 space-y-1.5 overflow-y-auto text-xs">
        {lines.map((l, i) => <li key={i} className={cx('selectable whitespace-pre-wrap', l.who === 'you' ? 'text-fog' : 'text-bone')}><span className="text-grave">{l.who === 'you' ? 'You' : 'Agent'}: </span>{l.text}</li>)}
      </ul>
      {busy ? <Working>The agent is changing the tasks…</Working> : null}
      <div className="flex gap-2">
        <Input className="flex-1" aria-label="Ask the agent to change the tasks" placeholder="Make the last task about…" value={message} onChange={(e) => setMessage(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') ask(); }} />
        <Button disabled={busy || !message.trim()} onClick={ask}>Ask</Button>
      </div>
      {link ? <a className="text-xs text-grave underline-offset-2 hover:text-bone hover:underline" href={link} target="_blank" rel="noreferrer">Open in T3 Code</a> : null}
      {error ? <p role="alert" className="text-xs font-medium text-blood-hot">{error}</p> : null}
    </div>
  );
}
