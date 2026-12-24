// "Does it do the job?" (level 2 of a skill's test): three tasks in plain words, each with "done when", that the
// person can edit. Run says its cap and is the approval of exactly those tasks under that cap. "Without the skill" is
// one more click, and each result says which it was. The drafting chat sits behind a link. No expert controls: the
// cap, trials and pass bar are defaults in the engine (src/engine/evals/work.ts).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { StudioView, WorkTask, WorkTestResult, WorkTestView } from '../../../src/engine/types.ts';
import { bridge } from '../bridge.ts';
import { Button } from './Button.tsx';
import { cx } from './cx.ts';
import { errorText } from './error.ts';
import { TextArea } from './TextArea.tsx';
import { Working } from './Working.tsx';
import { Skeleton } from './Skeleton.tsx';
import { ChatIcon } from './chat/ChatIcon.tsx';
import { ChatLog, ChatRows } from './chat/ChatLog.tsx';
import { Composer } from './chat/Composer.tsx';
import { WaitingCard } from './chat/WaitingCard.tsx';
import { WorkingLine } from './chat/WorkLog.tsx';
import { chatRows, withoutFences } from './chat/chat.logic.ts';
import { capLine, chatLines, compareLabel, doneLine, fixOffered, isDirty, modeWord, progressLine, runLabel, runOff, taskInputs, taskMark, taskWhyLine, vsLine, whereLine, WORK_NAME } from './work-test.logic.ts';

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
export function WorkTest({ name, onRun, onFix, suiteId, revision, onLive, onFocus, calm = false, lead = false }: {
  /** Another step owns the drawer's one primary (an edit waiting for review): nothing here is bone. */
  calm?: boolean;
  /** The only test this skill has (it loads only when asked): drafting it is the tab's one primary. */
  lead?: boolean;
  /** Whether an agent is at work here (drafting the tasks, a run): the drawer marks the tab. */
  onLive?: ((live: boolean) => void) | undefined;
  /** Whether the work test is the job in front of you (it has tasks, or is drafting them): the quick test above folds. */
  onFocus?: ((focus: boolean) => void) | undefined;
  name: string; onRun: (id: string) => void; onFix?: ((runId: string) => void) | undefined; suiteId?: string | undefined; revision?: string | undefined;
}) {
  const api = bridge().api;
  const key = `${name}\n${suiteId ?? ''}`;
  const [view, setShown] = useState<WorkTestView | undefined>(() => seen.get(key));
  const setView = useCallback((v: WorkTestView) => { seen.set(key, v); setShown(v); }, [key]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [edited, setEdited] = useState<WorkTask[] | null>(null);
  // The tasks read as text; Edit turns them into fields until Save or Cancel.
  const [editing, setEditing] = useState(false);
  const [chat, setChat] = useState(false);
  // In a short window the tasks fold while you chat, so the chat gets the height; this opens them again.
  const [peek, setPeek] = useState(false);
  const top = useRef<HTMLElement>(null);
  const target = suiteId ? { skill: name, suiteId } : { skill: name };

  const read = useCallback(() => {
    api.workTest(suiteId ? { skill: name, suiteId } : { skill: name }).then((v) => { setView(v); setError(undefined); }, (e: unknown) => setError(errorText(e)));
  }, [api, name, suiteId, setView]);
  useEffect(read, [read, revision]);
  const live = view?.state === 'running' || view?.state === 'drafting';
  useEffect(() => { onLive?.(live); }, [live, onLive]);
  useEffect(() => () => onLive?.(false), [onLive]);
  const focus = view !== undefined && (view.tasks.length > 0 || view.state === 'drafting');
  useEffect(() => { onFocus?.(focus); }, [focus, onFocus]);
  useEffect(() => () => onFocus?.(false), [onFocus]);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(read, 700);
    return () => clearInterval(t);
  }, [live, read]);
  // New tasks from the agent replace unsaved edits only when there are none.
  useEffect(() => { if (view && edited && !isDirty(view.tasks, edited)) setEdited(null); }, [view, edited]);
  // A task the agent just changed: a spirit ring that fades, so you see which one.
  const flash = useChanged(view?.tasks);
  // The tasks arriving, or the chat opening: the section lands with its heading just under the tabs, never a row
  // half under them, so the tasks, the chat and its composer are on screen together.
  const hadTasks = useRef<boolean | null>(null);
  const hasTasks = view === undefined ? null : view.tasks.length > 0;
  useEffect(() => {
    const was = hadTasks.current;
    hadTasks.current = hasTasks;
    if ((was === false && hasTasks) || chat) top.current?.scrollIntoView({ block: 'start' });
  }, [hasTasks, chat]);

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
  // Where the tasks run, said once (on the heading's hover) when it is the same for all of them; per task when they differ.
  const wheres = tasks.map(whereLine);
  const sharedWhere = wheres.length > 0 && wheres.every((w) => w === wheres[0]) ? wheres[0] : undefined;
  const ready = view.state === 'ready';
  const stopEditing = () => { setEdited(null); setEditing(false); };
  const fixable = onFix && view.latest && fixOffered(view.latest) && !view.running ? onFix : undefined;
  // One bone button: Fix it when the last run missed, else Run while there is no fresh result, else (all done with
  // the skill) the comparison without it.
  const runNext = !calm && !fixable && (!view.latest || view.latest.edited);
  const compareNext = !calm && !fixable && !runNext && !view.running && view.latest !== null && view.latest.done === view.latest.of && view.without === null;
  const hasResult = view.latest !== null || view.without !== null;
  // While you chat, each task reads whole and only its "done when" folds, so the chat and its composer stay on screen.
  const compact = chat && !editing;
  // Once a result names the tasks, its rows open to each task: never two lists of the same tasks.
  const shown = editing || compact || !hasResult;
  const about = [`${view.agent ?? 'Your agent'} does each task in a sandbox with ${name} installed. A judge reads the answer and the files against its “done when”; a task on a repository must also pass that repository’s tests. Nothing is written to the skill.`, sharedWhere].filter(Boolean).join('\n');

  return (
    <section ref={top} className="scroll-mt-4 space-y-4" data-testid="work-test" data-state={view.state} aria-label={WORK_NAME}>
      <div className="flex min-h-8 items-center gap-2">
        <h3 className="text-sm font-semibold text-bone" title={about} data-testid="work-about">{WORK_NAME}</h3>
        {/* The drafting chat, named: it changes the tasks, as Edit does. */}
        {view.tasks.length > 0 && !chat && !editing ? (
          <Button size="sm" tone="ghost" className="ml-auto gap-1.5" aria-expanded={false} onClick={() => setChat(true)} data-testid="work-chat-link">
            <ChatIcon name="agent" size={14} className="shrink-0" />Ask agent
          </Button>
        ) : null}
        {/* Edit: the tasks become fields; Save keeps them, Cancel puts them back. */}
        {tasks.length > 0 ? (editing ? (
          <span className="ml-auto flex gap-2">
            <Button size="sm" tone="ghost" disabled={busy} onClick={stopEditing}>{dirty ? 'Discard' : 'Cancel'}</Button>
            {dirty ? <Button size="sm" tone="handle" disabled={busy} onClick={() => act(api.saveWorkTasks({ ...target, tasks: taskInputs(tasks) }), () => { setEdited(null); setEditing(false); })} data-testid="work-save">Save</Button> : null}
          </span>
        ) : <Button size="sm" tone="ghost" className={chat ? 'ml-auto' : undefined} disabled={!ready || busy} onClick={() => setEditing(true)} data-testid="work-edit">Edit</Button>) : null}
      </div>

      {view.running ? (
        <div className="flex min-h-8 items-center gap-2" data-testid="work-running">
          <Working>{modeWord(view.running.mode)} · {progressLine(view.running)}</Working>
          <Button size="sm" tone="ghost" className="ml-auto" onClick={() => onRun(view.running?.runId ?? '')}>Open</Button>
          <Button size="sm" tone="ghost" disabled={busy} onClick={() => { const id = view.running?.runId; if (id) { setBusy(true); api.cancelRun(id).then(read, (e: unknown) => setError(errorText(e))).finally(() => setBusy(false)); } }}>Cancel</Button>
        </div>
      ) : null}

      {view.latest ? <Result key={view.latest.runId} result={view.latest} tasks={view.tasks} onOpen={onRun} onFix={fixable} main /> : null}
      {view.without ? <Result key={view.without.runId} result={view.without} tasks={view.tasks} onOpen={onRun} main={!view.latest} /> : null}

      {view.state === 'empty' ? (
        <div className="space-y-3" data-testid="work-empty">
          {view.draft.status === 'failed' ? <p role="alert" className="text-xs font-medium text-blood-hot" data-testid="work-draft-error">{view.draft.error}</p> : null}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button tone={lead && !calm ? 'primary' : 'handle'} disabled={busy} onClick={() => act(api.draftWorkTest(target))} data-testid="work-draft">{view.draft.status === 'failed' ? 'Draft again' : 'Test the work'}</Button>
            <span className="text-xs text-grave tabular-nums" data-testid="work-intro">3 real tasks</span>
          </div>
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

      {tasks.length > 0 && shown && compact ? (
        // Short window, chatting: the tasks as one row; a ring on it when the agent changes one.
        <button type="button" className="no-drag relative hidden min-h-9 w-full items-center gap-2 rounded-xl border border-line px-3 text-left text-[13px] text-fog hover:border-line-strong hover:text-bone short:flex"
          aria-expanded={peek} onClick={() => setPeek(!peek)} data-testid="work-tasks-fold">
          <Flash on={flash.size > 0} />
          <ChatIcon name="chevron" size={12} className={cx('shrink-0 text-grave transition-transform duration-150', peek && 'rotate-90')} />
          {tasks.length} tasks
        </button>
      ) : null}

      {tasks.length > 0 && shown ? (
        <ol className={compact ? cx('divide-y divide-line rounded-xl border border-line', !peek && 'short:hidden') : 'space-y-3'} aria-label="Tasks">
          {tasks.map((t, i) => compact ? (
            // While chatting: each request whole, its "done when" on hover, so the chat has room under them.
            <li key={t.id} className="relative flex items-start gap-2.5 px-3 py-2 text-[13px] leading-5" data-task={t.id} title={`→ ${t.doneWhen}`}>
              <Flash on={flash.has(t.id)} />
              <span aria-hidden className="w-4 shrink-0 text-xs font-medium tabular-nums text-grave">{i + 1}</span>
              <span className="selectable min-w-0 flex-1 break-words text-bone" aria-label={`${t.title}: ${t.prompt}`} data-title={t.title} data-field="prompt">{t.prompt}</span>
            </li>
          ) : (
            // A card per task: the request, and "done when" set apart below a hairline.
            <li key={t.id} className="rise-in relative rounded-xl border border-line bg-panel px-4 pt-3 pb-3.5 transition-colors duration-150 focus-within:border-line-strong" data-task={t.id}>
              <Flash on={flash.has(t.id)} />
              <div className="flex items-start gap-2.5">
                <span aria-hidden className={cx('w-4 shrink-0 text-xs font-medium tabular-nums text-grave', editing ? 'mt-1.5' : 'mt-0.5')}>{i + 1}</span>
                {editing ? (
                  <div className="min-w-0 flex-1 space-y-1">
                    {/* Every field grows with its text: a long title wraps, never cut mid-word. */}
                    <TextArea aria-label={`Task ${i + 1} title`} className={cx(SOFT, 'block min-h-8 w-full resize-none! font-semibold leading-5 field-sizing-content')} rows={1} value={t.title} disabled={!ready} onChange={(e) => change(i, { title: e.target.value })} />
                    <TextArea aria-label={`Task ${i + 1} prompt`} className={cx(SOFT, 'block min-h-10 w-full resize-none! leading-5 field-sizing-content')} rows={2} value={t.prompt} disabled={!ready} onChange={(e) => change(i, { prompt: e.target.value })} />
                  </div>
                ) : (
                  // Read, a task is what the agent is asked and how it is judged; its short title (the name results
                  // use) is on hover and in Edit.
                  <p className="selectable min-w-0 flex-1 text-[13px] leading-5 whitespace-pre-wrap break-words text-bone" title={t.title} aria-label={`${t.title}: ${t.prompt}`} data-title={t.title} data-field="prompt">{t.prompt}</p>
                )}
              </div>
              <div className="mt-2 flex items-start gap-2.5 border-t border-line pt-2.5">
                <span className="w-4 shrink-0" />
                {editing ? (
                  <label className="min-w-0 flex-1">
                    <span className="block px-2 text-xs font-medium text-grave">Done when</span>
                    <TextArea aria-label={`Task ${i + 1} done when`} className={cx(SOFT, 'block w-full resize-none! leading-5 field-sizing-content')} rows={1} value={t.doneWhen} disabled={!ready} onChange={(e) => change(i, { doneWhen: e.target.value })} />
                  </label>
                ) : (
                  // The arrow reads as "done when"; screen readers hear the words.
                  <p className="selectable flex min-w-0 flex-1 gap-1.5 text-[13px] leading-5 break-words text-fog" title="Done when">
                    <span aria-hidden className="text-grave">→</span><span className="sr-only">Done when: </span><span className="whitespace-pre-wrap" data-field="done">{t.doneWhen}</span>
                  </p>
                )}
              </div>
              {sharedWhere ? null : <p className="mt-1.5 pl-[26px] text-xs text-grave">{whereLine(t)}</p>}
            </li>
          ))}
        </ol>
      ) : null}

      {error ? <p role="alert" className="text-xs font-medium text-blood-hot">{error}</p> : null}

      {chat && view.tasks.length > 0 ? <Chat suiteId={view.suiteId} link={view.chat.link} busy={view.state === 'drafting'} messages={view.chat.messages} onAsked={read} onClose={() => setChat(false)} /> : null}

      {view.tasks.length > 0 ? (
        // The run bar, pinned to the drawer's bottom edge while the tasks scroll: Run (its cap in full on hover), the
        // run without the skill, and the chat. Run is the approval of exactly these tasks under that cap.
        // Its panel reaches the drawer's edges, so nothing scrolls past beside it; its rule stops where the content does.
        <div className="sticky bottom-0 z-10 -mx-6 bg-panel px-6 pb-4" data-testid="work-bar">
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <Button tone={runNext ? 'primary' : 'handle'} disabled={busy || off !== null} title={off ?? `${capLine(view.cap)}. Run approves these tasks under this cap.`} onClick={() => start(false)} data-testid="work-run">{runLabel(view.cap)}</Button>
            {/* After an edit (a fix applied, or by hand) the work test waits for you: it costs real agent time. */}
            {view.latest?.edited && !view.running ? <span className="text-xs text-bone" data-testid="work-edited">Edited since. Run again</span> : null}
            {/* What it does and costs, before you start it; the one next step once every task is done with the skill. */}
            <Button tone={compareNext ? 'primary' : 'ghost'} disabled={busy || off !== null} title={off ?? `The same tasks with ${name} left out, to see what the skill adds. ${capLine(view.cap)}.`} onClick={() => start(true)} data-testid="work-run-without">{compareLabel(view.cap)}</Button>
          </div>
          {view.blocked ? <p className="mt-2 text-xs text-fog" data-testid="work-blocked">{view.blocked}</p> : null}
        </div>
      ) : null}
    </section>
  );
}

/** The tasks whose words changed since the last read (not the first): held a moment, so a ring can show and fade. */
function useChanged(tasks: WorkTask[] | undefined): Set<string> {
  const before = useRef<Map<string, string> | null>(null);
  const [changed, setChanged] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!tasks) return;
    const now = new Map(tasks.map((t) => [t.id, `${t.prompt}\n${t.doneWhen}`]));
    const was = before.current;
    before.current = now;
    if (!was || was.size === 0) return;
    const ids = [...now].filter(([id, words]) => was.get(id) !== words).map(([id]) => id);
    if (ids.length === 0) return;
    setChanged(new Set(ids));
    const t = setTimeout(() => setChanged(new Set()), 150);
    return () => clearTimeout(t);
  }, [tasks]);
  return changed;
}

