// Workflows you build from your own skills: one JSON file each in `<home>/.skiller/workflows/<id>.json`, written
// atomically. A built workflow names skills; it never writes to a skill folder. One skill can sit in several.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BuiltWorkflow, ScanResult, Workflow, WorkflowEdge, WorkflowEntry, WorkflowNode, WorkflowStep } from '../core/types.ts';
import { isRecord, isString, readJsonOrNull } from '../lib/guards.ts';
import { isYourCopy, isYours } from './records.ts';
import { skillerDir, writeJsonAtomic } from './store.ts';
import type { WorkflowInput } from './types.ts';

/** A built workflow's id where workflows from the files are listed beside it: `built:<id>`. */
const BUILT = 'built:';
const builtRef = (id: string): string => `${BUILT}${id}`;
export const builtId = (ref: string): string | null => (ref.startsWith(BUILT) ? ref.slice(BUILT.length) : null);

/** Kebab-case from a title: "Bug fix, end to end" → `bug-fix-end-to-end`. Empty when the title has no letters or digits. */
const workflowId = (title: string): string => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');

const isWorkflowId = (v: unknown): v is string => isString(v) && /^[a-z0-9][a-z0-9-]{0,59}$/.test(v);
const isStep = (v: unknown): v is WorkflowStep => isRecord(v) && isString(v.skill) && isString(v.when) && isString(v.how);
const isBuilt = (v: unknown): v is BuiltWorkflow =>
  isRecord(v) && isWorkflowId(v.id) && isString(v.title) && isString(v.description) && isString(v.entry)
  && Array.isArray(v.steps) && v.steps.every(isStep) && isString(v.createdAt) && isString(v.updatedAt);

const workflowsDir = (home: string): string => join(skillerDir(home), 'workflows');
const fileOf = (home: string, id: string): string => join(workflowsDir(home), `${id}.json`);

