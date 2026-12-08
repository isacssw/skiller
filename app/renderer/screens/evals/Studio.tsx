import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { EvalSuite, EvalTask, RubricCriterion, SuiteContent } from '../../../../src/engine/model.ts';
import type { ApprovalSummary, StudioView, TestPlanView, TestView } from '../../../../src/engine/types.ts';
import type { WaitingQuestion } from '../../../../src/engine/agent/backend.ts';
import { bridge } from '../../bridge.ts';
import { Badge, Button, Dialog, Eyebrow, InfoTip, Input, LoopStepper, Markdown, PageHeader, Segmented, SkillsTouch, StateMark, TextArea, Tile, cx, latestStep } from '../../ui/index.ts';
import type { EvalOpen } from '../../shell/nav.logic.ts';
import {
  CHECK_LABEL, TEST_DRAFT_HELP, agentName, approvalCheckLines, qaProofLine, applyEdit, clock, contentOf, conversationText, draftMilestones, duration, fixtureLine, limitsLine, money, passPolicyLine, rubricCount, testRepoLines,
  noticeLabel, toolsWords, withoutRepeats, runCounts, runRowStatus, runStatusWord, studioBusy, studioLine, suiteGlanceLine, summaryState, taskMeta, trialsEstimate, trialsTotal, turnStartedAt, versionDiff, type SuiteEdit,
  namesLine, noReferenceLine, refGroups, studioLoop, foldToolRuns,
} from './evals.logic.ts';
import { usePoll } from './usePoll.ts';

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const MARK_TONE = { bone: 'text-bone', blood: 'text-blood-hot', fog: 'text-fog', grave: 'text-grave' } as const;

/** The time now, read again every second while `ticking`. */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

/** How long the agent's current turn has run, and what it is doing now: "3:05 · Read SKILL.md". `clockOnly`: just the time. */
function Working({ agent, clockOnly }: { agent: StudioView['agent']; clockOnly?: boolean }) {
  const working = agent.status === 'running';
  const now = useNow(working);
  const started = turnStartedAt(agent);
  const step = clockOnly ? null : latestStep(agent);
  return (
    <span data-testid="agent-working">
      {started !== null ? <span className="tabular-nums">{clock(now - started)}</span> : 'Starting…'}
      {started !== null && !clockOnly ? <> · {step ?? 'working'}</> : null}
    </span>
  );
}

/**
 * Eval Studio: the drafting agent's conversation on the left (collapsible), the suite it drafted on the right. You
 * edit inline or ask the agent to revise; Test draft never counts; Approve binds the exact digest; a run is separate.
 */
