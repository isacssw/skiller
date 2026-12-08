import { useEffect, useRef, useState } from 'react';
import type { Workflow } from '../../../../src/core/types.ts';
import type { RunCompare } from '../../../../src/engine/types.ts';
import { bridge } from '../../bridge.ts';
import { Button, Dialog, EditMenu, Eyebrow, InfoTip, Input, ProposeDialog, Select, cx, errorText, fixGoal, runSkills, verdictOf } from '../../ui/index.ts';
import {
  ALL_CHECKS, ALL_CHECKS_HINT, allChecksRow, changedLabel, checkGlyph, checkWord, deltaText, detailsLabel, deltaTone, fixSkills, fromForm, METRICS, metricText, NOT_FULLY_SCORED, rowWhy, rubricNote, rubricRow, shownDelta, thresholdsNote, thresholdText, toForm, verdictLines,
  type ThresholdForm,
} from './compare.logic.ts';
import { rev, shortDate } from './scores.logic.ts';

/**
 * Before / after: two runs of the suite side by side, each metric against its threshold, the change, and the
 * verdict on top. Picks default to the baseline (or the first complete run) and the latest complete run.
 */
export function ComparePanel({ compare, entry, workflow, passAt, initialOpen, next, onPick, onChanged, onOpenRun, onSkill, onSkillHistory }: {
  compare: RunCompare;
  /** The suite's pass policy: the share of trials that must pass every check for a run's PASS. */
  passAt?: number | undefined;
  /** The workflow's entry skill: offered first when you ask the agent to fix a skill, and first in Edit a skill. */
  entry?: string | undefined;
  /** The workflow, to say each skill's role in Edit a skill. */
  workflow?: Workflow | undefined;
  /** Opens a skill's drawer on History: what changed in it. */
  onSkillHistory?: ((name: string) => void) | undefined;
  /** Opens with Details shown (another screen's "Compare before / after"); the screen puts it first, under the header. */
  initialOpen?: boolean | undefined;
  onPick: (pick: { before?: string; after?: string }) => void;
  onChanged: () => void;
  onOpenRun?: ((runId: string) => void) | undefined;
  /** Opens a skill's drawer on Content, where the agent's proposal shows. */
  onSkill?: ((name: string) => void) | undefined;
  /**
   * The next step (nextStep): `change` makes Ask the agent to propose a fix the one bone button; `run` leaves it quiet,
   * since the header's Run eval leads once a skill changed.
   */
  next: 'change' | 'run' | null;
}) {
  const [open, setOpen] = useState(!!initialOpen);
  const [editing, setEditing] = useState(false);
  /** Asking the agent to fix a skill after the baseline: the goal, from the run's failed tasks. */
  const [asking, setAsking] = useState<{ goal: string }>();
  const box = useRef<HTMLElement>(null);
  // Opened by Details, the whole panel scrolls into view once its table is laid out, so the last rows are never cut
  // off. Opened on arrival, it already sits under the header, which stays in view.
  const arrived = useRef(!!initialOpen);
  useEffect(() => {
    if (!open) return;
    if (arrived.current) { arrived.current = false; return; }
    const frame = requestAnimationFrame(() => box.current?.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [open]);
  const { before, after, verdict } = compare;
  const line = verdictLines(compare);
  // A metric neither run measured is one quiet line under the table, not a row of "not measured" twice.
  const unmeasured = compare.rows.filter((r) => (r.before?.value ?? null) === null && (r.after?.value ?? null) === null);
  const measured = compare.rows.filter((r) => !unmeasured.includes(r));
  /** The run to fix from: the latest one compared. */
  const from = after ?? before;
  const offerAsk = next !== null && from && onSkill;
  const ask = () => {
    if (!from) return;
    bridge().api.run(from.run).then((r) => setAsking({ goal: fixGoal(from.number, r.grid) }), () => setAsking({ goal: fixGoal(from.number, []) }));
  };
  const note = rubricNote((after ?? before)?.rubric);
  const rubric = rubricRow(compare);
  const all = allChecksRow(compare, passAt);
  const editable = from ? runSkills(Object.fromEntries(fixSkills(from.revisions, entry).map((n) => [n, from.revisions[n] ?? ''])), { kind: 'workflow' }, workflow ?? null) : [];
  const runOption = (r: RunCompare['runs'][number]) => (
    <option key={r.run} value={r.run}>#{r.number} · {shortDate(r.date)}{r.counts ? '' : ` · ${r.status === 'complete' ? 'one trial' : r.status}`}{r.run === compare.baseline ? ' · baseline' : ''}</option>
  );
  return (
    <section ref={box} aria-label="Before / after" className="@container mx-8 mb-3 scroll-mt-4 rounded-xl border border-line bg-panel px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <Eyebrow className="mb-0">Before / after</Eyebrow>
        <div data-testid="compare-verdict" className="min-w-[20rem] flex-1 basis-[28rem] text-[13px]">
          {/* The headline is never red: the word and its glyph say it. Only Dropped, under it, is the alarm. */}
          <p data-testid="compare-verdict-head" data-verdict={verdict ?? undefined} className={cx('font-semibold', verdictOf(verdict) && verdict !== 'no change' ? 'text-bone' : 'text-fog')}>{line.head}</p>
          {line.lines.map((l) => (
            <p key={l.word} data-testid="compare-verdict-line" data-word={l.word} className={cx('mt-0.5 text-xs', l.word === 'Dropped' ? 'font-medium text-blood-hot' : 'text-fog')}>
              <span className={cx('font-medium', l.word === 'Dropped' ? '' : 'text-bone')}>{l.word}:</span> {l.text}
            </p>
          ))}
        </div>
        {offerAsk ? (
          <>
            <Button size="sm" tone={next === 'change' ? 'primary' : 'ghost'} onClick={ask} data-testid="compare-ask">Ask the agent to propose a fix…</Button>
            {editable.length ? <EditMenu skills={editable} onSkill={onSkill} align="left" /> : null}
          </>
        ) : null}
        <Button size="sm" tone="ghost" onClick={() => setEditing(true)}>Edit thresholds</Button>
        {before ? <Button size="sm" tone="ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{detailsLabel(open, before.number, after?.number)}</Button> : null}
      </div>
      {compare.warning ? <p role="alert" data-testid="compare-warning" className="mt-2 text-xs font-medium text-blood-hot">{compare.warning}</p> : null}
      {open && before ? (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-grave">
            <label className="flex items-center gap-2">Before
              <Select aria-label="Before run" className="h-8 text-xs" value={before.run} onChange={(e) => onPick({ before: e.target.value, ...(after ? { after: after.run } : {}) })}>
                {compare.runs.map(runOption)}
              </Select>
            </label>
            <span aria-hidden>→</span>
            <label className="flex items-center gap-2">After
              <Select aria-label="After run" className="h-8 text-xs" value={after?.run ?? ''} onChange={(e) => onPick({ before: before.run, after: e.target.value })}>
                {after ? null : <option value="">none yet</option>}
                {compare.runs.map(runOption)}
              </Select>
            </label>
          </div>
          <table className="w-full text-xs" aria-label="Before / after metrics">
            <thead className="text-left text-[11px] font-medium text-grave">
              <tr className="border-b border-line">
                <th className="py-1.5 pr-3"><span className="sr-only">Metric</span></th>
                <th className="py-1.5 pr-3 whitespace-nowrap" data-testid="compare-before">Before</th>
                <th className="py-1.5 pr-3 whitespace-nowrap" data-testid="compare-after">After</th>
                <th className="py-1.5 pr-3 whitespace-nowrap">Change</th>
                <th className="py-1.5 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5">Threshold
                    <InfoTip label="About the thresholds" side="below" className="font-normal"><span data-testid="thresholds-note">{thresholdsNote(compare.thresholds, passAt)}</span></InfoTip>
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {/* What the suite's pass policy and a run's PASS / FAIL count: no threshold of its own here. */}
              <tr data-metric="allChecks" className="border-b border-line">
                <td className="py-1.5 pr-3"><Name label={ALL_CHECKS} hint={ALL_CHECKS_HINT} /></td>
                <Cell text={all.before} note={null} check={all.beforeCheck} />
                <Cell text={after ? all.after : '—'} note={null} check={all.afterCheck} />
                <td className={cx('py-1.5 pr-3 whitespace-nowrap tabular-nums', all.better === false ? 'text-blood-hot' : all.better ? 'text-bone' : 'text-grave')}><Change text={all.change} /></td>
                <td className="py-1.5 whitespace-nowrap text-fog tabular-nums">{all.bar}</td>
              </tr>
              {measured.map((row) => {
                const meta = METRICS.find((m) => m.key === row.key);
                const delta = shownDelta(row.key, row.before?.value, row.after?.value);
                const tone = deltaTone(row.key, delta, compare.worse);
                const why = rowWhy(row, compare);
                return (
                  <tr key={row.key} data-metric={row.key} className="border-b border-line align-top last:border-0">
                    <td className="py-1.5 pr-3">
                      <Name label={meta?.label ?? row.key} hint={meta?.hint} />
                      {why ? (
                        <span className="mt-0.5 block max-w-[26rem] text-[11px] text-grave" data-testid="metric-why">
                          {why.text ? <span className="block break-words" title={why.full ?? undefined}>{why.text}</span> : null}
                          {onOpenRun ? <button type="button" className="mt-0.5 font-medium text-fog underline decoration-line-strong underline-offset-2 hover:text-bone hover:decoration-bone" aria-label={`Open run #${why.number}`} onClick={() => onOpenRun(why.run)}>Run #{why.number} →</button> : null}
                        </span>
                      ) : null}
                    </td>
                    <Cell text={metricText(row.key, row.before)} note={row.before?.note ?? null} check={row.beforeCheck} />
                    <Cell text={after ? metricText(row.key, row.after) : '—'} note={row.after?.note ?? null} check={row.afterCheck} />
                    <td className={cx('py-1.5 pr-3 whitespace-nowrap tabular-nums', tone === 'blood' ? 'text-blood-hot' : tone === 'bone' ? 'text-bone' : 'text-grave')} data-tone={tone}><Change text={deltaText(row.key, delta)} /></td>
                    <td className="py-1.5 whitespace-nowrap text-fog tabular-nums">{thresholdText(row.key, compare.thresholds)}</td>
                  </tr>
                );
              })}
              <tr data-metric="rubric">
                <td className="py-1.5 pr-3">
                  <span className="font-medium text-bone">Rubric</span>
                  {note ? <span className="mt-0.5 block max-w-[26rem] text-[11px] text-grave" data-testid="rubric-note" title={NOT_FULLY_SCORED}>{note}</span> : null}
                </td>
                <td className="py-1.5 pr-3 text-bone tabular-nums">{rubric.before}</td>
                <td className="py-1.5 pr-3 text-bone tabular-nums">{after ? rubric.after : '—'}</td>
                <td className={cx('py-1.5 pr-3 whitespace-nowrap tabular-nums', rubric.better === false ? 'text-blood-hot' : rubric.better ? 'text-bone' : 'text-grave')}><Change text={rubric.change} /></td>
                <td className="py-1.5 whitespace-nowrap text-grave" title="The rubric has no threshold">—</td>
              </tr>
              {unmeasured.length ? (
                <tr data-metric="unmeasured">
                  <td colSpan={5} className="pt-2 text-[11px] text-grave" data-testid="compare-unmeasured">
                    Not measured: {unmeasured.map((row) => `${METRICS.find((m) => m.key === row.key)?.label ?? row.key}${row.after?.note ?? row.before?.note ? ` (${(row.after?.note ?? row.before?.note ?? '').replace(/\.$/, '').toLowerCase()})` : ''}`).join(' · ')}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
          {after && (compare.changed.length > 0 || compare.flipped.length > 0) ? (
            <div className="grid gap-3 text-xs @[40rem]:grid-cols-2">
              {compare.changed.length ? <div data-testid="compare-skills">
                <Eyebrow className="mb-1">Changed skills ({compare.changed.length})</Eyebrow>
                  <ul className="space-y-0.5">
                    {compare.changed.map((c) => (
                      <li key={c.skill} data-changed={c.skill} title={`Revision ${rev(c.from)} → ${rev(c.to)}`}>
                        {onSkillHistory ? (
                          <button type="button" className="font-medium text-bone underline decoration-line-strong underline-offset-2 hover:decoration-bone" onClick={() => onSkillHistory(c.skill)}>{changedLabel(c)}</button>
                        ) : <span className="font-medium text-bone">{changedLabel(c)}</span>}
                      </li>
                    ))}
                  </ul>
              </div> : null}
              {compare.flipped.length ? <div data-testid="compare-flipped">
                <Eyebrow className="mb-1">Flipped tasks ({compare.flipped.length})</Eyebrow>
                  <ul className="space-y-1">
                    {compare.flipped.map((f) => (
                      <li key={f.task} className="flex items-center gap-2" data-flipped={f.task}>
                        <span className={cx('font-medium whitespace-nowrap', f.to === 'pass' ? 'text-bone' : 'text-blood-hot')} aria-label={f.to === 'pass' ? 'fail to pass' : 'pass to fail'}>{f.to === 'pass' ? '✗ → ✓' : '✓ → ✗'}</span>
                        <span className="font-medium text-bone">{f.task}</span>
                        <span className="ml-auto text-fog tabular-nums">{f.was.passed}/{f.was.ran} → {f.now.passed}/{f.now.ran}</span>
                      </li>
                    ))}
                  </ul>
              </div> : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {asking && from && onSkill ? (
        <ProposeDialog skills={fixSkills(from.revisions, entry)} roles={editable.length > 1 ? editable : undefined} runId={from.run} goal={asking.goal} onClose={() => setAsking(undefined)} onStarted={(p) => onSkill(p.skill)} />
      ) : null}
      {editing ? <ThresholdsDialog compare={compare} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); onChanged(); }} /> : null}
    </section>
  );
}

/** A metric's name, and what it counts one ⓘ away. */
function Name({ label, hint }: { label: string; hint?: string | undefined }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="font-medium text-bone">{label}</span>
      {hint ? <InfoTip label={`About ${label}`}>{hint}</InfoTip> : null}
    </span>
  );
}

/** A change; "no change" reads as a faint dash, its words kept for a screen reader and on hover. */
function Change({ text }: { text: string }) {
  return text === 'no change' ? <span role="img" aria-label="no change" title="no change">–</span> : <>{text}</>;
}

/**
 * One side's value and its check: ✓ or ✗ (only a fail in blood), the word for a screen reader. A share drops its
 * percentage ("2/2", not "2/2 · 100%"): the percentage is on hover.
 */
function Cell({ text, note, check }: { text: string; note: string | null; check: RunCompare['rows'][number]['beforeCheck'] | 'no verdict' }) {
  const glyph = checkGlyph(check);
  const [shown, pct] = text.split(' · ');
  return (
    <td className="py-1.5 pr-3">
      <span className="flex items-center gap-2" data-check={check ?? undefined}>
        <span className={cx('whitespace-nowrap tabular-nums', text === 'not measured' ? 'text-grave' : 'text-bone')} title={pct ? text : undefined}>{shown}</span>
        {glyph ? <span role="img" aria-label={checkWord(check)} title={checkWord(check)} className={cx('font-semibold', check === 'fail' ? 'text-blood-hot' : 'text-fog')}>{glyph}</span>
          : check && check !== 'not measured' ? <span className="text-grave">{checkWord(check)}</span> : null}
        {note ? <span className="text-grave">{note}</span> : null}
      </span>
    </td>
  );
}

function ThresholdsDialog({ compare, onClose, onSaved }: { compare: RunCompare; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<ThresholdForm>(() => toForm(compare.thresholds));
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const save = () => {
    const parsed = fromForm(form);
    if ('error' in parsed) { setError(parsed.error); return; }
    setSaving(true);
    bridge().api.setThresholds({ suiteId: compare.suiteId, ...parsed.values }).then(onSaved, (e: unknown) => { setSaving(false); setError(errorText(e)); });
  };
  return (
    <Dialog label="Edit thresholds" onClose={onClose}>
      <h2 className="text-lg font-semibold">Thresholds · {compare.title}</h2>
      <p className="mb-4 text-xs text-grave">
        {compare.thresholds.proposal ? 'Skiller\'s proposal: set your own. ' : ''}Changing them never needs the suite approved again.
      </p>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {METRICS.map((m) => (
          <label key={m.key} className="flex items-center gap-3 text-sm">
            <span className="flex-1 text-fog">{m.label} {m.kind === 'ratio' ? 'at least' : 'at most'}</span>
            {m.kind === 'dollars' ? <span className="text-grave">$</span> : null}
            <Input
              type="number" inputMode="decimal" step="any" className="w-24 text-right tabular-nums" aria-label={`${m.label} threshold`}
              value={form[m.threshold]} onChange={(e) => setForm((f) => ({ ...f, [m.threshold]: e.target.value }))}
            />
            <span className="w-8 text-grave">{m.kind === 'ratio' ? '%' : m.kind === 'minutes' ? 'min' : ''}</span>
          </label>
        ))}
        {error ? <p role="alert" className="text-sm font-medium text-blood-hot">{error}</p> : null}
        <div className="flex justify-end gap-2 pt-3">
          <Button tone="ghost" type="button" onClick={onClose}>Cancel</Button>
          <Button tone="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save thresholds'}</Button>
        </div>
      </form>
    </Dialog>
  );
}
