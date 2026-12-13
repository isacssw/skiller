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
import { InfoTip } from './InfoTip.tsx';
import { Input } from './Input.tsx';
import { TextArea } from './TextArea.tsx';
import { Working } from './Working.tsx';
import { Skeleton } from './Skeleton.tsx';
import { ChatLog, ChatRows } from './chat/ChatLog.tsx';
import { Composer } from './chat/Composer.tsx';
import { WaitingCard } from './chat/WaitingCard.tsx';
import { WorkingLine } from './chat/WorkLog.tsx';
import { chatRows, withoutFences } from './chat/chat.logic.ts';
import { capLine, chatLines, doneLine, fixOffered, isDirty, modeWord, progressLine, runLabel, runOff, taskInputs, taskMark, taskWhyLine, vsLine, whereLine, WORK_NAME } from './work-test.logic.ts';

const TONE = { right: 'text-bone', wrong: 'text-blood-hot', quiet: 'text-grave', up: 'text-bone', down: 'text-blood-hot', same: 'text-fog' } as const;

/** The last view per skill: opened again, it shows at once. */
const seen = new Map<string, WorkTestView>();

/**
 * @public Rendered in the skill drawer by its own change; exported now so both share one contract.
 * A skill's work test. `onRun` gets a run's id when one starts and when a result is opened, so the host can show
 * the run full width. `suiteId` picks a suite other than the skill's own. `onFix` opens the fix dialog on a run whose
 * tasks are not all done, in the drawer; left out where the skill can't be edited or a fix is already open.
 * `revision` changes when the skill does (a fix applied, an Undo): the test is read again, never run again by itself.
 */