/** Your built workflows, by title. A broken file is left out, never trusted. */
function readBuiltWorkflows(home: string): BuiltWorkflow[] {
  let names: string[];
  try { names = readdirSync(workflowsDir(home)).filter((f) => f.endsWith('.json')); } catch { return []; }
  return names.flatMap((name) => {
    const w = readJsonOrNull(join(workflowsDir(home), name), isBuilt);
    return w && `${w.id}.json` === name ? [w] : [];
  }).sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

export const readBuiltWorkflow = (home: string, id: string): BuiltWorkflow | null =>
  isWorkflowId(id) ? readJsonOrNull(fileOf(home, id), (v): v is BuiltWorkflow => isBuilt(v) && v.id === id) : null;

/** The SKILL.md of one of your skills, if it is on this Mac. Built-in skills are not yours to build with. */
function yourSkillFile(scan: ScanResult, name: string): string | null {
  const skill = scan.skills.find((s) => s.name === name && isYours(s));
  const copy = skill ? (skill.copies.find(isYourCopy) ?? skill.copies[0]) : undefined;
  return copy ? join(copy.realPath, 'SKILL.md') : null;
}

/** The input cleaned, or why it can't be saved. Steps keep their order; text is trimmed. */
function checked(scan: ScanResult, input: unknown): Required<WorkflowInput> {
  if (!isRecord(input)) throw new Error('A workflow needs a title, an entry skill and its steps.');
  const title = isString(input.title) ? input.title.trim() : '';
  if (!workflowId(title)) throw new Error('Give the workflow a title.');
  const entry = isString(input.entry) ? input.entry.trim() : '';
  if (!entry) throw new Error('Pick the skill that starts the workflow.');
  if (!yourSkillFile(scan, entry)) throw new Error(`${entry} is not one of your skills.`);
  if (!Array.isArray(input.steps) || !input.steps.every(isStep)) throw new Error('Each step names a skill, when it is called and how.');
  const steps = input.steps.map((s) => ({ skill: s.skill.trim(), when: s.when.trim(), how: s.how.trim() }));
  if (steps.length === 0) throw new Error('Add at least one step.');
  const seen = new Set<string>();
  for (const s of steps) {
    if (s.skill === entry) throw new Error(`${entry} starts the workflow, so it can't be a step too.`);
    if (seen.has(s.skill)) throw new Error(`${s.skill} is a step twice.`);
    seen.add(s.skill);
    if (!yourSkillFile(scan, s.skill)) throw new Error(`${s.skill || 'A step'} is not one of your skills.`);
  }
  return { title, description: isString(input.description) ? input.description.trim() : '', entry, steps };
}

export function createWorkflows({ home, scan, now = () => new Date() }: { home: string; scan: () => ScanResult; now?: () => Date }) {
  const write = (w: BuiltWorkflow): BuiltWorkflow => { writeJsonAtomic(fileOf(home, w.id), w); return w; };
  const existing = (id: unknown): BuiltWorkflow => {
    const w = isString(id) ? readBuiltWorkflow(home, id) : null;
    if (!w) throw new Error(`No workflow of yours called ${String(id)}.`);
    return w;
  };

  return {
    list: (): BuiltWorkflow[] => readBuiltWorkflows(home),
    entries: (): WorkflowEntry[] => readBuiltWorkflows(home).map((w) => ({ id: builtRef(w.id), kind: 'built', title: w.title, skill: w.entry })),

    create: async (input: WorkflowInput): Promise<BuiltWorkflow> => {
      const clean = checked(scan(), input);
      const id = workflowId(clean.title);
      if (existsSync(fileOf(home, id))) throw new Error(`You already have a workflow called ${readBuiltWorkflow(home, id)?.title ?? id}. Pick another title.`);
      const at = now().toISOString();
      return write({ id, ...clean, createdAt: at, updatedAt: at });
    },

    update: async (input: WorkflowInput & { id: string }): Promise<BuiltWorkflow> => {
      const before = existing(isRecord(input) && isString(input.id) ? (builtId(input.id) ?? input.id) : undefined);
      return write({ ...before, ...checked(scan(), input), id: before.id, createdAt: before.createdAt, updatedAt: now().toISOString() });
    },

    /** Deletes the file and hands back what it held, so `restore` can put it back as it was. */
    remove: async (id: string): Promise<BuiltWorkflow> => {
      const w = existing(isString(id) ? (builtId(id) ?? id) : undefined);
      rmSync(fileOf(home, w.id), { force: true });
      return w;
    },

    /** Undo a delete: writes the workflow back as it was, unless another took its id since. */
    restore: async (w: BuiltWorkflow): Promise<BuiltWorkflow> => {
      if (!isBuilt(w)) throw new Error('That is not a workflow Skiller can restore.');
      if (existsSync(fileOf(home, w.id))) throw new Error(`A workflow called ${w.id} exists again, so this one can't come back under that name.`);
      return write(w);
    },

    /** The titles of your built workflows that use a skill, as entry or step. */
    using: (name: string): string[] => readBuiltWorkflows(home).filter((w) => w.entry === name || w.steps.some((s) => s.skill === name)).map((w) => w.title),
  };
}

/**
 * A built workflow as a map: the entry, then each step in order, with an edge from the entry to each step whose call
 * is the step's when and how. A step whose skill is gone (or is no longer yours) shows as missing, not an error.
 */
export function mapBuilt(scan: ScanResult, home: string, w: BuiltWorkflow): Workflow {
  const file = fileOf(home, w.id);
  const node = (name: string, group: string, depth: number, stage?: number): WorkflowNode => {
    const path = yourSkillFile(scan, name);
    return { id: `skill:${name}`, kind: 'skill', label: name, path: path ?? '', group, depth, missing: path === null, ...(stage === undefined ? {} : { stage }) };
  };
  const entry = node(w.entry, 'entry', 0);
  const steps = w.steps.map((s, i) => node(s.skill, 'skill', 1, i));
  const edges: WorkflowEdge[] = w.steps.map((s, i) => ({
    from: entry.id,
    to: `skill:${s.skill}`,
    calls: [{ via: 'list', section: `Step ${i + 1}`, context: [s.when && `When: ${s.when}`, s.how && `How: ${s.how}`].filter(Boolean).join('\n'), file, line: i + 1 }],
  }));
  return { id: builtRef(w.id), kind: 'built', title: w.title, skill: w.entry, entry: entry.id, root: dirname(file), nodes: [entry, ...steps], edges, built: w };
}