export function Studio({ open, onBack, onRun, onViewing }: {
  open: Exclude<EvalOpen, { kind: 'run' }>; onBack: () => void; onRun: (runId: string) => void;
  /** The suite on screen, and its status, each time either changes; null once Studio closes. The Inbox leaves it out. */
  onViewing?: ((suite: { id: string; status: string | null } | null) => void) | undefined;
}) {
  const suiteId = useRef(open.kind === 'suite' ? open.id : null);
  const api = bridge().api;
  const { value: view, error: loadError, set } = usePoll<StudioView>(
    () => (suiteId.current ? api.studio(suiteId.current) : open.kind === 'draft' ? api.draftEval(open.target, open.tasks ? { tasks: open.tasks } : undefined) : Promise.reject(new Error('No suite.')))
      .then((v) => { suiteId.current = v.suiteId; return v; }),
    (v) => studioBusy(v) || (v.suite === null && v.agent.status !== 'failed' && v.agent.status !== 'ended'),
  );
  const viewingId = view?.suiteId;
  const viewingStatus = view?.suite?.status ?? null;
  useEffect(() => { if (viewingId) onViewing?.({ id: viewingId, status: viewingStatus }); }, [onViewing, viewingId, viewingStatus]);
  useEffect(() => () => onViewing?.(null), [onViewing]);
  // The agent pane opens while it drafts or waits on you; an ended session starts folded away.
  const [agentPref, setAgentOpen] = useState<boolean>();
  const agentOpen = agentPref ?? (view ? view.agent.status !== 'ended' : true);
  const [error, setError] = useState<string>();
  const [dialog, setDialog] = useState<'test' | 'approve' | 'discard'>();
  const act = (p: Promise<StudioView | null>, after?: (v: StudioView | null) => void) => {
    setError(undefined);
    p.then((v) => { if (v) set(v); after?.(v); }, (e: unknown) => setError(errorText(e)));
  };

  if (!view) {
    return (
      <div className="h-full p-10">
        <Button tone="ghost" size="sm" onClick={onBack}>← Evals</Button>
        <p className="mt-6 font-semibold text-fog" role={loadError ? 'alert' : undefined}>{loadError ?? 'Opening Eval Studio…'}</p>
      </div>
    );
  }
  const suite = view.suite;
  const edit = (content: SuiteContent) => { if (suite) act(api.editSuite({ suiteId: view.suiteId, version: suite.version, content })); };
  const startRun = (scope: 'one' | 'all') => {
    if (!suite) return;
    setError(undefined);
    api.startRun({ suiteId: view.suiteId, version: suite.version, scope }).then((r) => onRun(r.manifest.id), (e: unknown) => setError(errorText(e)));
  };
  const trials = suite ? suite.tasks.length * suite.trialsPerTask : 0;

  return (
    <div className="flex h-full" aria-label="Eval Studio" role="region">
      {agentOpen ? (
        <AgentPane
          view={view}
          onHide={() => setAgentOpen(false)}
          onAnswer={(requestId, answers) => act(api.answerAgent({ suiteId: view.suiteId, requestId, answers }))}
          onAsk={(message) => act(api.askAgent({ suiteId: view.suiteId, message }))}
          onEnd={() => act(api.endDraft(view.suiteId))}
        />
      ) : null}
      <section className="min-w-0 flex-1 overflow-auto pb-10" aria-label="Suite">
        {/* The header stays at the top while the tasks scroll, so Approve, Test draft and Discard are always at hand. */}
        <div className="sticky top-0 z-10 border-b border-line bg-void" data-testid="studio-header">
        <PageHeader
          title={`Eval Studio · ${view.target.title}`}
          back={{ label: 'Evals', onClick: onBack }}
          wrap
          summary={
            <>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-grave" data-testid="studio-summary" data-digest={suite?.digest.slice(0, 12)} title={suite ? `${suite.status === 'approved' ? `Approved by ${suite.approval?.by ?? 'you'}. ` : ''}Editing an approved version makes a new draft.` : undefined}>
                {suite ? <StateMark state={suite.status === 'approved' ? 'approved' : 'draft'} /> : view.agent.status === 'running' || view.agent.status === 'waiting' ? <StateMark state="running">Drafting</StateMark> : null}
                <span>{studioLine(view)}</span>
                {suite ? <SkillsTouch writes={false} className="ml-1" /> : null}
              </p>
            </>
          }
        >
          <div className="no-drag flex flex-wrap items-center justify-end gap-2 whitespace-nowrap">
            {!agentOpen ? <Button tone="ghost" onClick={() => setAgentOpen(true)}>Show agent</Button> : null}
            {suite?.status === 'draft' ? <Button tone="ghost" onClick={() => setDialog('discard')}>Discard</Button> : null}
            {suite?.status === 'draft' ? (
              <span className="inline-flex items-center gap-1.5">
                <InfoTip label="What Test draft does"><span data-testid="test-draft-help">{TEST_DRAFT_HELP}</span></InfoTip>
                <Button tone="handle" title={TEST_DRAFT_HELP} onClick={() => setDialog('test')} disabled={view.test?.status === 'running'}>Test draft</Button>
              </span>
            ) : null}
            {suite?.status === 'draft' ? <Button tone="primary" onClick={() => setDialog('approve')}>Approve v{suite.version}…</Button> : null}
            {suite?.status === 'approved' ? <Button tone="handle" onClick={() => startRun('all')}>Run all {trials} trials</Button> : null}
            {suite?.status === 'approved' ? <Button tone="primary" onClick={() => startRun('one')}>Run one trial</Button> : null}
          </div>
        </PageHeader>
        <LoopStepper steps={studioLoop(view)} className="px-8 pb-3" />
        </div>
        <div className="space-y-5 px-8 pt-5">
          {error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : null}
          {view.draftError ? (
            <Tile className="space-y-2 px-5 py-3 text-sm" role="alert" data-testid="draft-error">
              <p className="font-medium text-blood-hot">The agent answered, but its suite didn't hold, so there is nothing to approve yet.</p>
              <p className="text-fog">{view.draftError}</p>
              <p className="text-fog">Ask it to fix that in the box on the left (Skiller sends the reason with your words){view.agent.link ? <>, or read its answer in <ThreadLink href={view.agent.link} /></> : null}.</p>
            </Tile>
          ) : null}
          {suite ? (
            <div className="flex flex-wrap items-center gap-x-8 gap-y-2">
              <TrialsBar key={`k-${suite.digest}`} suite={suite} perTrial={view.perTrial} onEdit={(k) => edit({ ...contentOf(suite), trialsPerTask: k })} />
              <Glance suite={suite} />
            </div>
          ) : null}
          {!suite && !view.draftError ? <DraftProgress view={view} /> : null}
          {view.previous && suite ? <VersionDiff view={view} /> : null}
          {view.test ? <TestResult test={view.test} /> : null}
          {suite ? <SuiteBody suite={suite} refs={view.refs} onEdit={edit} /> : null}
          {view.runs.length ? (
            <Tile className="px-5 py-4" role="region" aria-label="Runs of this suite">
              <Eyebrow>Runs</Eyebrow>
              <ul className="space-y-1 text-sm">
                {view.runs.map((r) => (
                  <li key={r.id}>
                    <button type="button" className="font-medium text-bone hover:underline" onClick={() => onRun(r.id)}>Run #{r.number}</button>
                    <span className="text-fog" title={`${runStatusWord(r.status, r.partial)} · ${runCounts(r.counts)}`}> · v{r.version} · <span aria-hidden className={MARK_TONE[runRowStatus(r).tone]}>{runRowStatus(r).glyph}</span> {runRowStatus(r).text} · {money(r.spendUsd)}</span>
                  </li>
                ))}
              </ul>
            </Tile>
          ) : null}
        </div>
      </section>
      {dialog === 'test' && suite ? <TestDialog suiteId={view.suiteId} version={suite.version} onClose={() => setDialog(undefined)} onStarted={(v) => { set(v); setDialog(undefined); }} /> : null}
      {dialog === 'approve' && suite ? <ApproveDialog suiteId={view.suiteId} version={suite.version} onClose={() => setDialog(undefined)} onApproved={(v) => { set(v); setDialog(undefined); }} /> : null}
      {dialog === 'discard' && suite ? (
        <Dialog label="Discard draft" onClose={() => setDialog(undefined)}>
          <h2 className="text-lg font-semibold">Discard v{suite.version}?</h2>
          <p className="mt-2 text-sm text-fog">The draft and its Test draft go. Approved versions and runs stay.</p>
          <div className="mt-5 flex justify-end gap-2">
            <Button tone="ghost" onClick={() => setDialog(undefined)}>Keep it</Button>
            <Button tone="danger" onClick={() => act(api.discardDraft({ suiteId: view.suiteId, version: suite.version }), (v) => { setDialog(undefined); if (!v) onBack(); })}>Discard v{suite.version}</Button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}

/** A drafting agent's T3 Code thread, opened in T3 Code (the main process lets only T3's links out). */
function ThreadLink({ href }: { href: string }) {
  return <a href={href} target="_blank" rel="noreferrer" className="font-medium text-bone underline underline-offset-2" data-testid="thread-link">its T3 Code thread ↗</a>;
}

/** What happens before the first draft lands: who is drafting, what Skiller has seen it do, and for how long. */
function DraftProgress({ view }: { view: StudioView }) {
  const a = view.agent;
  const working = a.status === 'running' || a.status === 'waiting';
  const step = a.status === 'waiting' ? 'It is waiting on your answer, on the left.'
    : working ? 'This takes a few minutes.'
    : a.status === 'failed' ? `It stopped: ${a.error ?? 'no reason given'}.`
    : 'Its session has ended without a suite. Ask it again on the left.';
  return (
    <Tile className="space-y-2 px-5 py-4 text-sm" role="status" data-testid="draft-progress">
            <p className="text-bone">{agentName(a)} drafts the tasks, the rubric and the limits. {step}</p>
      {working ? (
        <>
          <ol className="space-y-0.5" aria-label="Drafting progress" data-testid="draft-milestones">
            {draftMilestones(a, false).map((m) => (
              <li key={m.label} data-state={m.state} className={cx(m.state === 'done' ? 'text-fog' : m.state === 'now' ? 'font-medium text-bone' : 'text-grave')}>
                <span aria-hidden className="inline-block w-5">{m.state === 'done' ? '✓' : m.state === 'now' ? '▸' : '○'}</span>{m.label}
                {m.log && a.link ? <span className="font-normal text-fog"> · <a href={a.link} target="_blank" rel="noreferrer" className="text-bone underline underline-offset-2" data-testid="live-log">live log ↗</a></span> : null}
                {m.state === 'now' ? <span className="font-normal text-fog"> · <Working agent={a} clockOnly={m.label.startsWith('Writing')} /></span> : null}
              </li>
            ))}
          </ol>
        </>
      ) : null}
      <p className="text-xs text-grave">Trials run <TestRepo tasks={[]} /></p>
    </Tile>
  );
}

// --- The agent pane

function AgentPane({ view, onHide, onAnswer, onAsk, onEnd }: {
  view: StudioView; onHide: () => void; onAnswer: (requestId: string, answers: Record<string, string | string[]>) => void; onAsk: (message: string) => void; onEnd: () => void;
}) {
  const [message, setMessage] = useState('');
  const a = view.agent;
  const working = a.status === 'running' || a.status === 'waiting';
  const status = a.status === 'running' ? 'working' : a.status === 'waiting' ? 'waiting on you' : a.status === 'failed' ? 'stopped' : a.status === 'ended' ? 'session ended' : 'idle';
  return (
    <aside className="flex w-[360px] shrink-0 flex-col border-r border-line bg-panel" aria-label="Drafting agent">
      <div className="drag h-10 shrink-0" />
      <div className="flex items-start justify-between gap-2 px-5 pb-3">
        <div className="min-w-0">
          <Eyebrow className="mb-0.5">Drafting agent · read-only</Eyebrow>
          <p className="text-[13px] text-bone" data-testid="agent-status">{agentName(a)}{a.model ? <> · <span className="whitespace-nowrap">{a.model}</span></> : null} · {status}</p>
          {a.costUsd !== null || a.link ? <p className="text-xs text-grave">{a.costUsd !== null ? `Spent ${money(a.costUsd)}` : null}{a.costUsd !== null && a.link ? ' · ' : null}{a.link ? <ThreadLink href={a.link} /> : null}</p> : null}
        </div>
        <Button size="sm" tone="ghost" onClick={onHide} aria-label="Hide agent">Hide</Button>
      </div>
      <ol className="selectable min-h-0 flex-1 space-y-2 overflow-auto px-5 pb-3" aria-label="Conversation">
        {/* A question waiting on you is shown once, in the card below; its tool line comes back once it is answered. */}
        {foldToolRuns(a.status === 'waiting' ? a.entries.filter((e) => !(e.role === 'tool' && e.ask === 'question')) : a.entries).map((g) => 'one' in g ? <Entry key={g.at} entry={g.one} /> : (
          <li key={g.at} data-entry="tool-run">
            <details className="text-xs text-grave">
              <summary className="no-drag cursor-pointer hover:text-fog">{g.label}</summary>
              <ol className="mt-1 space-y-2">{g.run.map((e, i) => <Entry key={i} entry={e} />)}</ol>
            </details>
          </li>
        ))}
        {a.live ? (
          <li className="rounded-xl border border-line px-3 py-2 text-sm text-fog">
            {a.live.reply ? <Markdown text={conversationText({ role: 'assistant', text: a.live.reply }).text} /> : null}
            {a.status === 'waiting' ? null : <p className="text-xs text-grave"><Working agent={a} /></p>}
          </li>
        ) : null}
 {!a.live && a.status === 'running' ? <li className="rounded-xl border border-line px-3 py-2 text-xs text-grave"><Working agent={a} /></li> : null}
        {a.error ? <li role="alert" className="text-sm font-medium text-blood-hot">{a.error}</li> : null}
      </ol>
      {a.waiting.map((w) => <QuestionCard key={w.requestId} waiting={w} onAnswer={onAnswer} />)}
      <form className="space-y-2 border-t border-line px-5 py-3" onSubmit={(e) => { e.preventDefault(); if (message.trim()) { onAsk(message.trim()); setMessage(''); } }}>
        <TextArea aria-label="Ask the agent" placeholder={view.suite ? 'Ask the agent to change the suite…' : ''} rows={2} value={message} onChange={(e) => setMessage(e.target.value)} className="w-full" disabled={!view.suite} />
        <div className="flex justify-between">
          <Button size="sm" tone="ghost" onClick={onEnd} disabled={a.status === 'ended'}>End session</Button>
          <Button size="sm" type="submit" disabled={!view.suite || !message.trim() || working}>Ask the agent</Button>
        </div>
      </form>
    </aside>
  );
}

function Entry({ entry }: { entry: StudioView['agent']['entries'][number] }) {
  if (entry.role === 'tool') {
    const refused = entry.outcome === 'denied' || entry.outcome === 'declined';
    return (
      <li className="flex items-baseline gap-2 text-xs text-fog" data-entry="tool">
        <span className={cx('font-medium', refused || entry.failed ? 'text-blood-hot' : 'text-grave')}>{entry.ask === 'question' ? 'Ask' : (entry.kind ?? 'tool')}</span>
        <span>{entry.text}</span>
      </li>
    );
  }
  const { who, text } = conversationText(entry);
  return (
    <li className={cx('rounded-xl border px-3 py-2 text-sm', entry.role === 'user' ? 'border-line-strong bg-ink text-bone' : 'border-line text-fog', entry.failed && 'border-blood')} data-entry={entry.role}>
      <div className="text-[11px] font-medium text-grave">{who}</div>
      {entry.role === 'assistant' ? <LongNote text={text} /> : <p className="whitespace-pre-wrap">{text}</p>}
    </li>
  );
}

/** An agent's reply: its first paragraph, the rest one click away, so the pane isn't a wall of text. */
function LongNote({ text }: { text: string }) {
  const [first, ...rest] = text.split(/\n\s*\n/);
  if (!rest.length || text.length < 280) return <Markdown text={text} />;
  return (
    <details className="group/note">
      <summary className="no-drag cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        <Markdown text={first ?? ''} />
        <span className="text-xs text-grave group-open/note:hidden hover:text-bone">Read the rest ▸</span>
      </summary>
      <Markdown text={rest.join('\n\n')} />
    </details>
  );
}

function QuestionCard({ waiting, onAnswer }: { waiting: WaitingQuestion; onAnswer: (requestId: string, answers: Record<string, string | string[]>) => void }) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const complete = waiting.questions.every((q) => answers[q.id]);
  return (
    <div className="mx-5 mb-3 space-y-3 rounded-xl border border-line-strong bg-ink p-4" role="group" aria-label="The agent asks">
      {waiting.questions.map((q) => (
        <div key={q.id}>
          <Eyebrow className="mb-1">{q.header || 'The agent asks'}</Eyebrow>
          <p className="text-sm font-medium text-bone">{q.question}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {q.options.map((o) => (
              <Button key={o.value} size="sm" tone={answers[q.id] === o.value ? 'primary' : 'handle'} aria-pressed={answers[q.id] === o.value} onClick={() => setAnswers((a) => ({ ...a, [q.id]: o.value }))}>{o.label}</Button>
            ))}
          </div>
        </div>
      ))}
      <Button size="sm" tone="primary" disabled={!complete} onClick={() => onAnswer(waiting.requestId, answers)}>Answer</Button>
    </div>
  );
}

// --- The suite

function SuiteBody({ suite, refs, onEdit }: { suite: EvalSuite; refs: StudioView['refs']; onEdit: (content: SuiteContent) => void }) {
  const content = contentOf(suite);
  const apply = (edits: SuiteEdit[]) => { if (edits.length) onEdit(edits.reduce(applyEdit, content)); };
  return (
    <>
      {suite.summary && summaryState(suite) === 'fresh' ? <AgentNote text={suite.summary} /> : null}
      {suite.summary && summaryState(suite) === 'stale' ? (
        <details className="max-w-3xl text-sm" data-testid="suite-summary-stale">
          <summary className="no-drag cursor-pointer text-xs text-grave hover:text-fog">The agent's note on its first draft (the tasks have changed since)</summary>
          <p className="selectable mt-1 text-fog">{suite.summary}</p>
        </details>
      ) : null}
      <div className="space-y-3" role="region" aria-label="Tasks">
        <div className="flex flex-wrap items-center gap-x-1.5 text-xs font-medium text-grave">
          <span>{suite.tasks.filter((t) => t.kind === 'should').length} should, {suite.tasks.filter((t) => t.kind === 'should-not').length} should not ·</span>
          <TestRepo tasks={suite.tasks} />
          {noReferenceLine(suite.tasks) ? <span data-testid="no-reference-line">· {noReferenceLine(suite.tasks)}</span> : null}
        </div>
        {suite.tasks.map((t) => <TaskCard key={t.id} task={t} ref_={refs[t.id] ?? 'untested'} onEdit={apply} onlyOne={suite.tasks.length === 1} />)}
      </div>
      <details id={RUBRIC_AND_LIMITS} className="group/rl" role="region" aria-label="Rubric and limits">
        <summary className="no-drag w-fit cursor-pointer list-none text-sm text-fog hover:text-bone [&::-webkit-details-marker]:hidden">
          <span aria-hidden className="inline-block w-3 transition-transform group-open/rl:rotate-90">▸</span>Rubric and limits <span className="text-grave">· {suiteGlanceLine(suite)} · {limitsLine(suite.limits)}</span>
        </summary>
        <div className="mt-3 space-y-5">
          <Rubric key={`r-${suite.digest}`} rubric={suite.rubric} onWeight={(id, value) => apply([{ kind: 'weight', id, value }])} />
          <RunSettings key={`s-${suite.digest}`} suite={suite} onEdit={apply} />
        </div>
      </details>
    </>
  );
}

const RUBRIC_AND_LIMITS = 'rubric-and-limits';

/** The test repository trials run on, named in a few words; what it is and why trials run there, not on your code, one ⓘ away. */
function TestRepo({ tasks }: { tasks: EvalTask[] }) {
  const [what, why] = testRepoLines(tasks);
  const names = [...new Set(tasks.map((t) => t.fixture.repo))];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-normal text-grave" data-testid="test-repo">
      <span data-testid="test-repo-name">{names.length ? `on ${names.join(', ')}` : 'on a test repository'}</span>
      <InfoTip label="Where trials run"><span className="block" data-testid="test-repo-what">{what}</span><span className="mt-1 block" data-testid="test-repo-why">{why}</span></InfoTip>
    </span>
  );
}

/** The agent's note on its draft, folded, so the tasks stay near the top. */
function AgentNote({ text }: { text: string }) {
  return (
    <details className="max-w-3xl text-sm" data-testid="suite-summary">
      <summary className="no-drag cursor-pointer text-xs text-grave hover:text-fog">The agent's note</summary>
      <p className="selectable mt-1 text-fog" data-testid="suite-summary-text">{text}</p>
    </details>
  );
}


function TaskCard({ task, ref_, onEdit, onlyOne }: { task: EvalTask; ref_: 'ok' | 'failed' | 'untested'; onEdit: (edits: SuiteEdit[]) => void; onlyOne: boolean }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ title: task.title, prompt: task.prompt, expected: task.expected, kind: task.kind });
  const save = () => {
    const edits: SuiteEdit[] = [
      ...(draft.title !== task.title ? [{ kind: 'task' as const, id: task.id, field: 'title' as const, value: draft.title }] : []),
      ...(draft.prompt !== task.prompt ? [{ kind: 'task' as const, id: task.id, field: 'prompt' as const, value: draft.prompt }] : []),
      ...(draft.expected !== task.expected ? [{ kind: 'task' as const, id: task.id, field: 'expected' as const, value: draft.expected }] : []),
      ...(draft.kind !== task.kind ? [{ kind: 'task-kind' as const, id: task.id, value: draft.kind }] : []),
    ];
    onEdit(edits);
    setEditing(false);
  };
  return (
    <Tile className="space-y-2 px-5 py-4" data-task={task.id} role="article" aria-label={task.title} title={task.id}>
      <div className="flex flex-wrap items-center gap-2">
        {!editing ? <h3 className="text-[15px] font-medium text-bone">{task.title}</h3> : null}
        <span className="flex-1" />
        {!editing ? <Button size="sm" tone="ghost" onClick={() => { setDraft({ title: task.title, prompt: task.prompt, expected: task.expected, kind: task.kind }); setEditing(true); }}>Edit</Button> : null}
        {!editing && !onlyOne ? <Button size="sm" tone="ghost" onClick={() => onEdit([{ kind: 'remove-task', id: task.id }])}>Remove</Button> : null}
      </div>
      {editing ? (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <Input aria-label="Task title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className="w-full" />
          <Segmented label="Task kind" value={draft.kind} options={[{ value: 'should', label: 'Should' }, { value: 'should-not', label: 'Should not' }]} onChange={(kind) => setDraft({ ...draft, kind })} />
          <TextArea aria-label="Task prompt" rows={3} value={draft.prompt} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} className="w-full" />
          <TextArea aria-label="Expected outcome" rows={2} value={draft.expected} onChange={(e) => setDraft({ ...draft, expected: e.target.value })} className="w-full" />
          <div className="flex justify-end gap-2">
            <Button size="sm" tone="ghost" onClick={() => setEditing(false)}>Cancel</Button>
            <Button size="sm" type="submit">Save task</Button>
          </div>
        </form>
      ) : (
        <>
          <p className="selectable text-[13px] text-fog">{task.prompt}</p>
        </>
      )}
      <details className="group pt-1 text-xs" data-testid="task-setup">
        <summary className="no-drag flex cursor-pointer list-none flex-wrap items-baseline gap-x-4 text-grave hover:text-fog [&::-webkit-details-marker]:hidden">
          <span data-testid="task-meta"
            title="Should: the agent should use the workflow here. Should not: it should hold back. The reference fix is a correct answer the task comes with; Test draft checks it against the task's checks.">
            {taskMeta(task, ref_).map((m, i) => <span key={m.text} className={cx(m.bad && 'text-blood-hot', i === 0 && task.kind === 'should-not' && 'text-bone')}>{i ? ' · ' : ''}{m.text}</span>)}
          </span>
          <span><span aria-hidden className="inline-block w-3 group-open:rotate-90">▸</span>{task.expected ? 'Expected, setup and checks' : 'Setup and checks'}</span>
        </summary>
      {task.expected && !editing ? <p className="selectable mt-2 text-[13px] text-fog" data-testid="task-expected"><span className="font-medium text-grave">Expected</span> {task.expected}</p> : null}
      <dl className="mt-2 grid grid-cols-[120px_1fr] gap-x-3 gap-y-1 text-xs">
        <Row label="Test repository">{task.fixture.repo} at {task.fixture.commit.slice(0, 12)} · reset: {task.fixture.reset}</Row>
        <Row label="Mock PR">{task.pr.ciFailures} red CI run{task.pr.ciFailures === 1 ? '' : 's'} first{task.pr.reviewComments.length ? ` · review: ${task.pr.reviewComments.map((c) => `“${c}”`).join(', ')}` : ' · no review comments'}</Row>
        <Row label="Code checks">{task.codeChecks.map((c) => CHECK_LABEL[c]).join(' · ')}</Row>
        <Row label="Reference">{task.reference ? `.eval/${task.reference}` : 'none'}</Row>
        <Row label="Id">{task.id}</Row>
      </dl>
      </details>
    </Tile>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <>
    <dt className="font-medium text-grave">{label}</dt>
    <dd className="selectable text-fog">{children}</dd>
  </>
);

