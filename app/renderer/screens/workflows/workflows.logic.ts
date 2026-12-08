// The workflow screen's logic: which workflow opens first, Find, Focus and the arrow keys. Pure, so tests can import it.
import type { BuiltWorkflow, Workflow, WorkflowEntry } from '../../../../src/core/types.ts';
import type { EvalTarget } from '../../../../src/engine/types.ts';
import type { Placed } from './layout.logic.ts';

/** The workflow that opens: the one asked for (⌘K), else the first listed (playbooks first, bug-fix leading). */
export function pickDefault(entries: WorkflowEntry[], wanted?: string): string {
  if (wanted && entries.some((e) => e.id === wanted)) return wanted;
  return entries[0]?.id ?? '';
}

/** Nodes whose name contains `query`, ignoring case, in `order`. An empty query finds nothing. */
export function findMatches(workflow: Workflow, query: string, order: string[]): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits = new Set(workflow.nodes.filter((n) => n.label.toLowerCase().includes(q)).map((n) => n.id));
  return order.filter((id) => hits.has(id));
}

/** A node and every node one edge away from it, either way. */
export function oneHop(workflow: Workflow, id: string): Set<string> {
  const set = new Set([id]);
  for (const e of workflow.edges) {
    if (e.from === id) set.add(e.to);
    if (e.to === id) set.add(e.from);
  }
  return set;
}

/** Focus: the workflow cut down to one node and its neighbours, with only the edges between them. */
export function focusOn(workflow: Workflow, id: string): Workflow {
  const keep = oneHop(workflow, id);
  return {
    ...workflow,
    nodes: workflow.nodes.filter((n) => keep.has(n.id)),
    edges: workflow.edges.filter((e) => keep.has(e.from) && keep.has(e.to)),
  };
}

export type Arrow = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End';

export const isArrow = (key: string): key is Arrow => ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key);

/** The List: up and down (left and right too) walk the rows in order, Home and End jump to the ends. Stops at the ends. */
export function moveInList(order: string[], id: string | undefined, key: Arrow): string | undefined {
  if (order.length === 0) return undefined;
  const at = id ? order.indexOf(id) : -1;
  if (key === 'Home' || at < 0) return order[0];
  if (key === 'End') return order[order.length - 1];
  const step = key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 1;
  return order[Math.min(order.length - 1, Math.max(0, at + step))];
}

/**
 * The Map: up and down move within a column, left and right to the nearest node in the next column that has one.
 * Home and End go to the first and last column. Stays put at an edge.
 */
export function moveInMap(nodes: Placed[], id: string | undefined, key: Arrow): string | undefined {
  const here = nodes.find((n) => n.id === id);
  if (!here) return nodes[0]?.id;
  const columns = [...new Set(nodes.map((n) => n.col))].sort((a, b) => a - b);
  const inCol = (col: number) => nodes.filter((n) => n.col === col).sort((a, b) => a.y - b.y);
  const nearest = (col: number | undefined) => (col === undefined ? undefined : inCol(col).sort((a, b) => Math.abs(a.y - here.y) - Math.abs(b.y - here.y))[0]?.id);
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const list = inCol(here.col);
    const at = list.findIndex((n) => n.id === here.id);
    return list[Math.min(list.length - 1, Math.max(0, at + (key === 'ArrowUp' ? -1 : 1)))]?.id;
  }
  const c = columns.indexOf(here.col);
  if (key === 'Home') return nearest(columns[0]);
  if (key === 'End') return nearest(columns[columns.length - 1]);
  const next = columns[c + (key === 'ArrowLeft' ? -1 : 1)];
  return nearest(next) ?? here.id;
}

/** Whose workflows show: this Mac's, or the team's (read from its server, read-only for everyone). */
export type WorkflowScope = 'private' | 'team';

/**
 * The suites to read a team workflow's score strip from, in order: the workflow's own suite, then, for a skill's whole
 * map, that skill's suite (team suites are often proposed for one shared skill).
 */
export function teamScoreTargets(entry: WorkflowEntry | undefined): EvalTarget[] {
  if (!entry) return [];
  const own: EvalTarget = { kind: 'workflow', id: entry.id };
  return entry.kind === 'skill' ? [own, { kind: 'skill', id: entry.skill }] : [own];
}

// --- Workflows you build

/** The builder's state: what the person typed, before it is saved. */
export type StepDraft = { skill: string; when: string; how: string };
export type WorkflowDraft = { title: string; description: string; entry: string; steps: StepDraft[] };

export const emptyDraft = (): WorkflowDraft => ({ title: '', description: '', entry: '', steps: [{ skill: '', when: '', how: '' }] });

/** A built workflow back in the builder, to edit. */
export const draftOf = (w: BuiltWorkflow): WorkflowDraft => ({ title: w.title, description: w.description, entry: w.entry, steps: w.steps.map((s) => ({ ...s })) });

