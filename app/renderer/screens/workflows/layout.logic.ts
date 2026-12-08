// Lays a workflow out in columns (the map) and sections (its List twin). Pure, so tests can import it.
import type { Workflow, WorkflowNode } from '../../../../src/core/types.ts';

/** A node's narrowest width; with room in the pane, every node widens alike, up to MAX_NODE_W, to fit the names. */
export const NODE_W = 176;
const MAX_NODE_W = 288;
/** Monospace 12 px: about this many px a character, and the text's padding inside a node. */
const CHAR_W = 7.2;
const TEXT_PAD = 18;
/** With a pane, a node is always wide enough for a name this long; a map then too wide for the pane scales down. */
const NAME_CHARS = 26;
export const NODE_H = 26;
const ROW_GAP = 6;
const COL_GAP = 40;
/** A built workflow's steps sit closer: one row, no edge loops back. */
const STEP_GAP = 24;
const TOP = 44;
/** Room around the map for a node's focus ring (6 px) and selection ring, so neither is cut off at the edge. */
const INSET = 10;
/** How far a node's widest ring reaches past its box. */
export const RING = 6;

export type Placed = WorkflowNode & { x: number; y: number; col: number; /** The node's width. */ w: number };
export type Column = { title: string; x: number };

function columnKey(node: WorkflowNode): string {
  if (node.group === 'entry') return '0:entry';
  if (node.kind === 'doc') return '1:docs';
  if (node.group === 'skill') return '2:skill';
  return `3:${node.group}`;
}

function titleFor(key: string): string {
  const [, name = ''] = key.split(':');
  if (name === 'entry') return 'Entry';
  if (name === 'docs') return 'Playbooks and docs';
  if (name === 'skill') return 'Skills';
  return `${name[0]?.toUpperCase() ?? ''}${name.slice(1)}s`;
}

export type Group = { title: string; nodes: WorkflowNode[] };

const byDepthThenName = (a: WorkflowNode, b: WorkflowNode): number => a.depth - b.depth || a.label.localeCompare(b.label);

/**
 * The map's columns, left to right, each with its nodes top to bottom. A skill's map: the entry, its docs, called
 * skills, then one column per prefix group. A playbook workflow: the entry, the playbooks it runs in the order they
 * run (opening-a-pr above babysit), the skills they call, then docs. A workflow you built: the entry, then one column
 * per step, in order.
 */
function columnsOf(workflow: Workflow): Group[] {
  if (workflow.kind === 'built') {
    // One row, read left to right: the entry, then step 1, step 2, …
    return [
      { title: 'Entry', nodes: workflow.nodes.filter((n) => n.group === 'entry') },
      ...stepsOf(workflow).map((n, i) => ({ title: `Step ${i + 1}`, nodes: [n] })),
    ].filter((c) => c.nodes.length > 0);
  }
  if (workflow.kind === 'playbook') {
    const stages = workflow.nodes.filter((n) => n.stage !== undefined).sort((a, b) => (a.stage ?? 0) - (b.stage ?? 0));
    const skills = workflow.nodes.filter((n) => n.kind === 'skill').sort((a, b) => a.label.localeCompare(b.label));
    const docs = workflow.nodes.filter((n) => n.kind === 'doc' && n.stage === undefined).sort(byDepthThenName);
    return [
      { title: 'Entry', nodes: stages.slice(0, 1) },
      { title: 'Stages', nodes: stages.slice(1) },
      { title: 'Called skills', nodes: skills },
      { title: 'Docs', nodes: docs },
    ].filter((c) => c.nodes.length > 0);
  }
  const byKey = new Map<string, WorkflowNode[]>();
  for (const node of workflow.nodes) byKey.set(columnKey(node), [...(byKey.get(columnKey(node)) ?? []), node]);
  return [...byKey.keys()].sort().map((key) => ({ title: titleFor(key), nodes: (byKey.get(key) ?? []).slice().sort(byDepthThenName) }));
}

/** A built workflow's steps, in order. */
const stepsOf = (workflow: Workflow): WorkflowNode[] => workflow.nodes.filter((n) => n.stage !== undefined).sort((a, b) => (a.stage ?? 0) - (b.stage ?? 0));

/**
 * A built workflow's map arrows: the entry to step 1, step 1 to step 2, and so on. Each arrow stands for the call
 * that is its step (`edge`: the entry → that step), so clicking it shows that step's when and how.
 */
export function sequenceOf(workflow: Workflow): { from: string; to: string; edge: { from: string; to: string } }[] {
  if (workflow.kind !== 'built') return [];
  const entry = workflow.nodes.find((n) => n.group === 'entry');
  if (!entry) return [];
  const steps = stepsOf(workflow);
  return steps.map((n, i) => ({ from: steps[i - 1]?.id ?? entry.id, to: n.id, edge: { from: entry.id, to: n.id } }));
}

/** The List twin's sections: the map's columns top to bottom, so a playbook reads Entry → playbooks → skills → docs. */
export function sectionsOf(workflow: Workflow): Group[] {
  if (workflow.kind === 'built') {
    return [
      { title: 'Entry', nodes: workflow.nodes.filter((n) => n.group === 'entry') },
      { title: 'Steps, in order', nodes: stepsOf(workflow) },
    ].filter((c) => c.nodes.length > 0);
  }
  return columnsOf(workflow).map((c) => (c.title === 'Stages' ? { ...c, title: 'Playbooks, in order' } : c));
}