function Rubric({ rubric, onWeight }: { rubric: RubricCriterion[]; onWeight: (id: string, weight: number) => void }) {
  return (
    <Tile className="space-y-3 px-5 py-4" role="region" aria-label="Rubric">
      <Eyebrow>Rubric · 0–4 per criterion, or unknown when it can't tell</Eyebrow>
      {rubric.length === 0 ? <p className="text-sm text-fog">No rubric: only code checks grade this suite.</p> : null}
      {rubric.map((c) => (
        <div key={c.id} className="space-y-1" data-criterion={c.id}>
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-bone">{c.criterion}</span>
            {c.required ? <Badge tone="handle">REQUIRED</Badge> : null}
            <span className="flex-1" />
            <label className="flex items-center gap-1 text-xs text-fog">Weight
              <Input aria-label={`Weight of ${c.criterion}`} type="number" min={1} max={100} defaultValue={c.weight} className="w-20 py-0.5"
                onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v !== c.weight) onWeight(c.id, v); }} />
            </label>
          </div>
          <ol className="grid grid-cols-5 gap-2 text-[11px] text-fog">
            {c.anchors.map((a, i) => <li key={i} className="rounded-lg border border-line px-2 py-1"><span className="font-medium text-grave">{i}</span> {a}</li>)}
          </ol>
        </div>
      ))}
    </Tile>
  );
}