/** A spirit ring over a card that fades out over 600 ms (at once under reduced motion). */
function Flash({ on }: { on: boolean }) {
  return <span aria-hidden data-flash={on || undefined} className={cx('pointer-events-none absolute inset-0 rounded-[inherit] ring-2 ring-spirit/70 transition-opacity ease-(--ease-out)', on ? 'opacity-100 duration-0' : 'opacity-0 duration-[600ms]')} />;
}

/**
 * A run's result: the score (a click opens the result in full), and one row per task that opens to its request and
 * "done when" right here.
 */
function Result({ result: r, tasks, onOpen, onFix, main }: { result: WorkTestResult; tasks: WorkTask[]; onOpen: (id: string) => void; onFix?: ((runId: string) => void) | undefined; main: boolean }) {
  const vs = vsLine(r);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="rise-in" data-testid={`work-result-${r.mode}`} data-mode={r.mode}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <button type="button" className={cx('no-drag -mx-1 rounded-lg px-1 font-semibold tracking-tight tabular-nums hover:bg-ink', main ? 'text-3xl text-bone' : 'text-lg text-fog hover:text-bone')} title="Open result" onClick={() => onOpen(r.runId)} data-testid="work-score">{doneLine(r)}</button>
        <span className="text-xs text-grave">{modeWord(r.mode).toLowerCase()}</span>
        {vs ? <span className={cx('text-sm font-semibold', TONE[vs.tone])} data-testid="work-vs">{vs.text}</span> : null}
        {onFix ? <Button size="sm" tone="primary" className="ml-auto shrink-0" onClick={() => onFix(r.runId)} data-testid="work-fix">Fix it</Button> : null}
      </div>
      {r.partial && r.note ? <p className="mt-1 text-xs text-fog">{r.note}</p> : null}
      {main ? (
        <ul className="mt-3 space-y-0.5" aria-label="Task results">
          {r.tasks.map((t) => {
            const m = taskMark(t.outcome);
            const task = tasks.find((x) => x.id === t.id);
            const isOpen = open === t.id;
            const why = taskWhyLine(t.why);
            const row = (
              <>
                <span aria-hidden className={cx('grid size-5 shrink-0 place-items-center rounded-full border text-[11px] leading-none font-semibold', RING[m.tone])}>{m.glyph}</span>
                <span className="min-w-0 flex-1"><span className="text-bone">{t.title}</span>{why ? <span className="text-xs text-grave"> · {why}</span> : null}</span>
                {task ? <ChatIcon name="chevron" size={12} className={cx('mt-1 shrink-0 text-grave transition-transform duration-150', isOpen && 'rotate-90')} /> : null}
              </>
            );
            return (
              <li key={t.id} className="text-[13px] leading-5" data-outcome={t.outcome}>
                {task ? (
                  <button type="button" className="no-drag -mx-1.5 flex w-[calc(100%+12px)] items-start gap-2.5 rounded-lg px-1.5 py-1 text-left hover:bg-ink" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : t.id)} data-testid="work-result-task">{row}</button>
                ) : <div className="flex items-start gap-2.5 py-1">{row}</div>}
                {task ? (
                  <div className="fold" data-open={isOpen || undefined} inert={!isOpen}>
                    <div>
                      <div className="ml-[30px] space-y-1 pt-0.5 pb-2" data-task-detail={t.id}>
                        <p className="selectable whitespace-pre-wrap break-words text-fog">{task.prompt}</p>
                        <p className="selectable flex gap-1.5 break-words text-grave"><span aria-hidden>→</span><span className="sr-only">Done when: </span><span className="whitespace-pre-wrap">{task.doneWhen}</span></p>
                      </div>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

/** The drafting chat's messages: your requests in plain words (Skiller's briefs left out), the agent's replies without the tasks' JSON. */
const SAY = {
  you: (text: string) => chatLines([{ role: 'user', text }])[0]?.text ?? null,
  agent: (text: string) => withoutFences(text) || null,
};

/**
 * "Change them with the agent": the drafting agent's conversation as a chat. While it works, its tools and its reply
 * stream in, with a clock and Stop (Esc); a question it waits on is answered right here. The log keeps one height
 * and scrolls inside, so the composer and Run under it stay on screen.
 */
function Chat({ suiteId, link, busy, messages, onAsked, onClose }: { suiteId: string; link: string | null; busy: boolean; messages: number; onAsked: () => void; onClose: () => void }) {
  const api = bridge().api;
  const [agent, setAgent] = useState<StudioView['agent']>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const load = useCallback(() => { api.studio(suiteId).then((s) => setAgent(s.agent), (e: unknown) => setError(errorText(e))); }, [api, suiteId]);
  // Read again whenever the agent's turn ends or a message lands, even one that finished between two polls.
  useEffect(load, [load, busy, messages]);
  const going = agent?.status === 'running' || agent?.status === 'waiting';
  const working = busy || going || sending;
  // While it works, often enough that its reply reads as it is written.
  useEffect(() => {
    if (!busy && !going) return;
    const t = setInterval(load, 200);
    return () => clearInterval(t);
  }, [busy, going, load]);
  useEffect(() => { if (!working) setStopping(false); }, [working]);
  const rows = agent ? chatRows(agent.entries, going ? agent.live : null, SAY) : [];
  const since = [...(agent?.entries ?? [])].reverse().find((e) => e.role === 'user')?.at;
  const ask = () => {
    const text = message.trim();
    if (!text) return;
    setError(undefined);
    setSending(true);
    api.askAgent({ suiteId, message: text }).then((v) => { setMessage(''); setAgent(v.agent); onAsked(); }, (e: unknown) => setError(errorText(e))).finally(() => setSending(false));
  };
  const stop = () => {
    setStopping(true);
    api.endDraft(suiteId).then((v) => { setAgent(v.agent); onAsked(); }, (e: unknown) => { setError(errorText(e)); setStopping(false); });
  };
  const waiting = agent?.status === 'waiting' ? agent.waiting[0] : undefined;
  return (
    <div className="rounded-xl border border-line" data-testid="work-chat">
      {/* Its own header: what it is, and ✕ to put it away. */}
      <div className="flex h-9 items-center gap-2 border-b border-line pr-1.5 pl-3">
        <ChatIcon name="agent" size={14} className="text-grave" />
        <span className="text-xs font-medium text-fog">Ask agent</span>
        <button type="button" className="no-drag ml-auto grid size-7 place-items-center rounded-lg text-grave hover:bg-ink hover:text-bone" aria-label="Hide the chat" title="Hide the chat" onClick={onClose} data-testid="work-chat-close">
          <svg aria-hidden viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>
      {/* The log keeps one height (not the kit's flex: 1, which would let it grow): it scrolls inside, so the composer
          and Run stay on screen down to 600 px high, where the tasks above fold to one row to give it room. */}
      <ChatLog label="Chat with the agent" className="px-3 [&_.chat-scroll]:h-[clamp(5rem,100vh-24rem,14rem)] [&_.chat-scroll]:flex-none"
        composer={(
          <div className="-mx-3 rounded-b-xl bg-panel px-3 pb-2">
            <Composer label="Ask the agent to change the tasks" sendLabel="Ask" placeholder="Make the last task about…" value={message} onChange={setMessage} onSend={ask}
              busy={working} onStop={working && !sending && !stopping ? stop : undefined}>
              {link ? <a className="text-grave underline-offset-2 hover:text-bone hover:underline" href={link} target="_blank" rel="noreferrer">Open in T3 Code</a> : null}
            </Composer>
            {error ? <p role="alert" className="pt-1 text-xs font-medium text-blood-hot">{error}</p> : null}
          </div>
        )}>
        {agent ? <ChatRows rows={rows} /> : <Skeleton lines={2} />}
        {/* Stop is the composer's own button while it works (Send turns into it): no second Stop here. */}
        {working ? <WorkingLine since={since} stopping={stopping} /> : null}
        {waiting ? <WaitingCard waiting={waiting} onAnswer={(answers) => { api.answerAgent({ suiteId, requestId: waiting.requestId, answers }).then((v) => setAgent(v.agent), (e: unknown) => setError(errorText(e))); }} /> : null}
      </ChatLog>
    </div>
  );
}