/**
 * Places the nodes. `room` is the pane's width in px: nodes widen past NODE_W, all by the same amount, up to what the
 * longest name needs or the pane can hold, and always to fit a name of NAME_CHARS, so names use the space before they
 * truncate. Without it, NODE_W.
 */
export function layout(workflow: Workflow, room?: number): { nodes: Placed[]; columns: Column[]; width: number; height: number; nodeW: number } {
  const groups = columnsOf(workflow);
  const built = workflow.kind === 'built';
  const gap = built ? STEP_GAP : COL_GAP;
  const loop = built ? 0 : 40;
  const need = Math.max(0, ...workflow.nodes.map((n) => Math.ceil(textOf(n).length * CHAR_W + TEXT_PAD + (n.missing ? 8 * CHAR_W : 0))));
  const fits = room === undefined || !groups.length ? NODE_W
    : Math.max(Math.ceil(NAME_CHARS * CHAR_W + TEXT_PAD), Math.floor((room - 2 * INSET - loop - (groups.length - 1) * gap) / groups.length));
  const nodeW = Math.max(NODE_W, Math.min(MAX_NODE_W, need, fits));
  const nodes: Placed[] = [];
  const columns: Column[] = [];
  let tallest = 0;
  groups.forEach((group, col) => {
    const x = INSET + col * (nodeW + gap);
    columns.push({ title: group.title, x });
    group.nodes.forEach((node, row) => nodes.push({ ...node, col, x, y: TOP + row * (NODE_H + ROW_GAP), w: nodeW }));
    tallest = Math.max(tallest, group.nodes.length);
  });
  // Center the entry vertically against the tallest column; in a playbook workflow, center every column.
  const height = TOP + tallest * (NODE_H + ROW_GAP) + 20;
  const shift = (count: number) => Math.max(0, ((tallest - count) * (NODE_H + ROW_GAP)) / 2);
  groups.forEach((group, col) => {
    const centered = workflow.kind !== 'skill' || group.nodes.some((n) => n.group === 'entry');
    if (centered) for (const n of nodes) if (n.col === col) n.y += shift(group.nodes.length);
  });
  // The right side keeps room for edges that loop back (at most 40 px past a box), then the inset.
  return { nodes, columns, width: INSET + groups.length * (nodeW + gap) - gap + loop + INSET, height, nodeW };
}

/** A node's name as its column shows it: a prefix group's name is dropped inside its own column (principle-x shows as x). */
const textOf = (node: WorkflowNode): string => (node.label.startsWith(`${node.group}-`) ? node.label.slice(node.group.length + 1) : node.label);

/**
 * The text shown in a node: a prefix group's name is dropped inside its own column (principle-x shows as x). `reserve`
 * keeps room, in characters, for a tag such as MISSING.
 */
export function shortLabel(node: WorkflowNode, reserve = 0, width = NODE_W): string {
  const label = textOf(node);
  const max = Math.floor((width - TEXT_PAD) / CHAR_W) - reserve;
  return label.length > max ? `${label.slice(0, max - 1)}…` : label;
}

/** An SVG path from one node to another: right side to left side, or a loop on the right for same or earlier columns. */
/**
 * An edge from the right side of `from` to the left side of `to`. An edge that skips a column (`between`: the nodes
 * placed in the columns it crosses) runs along a lane above or below them, never behind a box, so it reads as leaving
 * its own node.
 */
export function edgePath(from: Placed, to: Placed, between: Placed[] = []): string {
  const fy = from.y + NODE_H / 2;
  const ty = to.y + NODE_H / 2;
  if (to.col > from.col) {
    const sx = from.x + from.w;
    const ex = to.x;
    const crossed = between.filter((n) => n.col > from.col && n.col < to.col);
    const hits = crossed.filter((n) => Math.min(fy, ty) - 6 < n.y + NODE_H && Math.max(fy, ty) + 6 > n.y);
    if (hits.length > 0) {
      const above = Math.min(...crossed.map((n) => n.y)) - 10;
      const below = Math.max(...crossed.map((n) => n.y + NODE_H)) + 10;
      const lane = Math.abs((fy + ty) / 2 - above) <= Math.abs((fy + ty) / 2 - below) ? above : below;
      const x1 = Math.min(...crossed.map((n) => n.x));
      const x2 = Math.max(...crossed.map((n) => n.x + n.w));
      const m1 = (sx + x1) / 2;
      const m2 = (x2 + ex) / 2;
      return `M${sx},${fy} C${m1},${fy} ${m1},${lane} ${x1},${lane} L${x2},${lane} C${m2},${lane} ${m2},${ty} ${ex},${ty}`;
    }
    const mid = (sx + ex) / 2;
    return `M${sx},${fy} C${mid},${fy} ${mid},${ty} ${ex},${ty}`;
  }
  const sx = from.x + from.w;
  const ex = to.x + to.w;
  const bulge = Math.max(sx, ex) + 18 + Math.min(22, Math.abs(ty - fy) / 10);
  return `M${sx},${fy} C${bulge},${fy} ${bulge},${ty} ${ex},${ty}`;
}

/** An arrowhead pointing into the left side of `to`, where a forward edge ends. */
export function arrowHead(to: Pick<Placed, 'x' | 'y'>): string {
  const y = to.y + NODE_H / 2;
  return `M${to.x - 7},${y - 4} L${to.x},${y} L${to.x - 7},${y + 4} Z`;
}