function RunSettings({ suite, onEdit }: { suite: EvalSuite; onEdit: (edits: SuiteEdit[]) => void }) {
  const [minutes, setMinutes] = useState(String(suite.limits.minutes));
  const [spend, setSpend] = useState(String(suite.limits.spendUsd));
  const [pass, setPass] = useState(String(Math.round(suite.passPolicy.completionAtLeast * 100)));
  const changed: SuiteEdit[] = [
    ...(Number(minutes) !== suite.limits.minutes ? [{ kind: 'minutes' as const, value: Number(minutes) }] : []),
    ...(Number(spend) !== suite.limits.spendUsd ? [{ kind: 'spend' as const, value: Number(spend) }] : []),
    ...(Number(pass) / 100 !== suite.passPolicy.completionAtLeast ? [{ kind: 'pass' as const, value: Number(pass) / 100 }] : []),
  ];
  return (
    <Tile className="space-y-3 px-5 py-4" role="region" aria-label="Runs and limits">
      <Eyebrow>Runs and limits</Eyebrow>
      <p className="text-sm text-fog">{limitsLine(suite.limits)} · {passPolicyLine(suite.passPolicy)} · graders: {suite.graders.join(', ')}</p>
      <p className="text-xs text-grave" data-testid="glance-fixture">{fixtureLine(suite.tasks)}</p>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); onEdit(changed); }}>
        <Field label="Minutes a trial"><Input aria-label="Minutes a trial" type="number" min={1} value={minutes} onChange={(e) => setMinutes(e.target.value)} className="w-24" /></Field>
        <Field label="Dollars a run"><Input aria-label="Dollars a run" type="number" min={0} step="0.5" value={spend} onChange={(e) => setSpend(e.target.value)} className="w-24" /></Field>
        <Field label="Pass at least (%)"><Input aria-label="Pass at least" type="number" min={0} max={100} value={pass} onChange={(e) => setPass(e.target.value)} className="w-24" /></Field>
        <Button type="submit" size="sm" disabled={changed.length === 0}>Save</Button>
      </form>
    </Tile>
  );
}

