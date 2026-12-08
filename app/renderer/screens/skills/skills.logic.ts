// The Skills screen's words and checks. Pure: live frontmatter checks for the editor, install states in words, the
// scope filter, and which target failed in the latest action.
import type { Agent, ScanResult, Skill } from '../../../../src/core/types.ts';
import type { ActionView, InstallRow, SkillEvidence, SuiteEvidence } from '../../../../src/engine/types.ts';

export type Scope = 'all' | 'private' | 'team';

const LOADERS = [
  { agent: 'claude-code', label: 'Claude Code', reads: ['claude-code'] },
  { agent: 'codex', label: 'Codex', reads: ['codex', 'shared'] },
  { agent: 'cursor', label: 'Cursor', reads: ['cursor', 'shared', 'claude-code', 'codex'] },
  { agent: 'antigravity', label: 'Antigravity', reads: ['antigravity'] },
] as const satisfies readonly { agent: Agent; label: string; reads: Agent[] }[];

const inUse = (locations: ScanResult['locations']) => LOADERS.filter((l) => locations.some((loc) => loc.agent === l.agent && loc.exists));

/** The Agents cell when every agent here loads the skill. */
export const ALL_AGENTS = 'All agents';

/**
 * The Agents cell: "All agents" when every agent here loads it, so only the gaps read as names. A built-in skill names
 * the one agent that ships it: other agents may read its folder, but it is that agent's own.
 */
export function agentsCell(skill: Skill, locations: ScanResult['locations']): string {
  if (skill.builtIn) return LOADERS.find((l) => l.agent === skill.builtIn)?.label ?? skill.builtIn;
  const names = loadedBy(skill, locations);
  if (names.length === 0) return 'none';
  return names.length === inUse(locations).length && names.length > 1 ? ALL_AGENTS : names.join(' · ');
}

/**
 * The agents on this Mac that load a skill, by name: an agent loads its own folder's copies (catalog entries aside), and your
 * (user) installs in the folders it also reads (src/engine/agents.ts). Agents with no folder on this Mac are left out.
 */
export function loadedBy(skill: Skill, locations: ScanResult['locations']): string[] {
  const installs = skill.copies.flatMap((c) => c.installs);
  return inUse(locations)
    .filter((l) => installs.some((i) => (i.agent === l.agent && i.kind !== 'catalog') || (i.kind === 'user' && (l.reads as readonly Agent[]).includes(i.agent))))
    .map((l) => l.label);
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

/** The SKILL.md body below the frontmatter, for the preview. */
export const body = (text: string): string => text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();

/** An install's state in words. */
export function stateWord(row: InstallRow): string {
  switch (row.state) {
    case 'linked': return 'linked';
    case 'copied': return 'copied';
    case 'source': return 'source here';
    case 'via': return 'loads it';
    case 'missing': return 'missing';
    case 'drifted': return 'drifted';
  }
}

/** A present install Skiller didn't make: read-only. */
export const isForeign = (row: InstallRow): boolean => !row.managed && row.state !== 'missing' && row.state !== 'via';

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
 * The Eval column: a glyph and a state word, and the numbers or "Multiple suites" under it. Untested is not bad
 * health, so it is an empty cell (`label` keeps the word for a screen reader), never "untested" on every row.
 */
export function evidenceCell(e: SkillEvidence | undefined): { word: string; glyph: string; label: string; detail: string; tone: 'blood' | 'bone' | 'fog' | 'grave' } {
  if (!e || e.suites.length === 0) return { word: '', glyph: '—', label: 'No eval yet', detail: '', tone: 'grave' };
  const tone = e.state === 'fail' ? 'blood' : e.state === 'pass' ? 'bone' : e.state === 'stale' ? 'fog' : 'grave';
  const glyph = e.state === 'pass' ? '✓' : e.state === 'fail' ? '✗' : e.state === 'stale' ? '○' : '';
  const head = { word: e.state, glyph, label: e.state, tone } as const;
  if (e.suites.length > 1) return { ...head, detail: `Multiple suites (${e.suites.length})` };
  const s = e.suites[0];
  const p = s?.point;
  return { ...head, detail: p ? `${p.completion.passed}/${p.completion.ran} · ${s.title}` : `${s?.title ?? ''} · no verdict yet` };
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

/** One suite's line in the drawer: "bug-fix suite v2 · pass · 7/9 · rubric 78 · run #6". */
export function suiteEvidenceLine(s: SuiteEvidence): string {
  const p = s.point;
  const head = `${s.title} suite v${s.version} · ${s.state}`;
  if (!p) return `${head} · no run with a verdict yet`;
  return `${head} · ${p.completion.passed}/${p.completion.ran} trials · rubric ${p.rubric.score ?? '—'}${p.rubric.incomplete ? ' incomplete' : ''} · run #${p.number}${s.agent ? ` · ${s.agent}` : ''}`;
}

/**
 * Skills' one line for your skills: how their evals are going, the answer the column below spreads over rows.
 * Counts only skills of yours (`names`); untested is not counted as a problem.
 */
export function evalSummary(evidence: SkillEvidence[], names: ReadonlySet<string>): { tested: number; failing: number; stale: number } {
  const mine = evidence.filter((e) => names.has(e.skill) && e.suites.length > 0);
  return { tested: mine.length, failing: mine.filter((e) => e.state === 'fail').length, stale: mine.filter((e) => e.state === 'stale').length };
}

/** The Eval filter on Skills. */
export type EvidenceFilter = 'all' | SkillEvidence['state'];
export const matchesEvidence = (e: SkillEvidence | undefined, f: EvidenceFilter): boolean => f === 'all' || (e?.state ?? 'untested') === f;
export const isEvidenceFilter = (v: string): v is EvidenceFilter => ['all', 'pass', 'fail', 'stale', 'untested'].includes(v);

/**
 * The drawer widens once the agent's proposal shows (drafting, ready, failed or applied with Undo) and keeps that width
 * until the drawer closes or another skill opens: `wide` is whether it is wide already.
 */
export const drawerWide = (wide: boolean, status: 'drafting' | 'ready' | 'failed' | 'applied' | 'discarded'): boolean =>
  wide || status !== 'discarded';
