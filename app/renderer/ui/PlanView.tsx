import { useEffect, useState, type ReactNode } from 'react';
import type { ActionView, OpResult, Plan, PlannedOp } from '../../../src/engine/types.ts';
import { bridge } from '../bridge.ts';
import { Button } from './Button.tsx';
import { Dialog } from './Dialog.tsx';
import { groupByTarget, opLine, repoWarning, runnable, type TargetStatus } from './plan.logic.ts';
import { Eyebrow } from './Tile.tsx';
import { SkillsTouch } from './StateMark.tsx';

const STATUS: Record<TargetStatus, { word: string; className: string }> = {
  planned: { word: '', className: '' },
  done: { word: 'done', className: 'text-bone' },
  failed: { word: 'failed', className: 'text-blood-hot' },
  skipped: { word: '', className: 'text-grave' },
};

/**
 * The exact operations, grouped by target. What a plan only explains (a skip: "left alone") folds away under one
 * line, so the list says what will change. With `results`, each target says done or failed.
 */
export function PlanOps({ ops, results, home }: { ops: PlannedOp[]; results?: OpResult[]; home: string }) {
  const groups = groupByTarget(ops, results);
  const acting = groups.map((g) => ({ ...g, rows: g.rows.filter((r) => r.op.kind !== 'skip') })).filter((g) => g.rows.length > 0);
  const left = groups.flatMap((g) => g.rows.filter((r) => r.op.kind === 'skip').map((r) => ({ ...r, target: g.target })));
  return (
    <div className="space-y-2">
      <ul className="space-y-2" aria-label={results ? 'Result' : 'What will happen'}>
        {acting.map((g) => (
          <li key={g.target} className="rounded-xl border border-line p-3" data-testid="plan-target" data-target={g.target} data-status={g.status}>
            <div className="mb-1 flex items-center justify-between text-xs font-medium text-bone">
              {g.target}
              {g.status !== 'planned' && STATUS[g.status].word ? <span className={STATUS[g.status].className} data-testid="target-status">{STATUS[g.status].word}</span> : null}
            </div>
            <ul className="space-y-1">
              {g.rows.map(({ op, index, result }) => (
                <li key={index} className="selectable text-xs break-all text-fog" data-testid="plan-op">
                  {opLine(op, home)}
                  {result && !result.ok ? <div className="mt-0.5 font-medium text-blood-hot" data-testid="op-error">{result.error}</div> : null}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {left.length > 0 ? (
        <details className="text-xs text-grave" data-testid="plan-left-alone">
          <summary className="disclose no-drag inline-flex min-h-7 cursor-pointer items-center hover:text-fog">Left alone ({left.length})</summary>
          <ul className="mt-1 space-y-1">
            {left.map(({ op, index, target }) => <li key={index} className="selectable break-all" data-testid="plan-op" data-target={target}><span className="text-fog">{target}</span> · {opLine(op, home)}</li>)}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/**
 * What to know before it runs, said once and short: a folder inside a git repository, and the skills that call this
 * one (they break when it goes). The list of callers folds away.
 */
export function PlanWarnings({ plan, home }: { plan: Plan; home: string }) {
  const breaks = plan.kind === 'delete' && plan.workflows.length > 0;
  if (plan.repos.length === 0 && !breaks) return null;
  return (
    <div className="space-y-2 border-l-4 border-blood pl-3 text-xs text-bone" data-testid="plan-warnings">
      {plan.repos.map((r) => (
        <p key={r.path} data-testid="plan-repo">{repoWarning(r, home)}</p>
      ))}
      {breaks ? (
        <details data-testid="plan-workflows">
          <summary className="disclose no-drag inline-flex min-h-7 cursor-pointer items-center">{callers(plan.workflows.length)}</summary>
          <p className="mt-1 text-fog">{plan.workflows.join(', ')}</p>
        </details>
      ) : null}
    </div>
  );
}

const callers = (n: number): string => `${n === 1 ? '1 skill calls it. It breaks' : `${n} skills call it. They break`} in the agents that lose it.`;

/** What a plan also tells you: notes and the files it changes. */
function PlanNotes({ plan }: { plan: Plan }) {
  return (
    <div className="space-y-2 text-sm">
      {plan.notes.map((n) => <p key={n} className="selectable text-fog" data-testid="plan-note">{n}</p>)}
      {plan.changedFiles.length > 0 ? (
        <p className="text-fog" data-testid="plan-files"><span className="font-medium text-bone">Changed files:</span> {plan.changedFiles.map((f) => `${f.path} (${f.change})`).join(', ')}</p>
      ) : null}
      {plan.kind !== 'delete' && plan.workflows.length > 0 ? (
        <p className="text-fog" data-testid="plan-workflows"><span className="font-medium text-bone">Used by:</span> {plan.workflows.join(', ')}</p>
      ) : null}
    </div>
  );
}

/** A request to preview and run a plan, from any screen: the App shows it in a PlanDialog. */
export type PlanRequest = { load: () => Promise<Plan>; verb: string; intro?: ReactNode; /** Once done, stay on this screen: a fix made from Sessions leaves you there. */ stay?: boolean; /** It ran and nothing failed; never called on Cancel. */ onDone?: () => void };

/** Plans and runs in one go, for a change Undo can take back at once (Remove from one agent): no preview. */
/** Plan and apply in one go; a plan with nothing to do says why instead of applying nothing. */
export const runNow = async (load: () => Promise<Plan>): Promise<ActionView> => {
  const plan = await load();
  if (runnable(plan) === 0) throw new Error(plan.ops.find((o) => o.kind === 'skip')?.reason ?? 'Nothing to change.');
  return bridge().api.applyPlan(plan.id);
};

/**
 * Preview, then run: loads the plan and shows exactly what will change. Once it runs cleanly the dialog closes and
 * the app's toast says what happened, with Undo. Only a failure keeps it open, with Retry failed.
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
    go().then((a) => { onApplied(a); if (a.failed === 0) onClose(); else setAction(a); }, (e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };
  const title = action ? action.title : plan?.title ?? 'Preview';
  const nothing = plan !== undefined && runnable(plan) === 0;
  return (
    <Dialog label={plan?.title ?? 'Preview'} onClose={onClose}>
      <h2 className="mb-1 text-lg font-semibold">{title}</h2>
      {intro}
      {error ? <p role="alert" className="my-3 text-sm font-medium text-blood-hot">{error}</p> : null}
      {!plan && !error ? <p className="my-3 text-sm text-fog">Working out what to do…</p> : null}
      {plan ? (
        <div className="mt-3 space-y-4">
          <PlanWarnings plan={plan} home={home} />
          <PlanNotes plan={plan} />
          {nothing && !action ? <p className="text-sm text-fog" data-testid="plan-nothing">Nothing to change.</p> : null}
          <div>
            {action ? <Eyebrow>{`${action.failed} failed`}</Eyebrow> : null}
            <PlanOps ops={action?.ops ?? plan.ops} results={action?.results} home={home} />
          </div>
        </div>
      ) : null}
      <div className="mt-5 flex items-center justify-end gap-3">
        {plan && !action && !nothing ? <SkillsTouch writes className="mr-auto" /> : null}
        {action ? (
          <>
            <Button tone="handle" disabled={busy} onClick={() => run(() => bridge().api.retryFailed(action.id))}>Retry failed</Button>
            <Button tone="primary" onClick={onClose}>Close</Button>
          </>
        ) : (
          <>
            <Button tone="ghost" onClick={onClose}>{nothing ? 'Close' : 'Cancel'}</Button>
            {plan && !nothing ? <Button tone={plan.kind === 'delete' ? 'danger' : 'primary'} disabled={busy} onClick={() => run(() => bridge().api.applyPlan(plan.id))}>{busy ? 'Working…' : verb}</Button> : null}
          </>
        )}
      </div>
    </Dialog>
  );
}