/** Trials per task beside Approve, with what a full run will take: tasks × trials, and its cost and time once measured. */
function TrialsBar({ suite, perTrial, onEdit }: { suite: EvalSuite; perTrial: StudioView['perTrial']; onEdit: (k: number) => void }) {
  const [k, setK] = useState(String(suite.trialsPerTask));
  const n = Number(k);
  const valid = Number.isInteger(n) && n >= 1 && n <= 10;
  return (
    <form className="flex flex-wrap items-center gap-3 text-sm" role="region" aria-label="Trials" onSubmit={(e) => { e.preventDefault(); if (valid && n !== suite.trialsPerTask) onEdit(n); }}>
      <label className="flex items-center gap-2 text-xs font-medium text-grave">Trials per task
        <Input aria-label="Trials per task" type="number" min={1} max={10} value={k} onChange={(e) => setK(e.target.value)} className="w-16 py-0.5" />
      </label>
      {valid && n !== suite.trialsPerTask ? <Button type="submit" size="sm">Save</Button> : null}
      <span className="inline-flex items-center gap-1.5 text-fog">
        <span data-testid="trials-estimate">{trialsTotal(suite.tasks.length, valid ? n : suite.trialsPerTask, perTrial)}</span>
        <InfoTip label="What a run takes">
          <span className="block" data-testid="trials-estimate-full">{trialsEstimate(suite.tasks.length, valid ? n : suite.trialsPerTask, perTrial)}.</span>
          <span className="mt-1 block" data-testid="trials-help">Start with 1 trial per task for a quick baseline; use 3 to measure flakiness.</span>
        </InfoTip>
      </span>
    </form>
  );
}

