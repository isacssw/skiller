// The Skills screen's words and checks. Pure: live frontmatter checks for the editor, install states in words, the
// scope filter, and which target failed in the latest action.
import type { Agent, ScanResult, Skill } from '../../../../src/core/types.ts';
import type { ActionView, AgentCoverage, InstallRow, Plan } from '../../../../src/engine/types.ts';

/** Each agent's name as the Skills list and drawer show it. */
export const AGENT_LABEL: Record<Agent, string> = { shared: '~/.agents', 'claude-code': 'Claude Code', codex: 'Codex', cursor: 'Cursor', antigravity: 'Antigravity' };

export type Scope = 'all' | 'private' | 'team';

const LOADERS = [
  { agent: 'claude-code', label: 'Claude Code', reads: ['claude-code'] },
  { agent: 'codex', label: 'Codex', reads: ['codex', 'shared'] },
  { agent: 'cursor', label: 'Cursor', reads: ['cursor', 'shared', 'claude-code', 'codex'] },
  { agent: 'antigravity', label: 'Antigravity', reads: ['antigravity'] },
] as const satisfies readonly { agent: Agent; label: string; reads: Agent[] }[];

const activeLoadersCache = new WeakMap<ScanResult['locations'], (typeof LOADERS)[number][]>();
const inUse = (locations: ScanResult['locations']) => {
  const hit = activeLoadersCache.get(locations);
  if (hit) return hit;
  const active = LOADERS.filter((l) => locations.some((loc) => loc.agent === l.agent && loc.exists));
  activeLoadersCache.set(locations, active);
  return active;
};

/** The Agents cell when every agent here loads the skill. */
export const ALL_AGENTS = 'All agents';

/**
 * The Agents cell: "All agents" when every agent here loads it, so only the gaps read as names. A built-in skill names
 * the one agent that ships it: other agents may read its folder, but it is that agent's own.
 */
export function agentsCell(skill: Skill, locations: ScanResult['locations']): string {
  if (skill.builtIn) return LOADERS.find((l) => l.agent === skill.builtIn)?.label ?? skill.builtIn;
  const active = inUse(locations);
  const names = loadedByActive(skill, active);
  if (names.length === 0) return 'none';
  return names.length === active.length && names.length > 1 ? ALL_AGENTS : names.join(' · ');
}

function loadedByActive(skill: Skill, active: readonly (typeof LOADERS)[number][]): string[] {
  const installs = skill.copies.flatMap((c) => c.installs);
  return active
    .filter((l) => installs.some((i) => (i.agent === l.agent && i.kind !== 'catalog') || (i.kind === 'user' && (l.reads as readonly Agent[]).includes(i.agent))))
    .map((l) => l.label);
}

/**
 * The agents on this Mac that load a skill, by name: an agent loads its own folder's copies (catalog entries aside), and your
 * (user) installs in the folders it also reads (src/engine/agents.ts). Agents with no folder on this Mac are left out.
 */
export function loadedBy(skill: Skill, locations: ScanResult['locations']): string[] {
  return loadedByActive(skill, inUse(locations));
}

export type Check = { label: string; ok: boolean };

