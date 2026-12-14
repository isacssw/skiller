// How a plan and its result read: one line per operation, grouped by target (an agent, Source, Skiller), and each
// target's outcome. Pure.
import type { ActionView, OpResult, Plan, PlannedOp } from '../../../src/engine/types.ts';

/** Shortens a path under home to ~. Home may sit behind a symlink (/tmp is /private/tmp), so both spellings count. */
export const tilde = (path: string, home: string): string => {
  for (const h of [home, `/private${home}`]) if (path.startsWith(`${h}/`)) return `~${path.slice(h.length)}`;
  return path;
};

/** One operation in words. */
export function opLine(op: PlannedOp, home: string): string {
  const t = (p: string) => tilde(p, home);
  switch (op.kind) {
    case 'copy-dir': return `Copy the skill into ${t(op.path)}`;
    case 'write-file': return `Write ${t(op.path)}`;
    case 'link': return `Link ${t(op.path)} → ${t(op.to)}`;
    case 'unlink': return `Remove the link ${t(op.path)}`;
    case 'trash': return `Move ${t(op.path)} to the Trash`;
    case 'move': return `Rename ${t(op.from)} → ${t(op.path)}`;
    case 'restore': return `Put back ${t(op.path)}`;
    case 'skip': return op.reason;
    case 'record': return op.text;
  }
}

export type TargetStatus = 'planned' | 'done' | 'failed' | 'skipped';
export type TargetGroup = { target: string; rows: { op: PlannedOp; index: number; result: OpResult | null }[]; status: TargetStatus };

/** The operations grouped by target, in first-seen order, with each target's outcome once results exist. */
export function groupByTarget(ops: PlannedOp[], results?: OpResult[]): TargetGroup[] {
  const groups = new Map<string, TargetGroup>();
  ops.forEach((op, index) => {
    const g = groups.get(op.target) ?? { target: op.target, rows: [], status: 'planned' };
    g.rows.push({ op, index, result: results?.[index] ?? null });
    groups.set(op.target, g);
  });
  for (const g of groups.values()) {
    if (!results) continue;
    g.status = g.rows.some((r) => r.result && !r.result.ok) ? 'failed' : g.rows.every((r) => r.result?.skipped) ? 'skipped' : 'done';
  }
  return [...groups.values()];
}

/** The warning for a copy inside a git repo; when the copy is the repo itself, its history goes with it. */
export function repoWarning(r: Plan['repos'][number], home: string): string {
  const dirty = r.dirty ? ' It has uncommitted changes.' : '';
  if (r.path === r.repo) return `${tilde(r.path, home)} is a git repo: all of it, its history included, goes to the Trash.${dirty}`;
  return `${tilde(r.path, home)} is in the git repo ${tilde(r.repo, home)}. It shows there as deleted.${dirty}`;
}

/** Operations that would change something (not the ones a plan only explains). */
export const runnable = (plan: Plan): number => plan.ops.filter((o) => o.kind !== 'skip').length;

const PAST: Record<string, string> = {
  Apply: 'Applied', Save: 'Saved', Create: 'Created', Install: 'Installed', Resolve: 'Resolved', Keep: 'Kept', Rename: 'Renamed',
  Delete: 'Deleted', Remove: 'Removed', Get: 'Got', Link: 'Linked',
};

/** An action's title ("Save deslop") as what happened ("Saved deslop"). */
function happened(title: string): string {
  // Actions saved before Sync was renamed still read well.
  const sync = /^Sync missing: (.+)$/.exec(title);
  if (sync) return `Synced the missing ${sync[1] ?? ''}`;
  const [verb = '', ...rest] = title.split(' ');
  const past = PAST[verb];
  return past ? [past, ...rest].join(' ') : title;
}

/** The toast after an action, as a sentence: "Saved deslop.", "Undid “Save deslop”.", or what failed. */
export function actionLine(a: ActionView): string {
  const steps = `${a.failed} step${a.failed === 1 ? '' : 's'} failed`;
  const undone = a.title.startsWith('Undo: ') ? a.title.slice('Undo: '.length) : null;
  if (undone !== null) return a.failed > 0 ? `Undo of “${undone}” stopped: ${steps}.` : `Undid “${undone}”.`;
  return a.failed > 0 ? `${happened(a.title)}, but ${steps}.` : `${happened(a.title)}.`;
}