/** The rubric and limits in one line above the tasks, with a link down to where they're edited. */
function Glance({ suite }: { suite: EvalSuite }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-3 text-sm text-fog" role="region" aria-label="At a glance" data-testid="studio-glance">
      <span data-testid="glance-line">{suiteGlanceLine(suite)}</span>
      <button type="button" className="no-drag text-xs font-medium text-bone underline underline-offset-2 hover:text-fog"
        onClick={() => {
          // Lands just under the header, which stays at the top while the suite scrolls.
          const to = document.getElementById(RUBRIC_AND_LIMITS);
          if (!to) return;
          if (to instanceof HTMLDetailsElement) to.open = true;
          to.style.scrollMarginTop = `${(document.querySelector('[data-testid="studio-header"]')?.getBoundingClientRect().height ?? 0) + 16}px`;
          to.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}>Rubric and limits ↓</button>
    </p>
  );
}

/** Rubric criteria one a line, with their weight and whether they're required as small tags. */
function RubricList({ rubric }: { rubric: { criterion: string; weight: number; required: boolean }[] }) {
  return (
    <ul className="space-y-1" aria-label="Rubric criteria">
      {rubric.map((c) => (
        <li key={c.criterion} className="flex items-baseline gap-2" data-testid="rubric-item">
          <span className="min-w-0 flex-1 text-fog">{c.criterion}</span>
          <span className="shrink-0 space-x-1 whitespace-nowrap"><Badge tone="outline">{`weight ${c.weight}`}</Badge>{c.required ? <Badge tone="handle">required</Badge> : null}</span>
        </li>
      ))}
    </ul>
  );
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="flex flex-col gap-1 text-[11px] font-medium text-grave">{label}{children}</label>
);

