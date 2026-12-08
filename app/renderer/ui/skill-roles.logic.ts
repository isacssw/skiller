// Each skill of a workflow and its role in it: what the Edit a skill menu lists on the run page and on Before /
// after. No React, so tests import it.
import type { Workflow } from '../../../src/core/types.ts';
import type { EvalTarget } from '../../../src/engine/types.ts';
import { skillRoles } from './edit-proposal.logic.ts';

/** A playbook's line that calls a skill, without its file paths, cut to a short phrase. */
function callPhrase(context: string): string {
  const text = context.replace(/\s*\([^)]*(?:\.md|\/)[^)]*\)/g, '').replace(/\s+/g, ' ').trim().replace(/[.:;,\s]+$/, '');
  if (text.length <= 90) return text;
  const cut = text.slice(0, 90);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 60))}…`;
}

/**
 * Every skill a run pinned, the entry first, each with its role in the workflow: what starts it, a built workflow's
 * step (when and how), or the playbook line that calls it. A skill suite has one skill; a workflow Skiller can't read
 * any more keeps its skills with only the entry's role.
 */
export function runSkills(revisions: Record<string, string>, target: Pick<EvalTarget, 'kind'> | null, workflow: Pick<Workflow, 'kind' | 'title' | 'nodes' | 'edges' | 'built'> | null): { skill: string; role: string }[] {
  const names = Object.keys(revisions);
  if (target?.kind === 'skill') return names.map((skill) => ({ skill, role: 'The skill this suite tests' }));
  const start = workflow?.kind === 'playbook' ? `Starts the workflow: it holds the ${workflow.title} playbook` : 'Starts the workflow';
  const built = workflow?.built ? skillRoles(names, workflow.built) : [];
  return names.map((skill, i) => {
    if (i === 0) return { skill, role: start };
    const step = built.find((b) => b.skill === skill)?.role;
    if (step) return { skill, role: step };
    const node = workflow?.nodes.find((n) => n.kind === 'skill' && n.label === skill);
    const edge = node ? workflow?.edges.find((e) => e.to === node.id && e.calls.length) : undefined;
    const from = edge ? workflow?.nodes.find((n) => n.id === edge.from)?.label : undefined;
    const call = edge?.calls[0] ? callPhrase(edge.calls[0].context) : '';
    if (from && call) return { skill, role: `Called in ${from}: ${call}` };
    return { skill, role: from ? `Called in ${from}` : 'In the workflow' };
  });
}