/** The frontmatter as an agent reads it: `key: value` lines, with quotes, and `>` or `|` blocks joined. */
function frontmatter(text: string): Record<string, string> | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const out: Record<string, string> = {};
  const lines = (m[1] ?? '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i] ?? '');
    if (!kv?.[1]) continue;
    let value = (kv[2] ?? '').trim();
    const block: string[] = [];
    while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1] ?? '')) block.push((lines[++i] ?? '').trim());
    if (/^[>|]-?$/.test(value)) value = block.join(' ');
    else if (block.length > 0) value = [value, ...block].join(' ');
    out[kv[1]] = value.replace(/^(["'])(.*)\1$/, '$2');
  }
  return out;
}

/** The checks the editor shows as you type. Save stays off until every one passes. */
export function skillChecks(text: string, name: string): Check[] {
  const fm = frontmatter(text);
  const description = fm?.description?.trim() ?? '';
  return [
    { label: 'Frontmatter between two --- lines', ok: fm !== null },
    { label: `name is ${name}`, ok: fm?.name?.trim() === name },
    { label: 'description says when to use it', ok: description.length > 0 },
    { label: 'description is under 1024 characters', ok: description.length <= 1024 },
  ];
}

/** An install's state in words. */
/** The folder a "via" row reads the skill from, as people say it: "~/.agents", not "~/.agents/skills". */
const viaFolder = (row: InstallRow): string => row.note?.replace(/^loads it from /, '').replace(/\/skills\/?$/, '') ?? 'another folder';

export function stateWord(row: InstallRow): string {
  switch (row.state) {
    case 'linked': case 'copied': return 'Installed';
    case 'source': return 'Lives here';
    case 'via': return `Reads ${viaFolder(row)}`;
    case 'missing': return 'Missing';
    case 'drifted': return 'Drifted';
  }
}

/**
 * What an agent's row offers: Install where it's missing, Remove where a link or a copy of its own loads it. Not for
 * the folder that is the skill itself (Delete takes that), an agent that reads another folder (remove it there), or
 * a copy claude.ai syncs, or a drifted copy (it holds edits: Resolve first).
 */
export function installAction(row: InstallRow, shipsOwn: boolean): 'install' | 'remove' | null {
  if (row.state === 'missing') return row.dest !== 'shared' && !shipsOwn ? 'install' : null;
  if (row.note === 'synced from claude.ai') return null;
  return row.state === 'linked' || row.state === 'copied' ? 'remove' : null;
}

/** A one-agent Remove runs at once, unless it does more than that row says (other agents, callers, the list): then it asks. */
export function removeAsks(plan: Pick<Plan, 'ops' | 'notes' | 'workflows' | 'repos' | 'kept'>): boolean {
  return plan.ops.filter((o) => o.kind !== 'skip').length > 1 || plan.workflows.length > 0 || plan.repos.length > 0 || plan.notes.length > (plan.kept ? 1 : 0);
}

/** Why a row has no Remove, in a few words. */
export function installHint(row: InstallRow): string | null {
  if (row.state === 'source') return 'The skill itself lives here. Delete removes it.';
  if (row.state === 'via') return `It reads ${row.note?.replace(/^loads it from /, '') ?? 'another folder'}. Remove it there to stop it here.`;
  if (row.note === 'synced from claude.ai') return 'Remove it on claude.ai.';
  return null;
}

/** The targets that failed in the latest action on this skill, if it wasn't undone: target → error. */
export function failedTargets(history: ActionView[]): Record<string, string> {
  const last = history[0];
  if (!last || last.failed === 0 || last.undoneBy) return {};
  const out: Record<string, string> = {};
  last.ops.forEach((op, i) => {
    const r = last.results[i];
    if (r && !r.ok && !r.skipped) out[op.target] = r.error ?? 'failed';
  });
  return out;
}

/**
 * A description as a row shows it: its first sentence, cut at a word under `max` characters with "…". The row keeps
 * the whole text one hover away (a title) and the drawer shows it in full.
 */
export function blurb(description: string, max = 100): string {
  const text = description.replace(/\s+/g, ' ').trim();
  const end = /[.!?](\s|$)/.exec(text);
  const first = end ? text.slice(0, end.index + 1) : text;
  if (first.length <= max) return first;
  const cut = first.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[,;:\s—-]+$/, '')}…`;
}

/**
 * Which of the quiet columns earn their place: Loaded by only when some row isn't loaded by every agent (it then shows
 * just those rows' gaps), Source only when some row has one.
 */
export const quietColumns = (rows: { agents: string; source: string | null }[]): { agents: boolean; source: boolean } => ({
  agents: rows.some((r) => r.agents !== ALL_AGENTS),
  source: rows.some((r) => r.source !== null && r.source !== ''),
});

/** The links Sync missing makes: each agent's gaps, counted once per agent. Clashes are explained in its preview. */
export const missingLinks = (agents: readonly AgentCoverage[]): number => agents.reduce((n, a) => n + a.missing.length, 0);

/** The skills a skill calls, as chips: installed ones first (each opens), then each one not installed here. */
export const skillCalls = (installed: readonly string[], missing: readonly string[]): { name: string; missing: boolean }[] =>
  [...installed.map((name) => ({ name, missing: false })), ...missing.map((name) => ({ name, missing: true }))];

/** What an agent's state word means, on hover: "linked" and "loads it" are not self-evident. */
export function stateMeaning(row: InstallRow): string {
  switch (row.state) {
    case 'linked': return 'A link to the skill\'s folder: an edit there shows here.';
    case 'copied': return 'Its own copy: an edit elsewhere doesn\'t reach it.';
    case 'source': return 'The skill\'s own folder.';
    case 'via': return `It reads the skill from ${row.note?.replace(/^loads it from /, '') ?? 'another folder'}.`;
    case 'missing': return 'This agent doesn\'t have it.';
    case 'drifted': return 'Its copy differs from the others.';
  }
}

/**
 * How a skill's detail opens beside Skills. `split` (the pick): a drawer beside the list, which drops its low-value
 * columns rather than squeeze the names. `overlay`: the drawer slides over the list, which keeps its width. `page`:
 * the skill takes the whole pane, with Back. One constant: change it here to try another.
 */
export type DrawerLayout = 'split' | 'overlay' | 'page';
export const DRAWER_LAYOUT: DrawerLayout = 'split';

/**
 * Classes for the drawer (`aside`), its scrolling `body` and the list behind it, per layout. One width at all times:
 * nothing it shows (a proposal, the chat) widens it, so the list beside it never reflows mid-action; the wide diff
 * opens in its dialog. The drawer is a column: its header and tabs stay put above the body, which scrolls on its own,
 * so nothing ever slides under the tabs. The body's scrollbar keeps its gutter, so its content never rewraps when the
 * scrollbar shows.
 */
export function drawerLayout(layout: DrawerLayout): { aside: string; body: string; list: string } {
  const body = 'min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]';
  switch (layout) {
    case 'split': return {
      aside: 'ml-auto flex w-[clamp(400px,36%,520px)] shrink-0 flex-col overflow-hidden border-l border-line max-[1100px]:w-auto max-[1100px]:flex-1 max-[1100px]:border-l-0',
      body,
      list: 'max-[1100px]:hidden',
    };
    case 'overlay': return {
      aside: 'absolute inset-y-0 right-0 z-30 flex w-[min(520px,90%)] flex-col overflow-hidden border-l border-line-strong shadow-2xl shadow-black max-[1100px]:w-full',
      body,
      list: '',
    };
    case 'page': return { aside: 'flex min-w-0 flex-1 flex-col overflow-hidden', body, list: 'hidden' };
  }
}

export const isDrawerLayout = (v: unknown): v is DrawerLayout => v === 'split' || v === 'overlay' || v === 'page';