function VersionDiff({ view }: { view: StudioView }) {
  const lines = versionDiff(view) ?? [];
  return (
    <details className="rounded-xl border border-line bg-panel px-5 py-3" role="region" aria-label="Changes from the previous version" open={view.suite?.status === 'draft'}>
      <summary className="no-drag cursor-pointer text-xs font-medium text-grave hover:text-fog">Changes from v{view.previous?.version} to v{view.suite?.version}</summary>
      {lines.length === 0 ? <p className="mt-2 text-sm text-fog">No change in content.</p> : (
        <pre className="selectable mt-2 overflow-auto font-mono text-xs leading-5">
          {lines.map((l, i) => <div key={i} className={l.kind === 'add' ? 'bg-up/10 text-bone' : 'bg-blood/10 text-fog'}>{l.kind === 'add' ? '+ ' : '- '}{l.text}</div>)}
        </pre>
      )}
    </details>
  );
}

function TestResult({ test }: { test: TestView }) {
  return (
    <Tile className="space-y-2 px-5 py-4" role="region" aria-label="Test draft">
      <Eyebrow>Test draft of v{test.version} · not scored{test.current ? '' : ' · of an earlier draft: run it again'}</Eyebrow>
      {/* Done needs no line of its own: the results below say it. */}
      <p className={cx('text-sm font-medium text-bone', test.status === 'done' && 'sr-only')} data-testid="test-status">{test.status === 'running' ? 'Testing…' : test.status === 'errored' ? `Errored: ${test.error ?? 'unknown'}` : 'Done.'}</p>
      <TestRefs refs={test.refs} />
      {test.trial ? (
        <p className="text-sm text-fog" data-testid="test-trial">One trial of {test.trial.task}: <span className="font-medium text-bone">{test.trial.outcome}</span> in {duration(test.trial.seconds)}, cost {money(test.trial.costUsd)}{test.trial.reason ? ` · ${test.trial.reason}` : ''}</p>
      ) : null}
    </Tile>
  );
}

/** Reference fixes grouped: passing ones on one line, each failing one with why (folded), and a count of tasks with none. */
function TestRefs({ refs }: { refs: TestView['refs'] }) {
  const g = refGroups(refs);
  return (
    <div className="space-y-1 text-sm" data-testid="test-refs">
      {g.ok.length ? <p className="text-fog"><span aria-hidden className="text-bone">✓ </span>Reference fix passes: {g.ok.join(', ')}</p> : null}
      {g.failed.map((f) => (
        <details key={f.task} className="text-fog">
          <summary className="no-drag cursor-pointer"><span className="font-medium text-blood-hot">✗ {f.task}: reference fix fails</span></summary>
          <p className="selectable mt-1 pl-4 text-xs text-grave">{f.detail}</p>
        </details>
      ))}
      {/* Tasks without a reference fix are said once, above the tasks; not again here. */}
    </div>
  );
}

// --- Dialogs: what Test draft will do, and what approving binds, before either happens

function TestDialog({ suiteId, version, onClose, onStarted }: { suiteId: string; version: number; onClose: () => void; onStarted: (v: StudioView) => void }) {
  const { value: plan, error } = usePoll<TestPlanView>(() => bridge().api.testPlan({ suiteId, version }), () => false);
  const [failed, setFailed] = useState<string>();
  return (
    <Dialog label="Test draft" onClose={onClose} wide>
      <h2 className="text-lg font-semibold">Test draft v{version}</h2>
      <p className="mt-1 text-sm text-fog">It never counts towards a score. Here is where and how it runs, before anything starts.</p>
      {error ? <p role="alert" className="mt-3 text-sm font-medium text-blood-hot">{error}</p> : null}
      {plan ? (
        <div className="mt-4 space-y-3 text-sm">
          <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-1">
            <Row label="Host">{plan.host}</Row>
            <Row label="Agent">{plan.agent}{plan.model ? ` · ${plan.model}` : ' · its default model'}</Row>
            <Row label="Limits">{limitsLine({ ...plan.limits, tools: plan.tools })}</Row>
          </dl>
          <div><Eyebrow className="mb-1">Sandbox</Eyebrow><ul className="list-disc space-y-0.5 pl-5 text-fog">{plan.sandbox.map((l) => <li key={l}>{l}</li>)}</ul></div>
          <div><Eyebrow className="mb-1">Steps</Eyebrow><ol className="list-decimal space-y-0.5 pl-5 text-fog">{plan.steps.map((l) => <li key={l}>{l}</li>)}</ol></div>
          {plan.blocked ? <p className="font-medium text-blood-hot" role="alert">{plan.blocked}</p> : null}
        </div>
      ) : null}
      {failed ? <p role="alert" className="mt-3 text-sm font-medium text-blood-hot">{failed}</p> : null}
      <div className="mt-5 flex justify-end gap-2">
        <Button tone="ghost" onClick={onClose}>Not now</Button>
        <Button tone="primary" disabled={!plan} onClick={() => { bridge().api.startTest({ suiteId, version }).then(onStarted, (e: unknown) => setFailed(errorText(e))); }}>Start test</Button>
      </div>
    </Dialog>
  );
}

