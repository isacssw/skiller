import { useEffect, useState, type ReactNode } from 'react';
import type { ActionView, OpResult, Plan, PlannedOp } from '../../../src/engine/types.ts';
import { bridge } from '../bridge.ts';
import { Button } from './Button.tsx';
import { cx } from './cx.ts';
import { Dialog } from './Dialog.tsx';
import { groupByTarget, opLine, runnable, type TargetStatus } from './plan.logic.ts';
import { Eyebrow } from './Tile.tsx';
import { SkillsTouch } from './StateMark.tsx';

const STATUS: Record<TargetStatus, { word: string; className: string }> = {
  planned: { word: '', className: '' },
  done: { word: 'done', className: 'text-bone' },
  failed: { word: 'failed', className: 'text-blood-hot' },
  skipped: { word: 'nothing to do', className: 'text-grave' },
};

/** The exact operations, grouped by target. With `results`, each target says done, failed or nothing to do. */
export function PlanOps({ ops, results, home }: { ops: PlannedOp[]; results?: OpResult[]; home: string }) {
  return (
    <ul className="space-y-2" aria-label={results ? 'Result' : 'What will happen'}>
      {groupByTarget(ops, results).map((g) => (
        <li key={g.target} className="rounded-xl border border-line p-3" data-testid="plan-target" data-target={g.target} data-status={g.status}>
          <div className="mb-1 flex items-center justify-between text-xs font-medium text-bone">
            {g.target}
            {g.status !== 'planned' ? <span className={STATUS[g.status].className} data-testid="target-status">{STATUS[g.status].word}</span> : null}
          </div>
          <ul className="space-y-1">
            {g.rows.map(({ op, index, result }) => (
              <li key={index} className={cx('selectable text-xs break-all', op.kind === 'skip' ? 'text-grave' : 'font-semibold text-fog')} data-testid="plan-op">
                {op.kind === 'skip' ? '— ' : '• '}{opLine(op, home)}
                {result && !result.ok ? <div className="mt-0.5 font-medium text-blood-hot" data-testid="op-error">{result.error}</div> : null}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

/** What a plan also tells you: notes, the files it changes, the workflows that use the skill. */
function PlanNotes({ plan }: { plan: Plan }) {
  return (
    <div className="space-y-2 text-sm">
      {plan.notes.map((n) => <p key={n} className="selectable text-fog" data-testid="plan-note">{n}</p>)}
      {plan.changedFiles.length > 0 ? (
        <p className="text-fog" data-testid="plan-files"><span className="font-medium text-bone">Changed files:</span> {plan.changedFiles.map((f) => `${f.path} (${f.change})`).join(', ')}</p>
      ) : null}
      {plan.kind === 'save' || plan.kind === 'apply-draft' || plan.kind === 'delete' || plan.kind === 'resolve-clash' ? (
        <p className="text-fog" data-testid="plan-workflows">
          <span className="font-medium text-bone">Workflows that use it:</span> {plan.workflows.length > 0 ? plan.workflows.join(', ') : 'none'}
        </p>
      ) : null}
    </div>
  );
}

/** A request to preview and run a plan, from any screen: the App shows it in a PlanDialog. */
export type PlanRequest = { load: () => Promise<Plan>; verb: string; intro?: ReactNode };

/**
 * Preview, then run: loads the plan, shows exactly what will happen, runs it on `verb`, then shows the result per
 * target with Retry failed.
 */
export function PlanDialog({ load, verb, home, onApplied, onClose, intro }: {
  load: () => Promise<Plan>; verb: string; home: string; onApplied: (action: ActionView) => void; onClose: () => void; intro?: ReactNode;
}) {
  const [plan, setPlan] = useState<Plan>();
  const [action, setAction] = useState<ActionView>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => { load().then(setPlan, (e: unknown) => setError(e instanceof Error ? e.message : String(e))); }, [load]);

  const run = (go: () => Promise<ActionView>) => {
    setBusy(true);
    go().then((a) => { setAction(a); onApplied(a); }, (e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };
  const title = action ? action.title : plan?.title ?? 'Preview';
  return (
    <Dialog label={plan?.title ?? 'Preview'} onClose={onClose}>
      <h2 className="mb-1 text-lg font-semibold">{title}</h2>
      {intro}
      {error ? <p role="alert" className="my-3 text-sm font-medium text-blood-hot">{error}</p> : null}
      {!plan && !error ? <p className="my-3 text-sm text-fog">Working out what to do…</p> : null}
      {plan ? (
        <div className="mt-3 space-y-4">
          <PlanNotes plan={plan} />
          <div>
            <Eyebrow>{action ? (action.failed > 0 ? `Result: ${action.failed} failed` : 'Result') : 'What will happen. Nothing is written until you press ' + verb + '.'}</Eyebrow>
            <PlanOps ops={action?.ops ?? plan.ops} results={action?.results} home={home} />
          </div>
        </div>
      ) : null}
      <div className="mt-5 flex items-center justify-end gap-3">
        {plan && !action ? <SkillsTouch writes className="mr-auto" /> : null}
        {action ? (
          <>
            {action.failed > 0 ? <Button tone="handle" disabled={busy} onClick={() => run(() => bridge().api.retryFailed(action.id))}>Retry failed</Button> : null}
            <Button tone="primary" onClick={onClose}>Done</Button>
          </>
        ) : (
          <>
            <Button tone="ghost" onClick={onClose}>Cancel</Button>
            {plan ? <Button tone="primary" disabled={busy || runnable(plan) === 0} onClick={() => run(() => bridge().api.applyPlan(plan.id))}>{busy ? 'Working…' : verb}</Button> : null}
          </>
        )}
      </div>
    </Dialog>
  );
}