export function WorkTest({ name, onRun, onFix, suiteId, revision }: {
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

  return (
    <section className="space-y-4" data-testid="work-test" data-state={view.state} aria-label={WORK_NAME}>
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-semibold text-bone">{WORK_NAME}</h3>
        <InfoTip label="About this test">
          {view.agent ?? 'Your agent'} does each task in a sandbox with {name} installed. A judge reads the answer and the files against its “done when”; a task on a repository must also pass that repository’s tests. Nothing is written to the skill.
        </InfoTip>
      </div>

      {view.running ? (
        <div className="flex items-center gap-2" data-testid="work-running">
          <Working>{modeWord(view.running.mode)} · {progressLine(view.running)}</Working>
          <Button size="sm" tone="ghost" className="ml-auto" onClick={() => onRun(view.running?.runId ?? '')}>Open</Button>
          <Button size="sm" tone="ghost" disabled={busy} onClick={() => { const id = view.running?.runId; if (id) { setBusy(true); api.cancelRun(id).then(read, (e: unknown) => setError(errorText(e))).finally(() => setBusy(false)); } }}>Cancel</Button>
        </div>
      ) : null}

      {view.latest ? <Result result={view.latest} onOpen={onRun} onFix={onFix && fixOffered(view.latest) && !view.running ? onFix : undefined} main /> : null}
      {view.without ? <Result result={view.without} onOpen={onRun} main={!view.latest} /> : null}

      {view.state === 'empty' ? (
        <div className="space-y-3" data-testid="work-empty">
          <p className="text-sm text-fog">Your agent does three real tasks with {name}, each with “done when” in plain words.</p>
          {view.draft.status === 'failed' ? <p role="alert" className="text-xs font-medium text-blood-hot" data-testid="work-draft-error">{view.draft.error}</p> : null}
          <Button disabled={busy} onClick={() => act(api.draftWorkTest(target))} data-testid="work-draft">{view.draft.status === 'failed' ? 'Draft again' : 'Test the work'}</Button>
        </div>
      ) : null}

      {view.state === 'drafting' && view.tasks.length === 0 ? <Working testid="work-drafting">{view.agent ?? 'Your agent'} is writing three tasks…</Working> : null}

      {tasks.length > 0 ? (
        <ol className="space-y-3" aria-label="Tasks">
          {tasks.map((t, i) => (
            <li key={t.id} className="flex flex-col gap-1.5 rounded-xl border border-line p-3" data-task={t.id}>
              <Input aria-label={`Task ${i + 1} title`} className="block w-full font-medium" value={t.title} disabled={view.state !== 'ready'} onChange={(e) => change(i, { title: e.target.value })} />
              {/* As tall as its text: the whole prompt reads without scrolling. */}
              <TextArea aria-label={`Task ${i + 1} prompt`} className="block min-h-16 w-full resize-none! field-sizing-content" rows={3} value={t.prompt} disabled={view.state !== 'ready'} onChange={(e) => change(i, { prompt: e.target.value })} />
              <label className="flex items-start gap-2 text-xs text-grave">
                <span className="shrink-0 pt-2">Done when</span>
                <TextArea aria-label={`Task ${i + 1} done when`} className="min-w-0 flex-1 resize-none! field-sizing-content" rows={1} value={t.doneWhen} disabled={view.state !== 'ready'} onChange={(e) => change(i, { doneWhen: e.target.value })} />
              </label>
              <p className="text-[11px] text-grave">{whereLine(t)}</p>
            </li>
          ))}
        </ol>
      ) : null}

      {dirty ? (
        <div className="flex gap-2">
          <Button tone="handle" disabled={busy} onClick={() => act(api.saveWorkTasks({ ...target, tasks: taskInputs(tasks) }), () => setEdited(null))} data-testid="work-save">Save</Button>
          <Button tone="ghost" disabled={busy} onClick={() => setEdited(null)}>Discard</Button>
        </div>
      ) : null}

      {error ? <p role="alert" className="text-xs font-medium text-blood-hot">{error}</p> : null}

      {view.tasks.length > 0 ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button tone="handle" disabled={busy || off !== null} title={off ?? capLine(view.cap)} onClick={() => start(false)} data-testid="work-run">{runLabel(view.cap)}</Button>
            {/* After an edit (a fix applied, or by hand) the work test waits for you: it costs real agent time. */}
            {view.latest?.edited && !view.running ? <span className="text-xs text-bone" data-testid="work-edited">Edited since. Run again</span> : null}
            <Button tone="ghost" disabled={busy || off !== null} title={off ?? `The same tasks with ${name} left out`} onClick={() => start(true)} data-testid="work-run-without">Without the skill</Button>
            <button type="button" className="no-drag ml-auto text-xs text-grave underline-offset-2 hover:text-bone hover:underline" aria-expanded={chat} onClick={() => setChat(!chat)} data-testid="work-chat-link">
              {chat ? 'Hide the chat' : 'Change them with the agent'}
            </button>
          </div>
          <p className="text-[11px] text-grave" data-testid="work-cap">{capLine(view.cap)}. Run approves these tasks under this cap.</p>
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
    <div data-testid={`work-result-${r.mode}`} data-mode={r.mode}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className={cx('font-semibold tabular-nums', main ? 'text-3xl text-bone' : 'text-lg text-fog')} data-testid="work-score">{doneLine(r)}</span>
        <span className="text-xs text-grave">{modeWord(r.mode).toLowerCase()}</span>
        {vs ? <span className={cx('text-sm font-semibold', TONE[vs.tone])} data-testid="work-vs">{vs.text}</span> : null}
        <span className="ml-auto flex shrink-0 gap-2">
          {onFix ? <Button size="sm" tone="handle" onClick={() => onFix(r.runId)} data-testid="work-fix">Fix it</Button> : null}
          <Button size="sm" tone="ghost" onClick={() => onOpen(r.runId)}>Open</Button>
        </span>
      </div>
      {r.partial && r.note ? <p className="mt-1 text-xs text-fog">{r.note}</p> : null}
      {main ? (
        <ul className="mt-2 space-y-1">
          {r.tasks.map((t) => {
            const m = taskMark(t.outcome);
            return (
              <li key={t.id} className="flex gap-2 text-xs" data-outcome={t.outcome}>
                <span aria-hidden className={cx('w-3 shrink-0 font-semibold', TONE[m.tone])}>{m.glyph}</span>
                <span className="min-w-0"><span className="text-bone">{t.title}</span>{t.why ? <span className="text-grave"> · {taskWhyLine(t.why)}</span> : null}</span>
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
 * stream in, with a clock and Stop (Esc); a question it waits on is answered right here. The composer stays pinned
 * to the drawer's bottom edge while the chat is in view.
 */
function Chat({ suiteId, link, busy, messages, onAsked }: { suiteId: string; link: string | null; busy: boolean; messages: number; onAsked: () => void }) {
  const api = bridge().api;
  const [agent, setAgent] = useState<StudioView['agent']>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const load = useCallback(() => { api.studio(suiteId).then((s) => setAgent(s.agent), (e: unknown) => setError(errorText(e))); }, [api, suiteId]);
  // Read again whenever the agent's turn ends or a message lands, even one that finished between two polls.
  useEffect(load, [load, busy, messages]);
  const going = agent?.status === 'running' || agent?.status === 'waiting';
  const working = busy || going || sending;
  // While it works, often enough that its reply reads as it is written.
  useEffect(() => {
    if (!busy && !going) return;
    const t = setInterval(load, 400);
    return () => clearInterval(t);
  }, [busy, going, load]);
  useEffect(() => { if (!working) setStopping(false); }, [working]);
  // Opened: the chat comes into view, its composer ready.
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }); }, []);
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
    <div ref={box} className="rounded-xl border border-line" data-testid="work-chat">
      <ChatLog label="Chat with the agent" className="px-3 [&_.chat-scroll]:max-h-[min(26rem,52vh)]"
        composer={(
          <div className="sticky bottom-0 z-10 -mx-3 rounded-b-xl bg-panel px-3 pb-2">
            <Composer label="Ask the agent to change the tasks" sendLabel="Ask" placeholder="Make the last task about…" value={message} onChange={setMessage} onSend={ask}
              busy={working} onStop={working && !sending ? stop : undefined}>
              {link ? <a className="text-grave underline-offset-2 hover:text-bone hover:underline" href={link} target="_blank" rel="noreferrer">Open in T3 Code</a> : null}
            </Composer>
            {error ? <p role="alert" className="pt-1 text-xs font-medium text-blood-hot">{error}</p> : null}
          </div>
        )}>
        {agent ? <ChatRows rows={rows} /> : <Skeleton lines={2} />}
        {working ? <WorkingLine since={since} stopping={stopping} onStop={!sending ? stop : undefined} /> : null}
        {waiting ? <WaitingCard waiting={waiting} onAnswer={(answers) => { api.answerAgent({ suiteId, requestId: waiting.requestId, answers }).then((v) => setAgent(v.agent), (e: unknown) => setError(errorText(e))); }} /> : null}
      </ChatLog>
    </div>
  );
}