function ApproveDialog({ suiteId, version, onClose, onApproved }: { suiteId: string; version: number; onClose: () => void; onApproved: (v: StudioView) => void }) {
  const { value: s, error, reload } = usePoll<ApprovalSummary>(() => bridge().api.approvalSummary({ suiteId, version }), () => false);
  const [failed, setFailed] = useState<string>();
  // Focus starts on Cancel, the safe choice, rather than on the first ⓘ, which would open its tip over the summary.
  useEffect(() => { document.querySelector<HTMLElement>('[data-testid="approve-footer"] button')?.focus(); }, []);
  const approve = () => {
    if (!s) return;
    bridge().api.approveSuite({ suiteId, version, digest: s.digest }).then(onApproved, (e: unknown) => { setFailed(errorText(e)); reload(); });
  };
  return (
    <Dialog label="Approve suite" onClose={onClose} wide footer={
      <div data-testid="approve-footer">
        {failed ? <p role="alert" className="mb-2 text-sm font-medium text-blood-hot">{failed}</p> : null}
        <div className="flex items-center justify-end gap-2">
          <p className="mr-auto flex flex-wrap items-center gap-x-3 text-[11px] text-grave" data-testid="approve-does">Locks v{version} for runs; nothing runs yet<SkillsTouch writes={false} /></p>
          <Button tone="ghost" onClick={onClose}>Cancel</Button>
          <Button tone="primary" disabled={!s} onClick={approve}>Approve v{version}</Button>
        </div>
      </div>
    }>
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        Approve v{version}?
        <InfoTip label="What approving does"><span data-testid="approve-help">A later edit makes a new draft to approve.</span></InfoTip>
      </h2>
      {error ? <p role="alert" className="mt-3 text-sm font-medium text-blood-hot">{error}</p> : null}
      {!s && !error ? <p className="mt-4 text-sm text-grave" data-testid="approval-loading">Reading the tasks, checks and skill versions…</p> : null}
      {s ? (
        <div className="mt-3 space-y-2.5 text-sm" data-testid="approval-summary">
          {s.warnings.length || s.notes.length ? (
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {s.warnings.length ? (
                <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Warnings" data-testid="approval-warnings">
                  {s.warnings.map((w) => <Notice key={w} text={w} glyph="▲" className="font-medium text-blood-hot" />)}
                </ul>
              ) : null}
              {s.notes.length ? (
                <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Notes" data-testid="approval-notes">
                  {s.notes.map((n) => <Notice key={n} text={n} glyph="○" className="text-fog" />)}
                </ul>
              ) : null}
            </div>
          ) : null}
          <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-1">
            <Row label="Target"><span className="inline-flex items-center gap-1.5">{s.target.title}{s.target.revisions.length > 1 ? ` · ${s.target.revisions.length} skills` : ''}<InfoTip label="Skills in the target"><span data-testid="approval-target-skills">{namesLine(s.target.revisions.map((r) => r.name), 60)}</span></InfoTip></span></Row>
            <Row label="Where it runs">{withoutRepeats(`${s.where} · ${s.agent}`)}</Row>
            <Row label="Tasks">{s.tasks.should} should, {s.tasks.shouldNot} should not · {s.trialsPerTask} trial{s.trialsPerTask === 1 ? '' : 's'} each</Row>
            <Row label="Limits">
              <span className="inline-flex items-center gap-1.5" data-testid="approval-limits">
                <span>{limitsLine({ ...s.limits, tools: [] })}</span>
                {toolsWords(s.limits.tools) ? <InfoTip label="What the agent may do"><span data-testid="approval-tools">The agent can {toolsWords(s.limits.tools)}.</span></InfoTip> : null}
              </span>
            </Row>
            <Row label="Pass policy">{passPolicyLine(s.passPolicy)}</Row>
          </dl>
          <div data-testid="approval-checks">
            <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-grave"><span>Code checks</span><InfoTip label="About code checks"><span data-testid="approval-checks-help">A trial fails if any one fails.</span></InfoTip></div>
            <ul className="list-disc space-y-0.5 pl-5" aria-label="Code checks">
              {approvalCheckLines(s.checks, s.tasks.should + s.tasks.shouldNot).map((c) => (
                <li key={c.check} data-check={c.check} className={c.check === 'qa-proof' ? 'font-medium text-bone' : 'text-fog'}>
                  {c.check === 'qa-proof' ? <span className="inline-flex items-center gap-1.5"><span>{c.text} · required</span><InfoTip label="About QA proof"><span data-testid="approval-qa-proof">{qaProofLine(s.checks).text}</span></InfoTip></span> : c.text}
                </li>
              ))}
            </ul>
            {!qaProofLine(s.checks).required ? <p className="mt-1 inline-flex items-center gap-1.5 text-grave"><span aria-hidden>○</span>No QA proof check<InfoTip label="About QA proof"><span data-testid="approval-qa-proof">{qaProofLine(s.checks).text}</span></InfoTip></p> : null}
          </div>
          {s.rubric.length ? (
            <details data-testid="approval-rubric">
              <summary className="no-drag cursor-pointer text-fog hover:text-bone"><span className="font-medium text-grave">Rubric</span> · <span data-testid="approval-rubric-count">{rubricCount(s.rubric)}</span></summary>
              <div className="mt-1"><RubricList rubric={s.rubric} /></div>
            </details>
          ) : <p className="text-fog"><span className="font-medium text-grave">Rubric</span> · {rubricCount(s.rubric)}</p>}
          <details data-testid="approval-sandbox">
            <summary className="no-drag cursor-pointer font-medium text-grave hover:text-fog">Sandbox</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-fog">{s.sandbox.map((l) => <li key={l}>{l}</li>)}</ul>
          </details>
          <details className="text-xs" data-testid="approval-technical">
            <summary className="no-drag cursor-pointer text-grave hover:text-fog">Technical details</summary>
            <dl className="mt-2 grid grid-cols-[120px_1fr] gap-x-3 gap-y-1">
              <Row label="Skill revisions">{s.target.revisions.map((r) => `${r.name} at ${r.drafted.slice(0, 12)}${r.now === r.drafted ? '' : r.now ? ` (now ${r.now.slice(0, 12)})` : ' (not found)'}`).join(', ')}</Row>
              <Row label="Reference fixes">{s.tasks.refOk} checked, {s.tasks.refUntested} not</Row>
              <Row label="Digest"><span className="font-mono break-all">{s.digest}</span></Row>
            </dl>
          </details>
        </div>
      ) : null}
    </Dialog>
  );
}

/** A warning or note before approving, as a glyph and a short label; the rest of it one ⓘ away. */
function Notice({ text, glyph, className }: { text: string; glyph: '▲' | '○'; className: string }) {
  const { label, tip } = noticeLabel(text);
  return (
    <li className={cx('inline-flex items-center gap-1.5', className)} data-notice={text}>
      <span aria-hidden>{glyph}</span>{label}
      {tip ? <InfoTip label={label}>{tip}</InfoTip> : null}
    </li>
  );
}