/** The id a title gives: kebab-case, as the engine makes it. "Ship a feature!" → `ship-a-feature`. */
export const workflowIdFrom = (title: string): string => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');

/** What stops a draft from saving, per field. Empty `steps[i]` and no other key: it can be saved. */
export type DraftProblems = { title?: string; entry?: string; steps: (string | undefined)[]; noSteps?: string };

/**
 * Checks a draft the way the engine will: a title whose id is free (`taken`: the ids of your other built workflows),
 * an entry and steps that are your skills, no skill twice, the entry not a step too.
 */
export function checkDraft(draft: WorkflowDraft, yours: string[], taken: string[] = []): DraftProblems {
  const mine = new Set(yours);
  const id = workflowIdFrom(draft.title);
  const entry = draft.entry.trim();
  const out: DraftProblems = { steps: [] };
  if (!id) out.title = 'Give it a title.';
  else if (taken.includes(id)) out.title = 'You already have a workflow with this title.';
  if (!entry) out.entry = 'Pick the skill that starts it.';
  else if (!mine.has(entry)) out.entry = `${entry} is not one of your skills.`;
  if (draft.steps.length === 0) out.noSteps = 'Add at least one step.';
  const seen = new Set<string>();
  out.steps = draft.steps.map((s) => {
    const skill = s.skill.trim();
    if (!skill) return 'Pick a skill.';
    if (!mine.has(skill)) return `${skill} is not one of your skills.`;
    if (skill === entry) return 'The entry starts it; it can\'t be a step too.';
    if (seen.has(skill)) return `${skill} is already a step.`;
    seen.add(skill);
    return undefined;
  });
  return out;
}

export const draftOk = (p: DraftProblems): boolean => !p.title && !p.entry && !p.noSteps && p.steps.every((s) => s === undefined);

/** The steps with one moved up (-1) or down (+1); unchanged at an end. */
export function moveStep<T>(steps: T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (index < 0 || index >= steps.length || to < 0 || to >= steps.length) return steps;
  const next = steps.slice();
  const [item] = next.splice(index, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}

/** The names of your skills to build with, sorted: built-in ones are not yours. */
export const yourSkillNames = (skills: { name: string; builtIn?: unknown }[]): string[] =>
  [...new Set(skills.filter((s) => !s.builtIn).map((s) => s.name))].sort((a, b) => a.localeCompare(b));

/** The picker's groups: the workflows you built first ("yours"), then those read from the files. */
export function groupEntries(entries: WorkflowEntry[]): { yours: WorkflowEntry[]; playbooks: WorkflowEntry[]; maps: WorkflowEntry[] } {
  return { yours: entries.filter((e) => e.kind === 'built'), playbooks: entries.filter((e) => e.kind === 'playbook'), maps: entries.filter((e) => e.kind === 'skill') };
}

/** New workflow is the primary action only while you have built none; after that it is an everyday one. */
export const newWorkflowTone = (entries: WorkflowEntry[] | undefined): 'primary' | 'handle' => (entries?.some((e) => e.kind === 'built') ? 'handle' : 'primary');

/**
 * Which header button is the one bone button. While the list or the scores are still being read (`entries` undefined,
 * `action` null), none is. Draft eval, Review draft and View run always lead: each is the step in hand. For Run eval,
 * Before / after's next step decides: `change` (a threshold fails and no skill changed) hands the lead to its Ask the
 * agent, `run` (a skill changed since the latest run) gives it to Run eval. Otherwise New workflow leads until you
 * have built one, and Run eval after that.
 */
export function headerTones(entries: WorkflowEntry[] | undefined, action: 'draft' | 'run' | 'view' | 'review' | null, next: 'change' | 'run' | null): { newWorkflow: 'primary' | 'handle'; evalAction: 'primary' | 'handle' } {
  if (entries === undefined || action === null) return { newWorkflow: 'handle', evalAction: 'handle' };
  if (action !== 'run') return { newWorkflow: 'handle', evalAction: 'primary' };
  if (next === 'change') return { newWorkflow: 'handle', evalAction: 'handle' };
  if (next === 'run') return { newWorkflow: 'handle', evalAction: 'primary' };
  const newWorkflow = newWorkflowTone(entries);
  return { newWorkflow, evalAction: newWorkflow === 'primary' ? 'handle' : 'primary' };
}

/** Above this many nodes a map is a wall of names: the workflow opens in List unless you picked a view. */
export const LIST_ABOVE = 40;

/** The view a workflow opens in when you haven't picked one: List for a big map, else Map. */
export const defaultView = (nodes: number): 'map' | 'list' => (nodes > LIST_ABOVE ? 'list' : 'map');
