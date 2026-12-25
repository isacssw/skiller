// The skills lifecycle (plan section 3b): add from a repository, create, edit, sync missing, resolve drift and
// clash, delete, and the History with Retry failed and Undo. Every write is a plan first: a `plan…` call returns the
// exact operations and keeps them under an id; `applyPlan(id)` runs exactly those, records the result, and updates
// Skiller's lock as each operation succeeds.
import { createHash, randomUUID } from 'node:crypto';
import { accessSync, constants, existsSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { parseFrontmatter } from '../core/frontmatter.ts';
import { hashFolder } from '../core/hash.ts';
import { SKIP_DIRS } from '../core/locations.ts';
import type { Copy, Harness, ScanResult, Skill } from '../core/types.ts';
import { isRecord, isString, readJsonOrNull } from '../lib/guards.ts';
import { AGENTS, DEST_FOLDER, DEST_LABEL, DESTINATIONS, READS_FROM, type AgentDef, type Destination } from './agents.ts';
import { fetchRepo, parseRepoAddress, SKILL_NAME, type Fetched } from './fetch.ts';
import type { Provenance } from './model.ts';
import { chooseApp } from './editors.logic.ts';
import { inverse, lstatOrNull, runOp, type Host, type Trace } from './ops.ts';
import { isYourCopy, isYours, loadingOf } from './records.ts';
import { readLock, readSettings, skillerDir, sourcesDir, writeJsonAtomic, writeLock, writeSettings, writeTextAtomic, type Lock, type LockEntry } from './store.ts';
import {
  TOOL_SKILL_KINDS,
  type ActionView, type ClashCopy, type EditorApp, type EditorsView, type FetchResult, type FileChange, type InstallRow, type LibrarySkill, type Op, type OpResult, type Plan, type PlanKind, type PlannedOp, type Settings, type SkillDetail,
} from './types.ts';
import { HERE, IS_MAC } from '../lib/platform.ts';

export type LifecycleContext = {
  home: string;
  host: Host;
  /** The last scan (rescanned after any write). */
  scan: () => ScanResult;
  /** Marks the scan stale after a write. */
  changed: () => void;
  /** The entry skills of workflows that call `name`. */
  workflowsUsing: (name: string) => string[];
};

/**
 * An action as kept in `~/.skiller/history.json`: the view, plus what Undo needs: `lockChanged`, `lockAdded` and
 * `settingsChanged` hold only the entries the action changed, so an undo puts back those and leaves what other actions
 * did since. `lockBefore` and `settingsBefore` are an earlier version's whole files: still undone that way, and never
 * written now, so that version, reading these records, restores nothing rather than a partial lock as the whole.
 */
type ActionRecord = Omit<ActionView, 'failed' | 'canUndo'> & {
  traces: (Trace | null)[]; lockChanged?: Lock; lockAdded?: string[]; settingsChanged?: Partial<Settings>;
  lockBefore?: Lock; settingsBefore?: Settings;
};

const HISTORY_MAX = 200;

/** Every settings field, so a new one can't be left out of what an undo puts back. */
const SETTINGS_KEYS = { newSkillFolder: true, keptClashes: true, toolSkills: true } satisfies Record<keyof Settings, true>;
const isSettingsKey = (k: string): k is keyof Settings => k in SETTINGS_KEYS;
const differs = (a: unknown, b: unknown): boolean => JSON.stringify(a) !== JSON.stringify(b);

/** The app Open in used last: `<home>/.skiller/editor.json`, apart from settings.json so an Undo never changes it. */
const editorFile = (home: string): string => join(skillerDir(home), 'editor.json');
const readLastEditor = (home: string): string | null => {
  const saved = readJsonOrNull(editorFile(home), isRecord);
  return isString(saved?.app) ? saved.app : null;
};

const isActionRecord = (v: unknown): v is ActionRecord =>
  isRecord(v) && isString(v.id) && isString(v.at) && isString(v.kind) && isString(v.title) && Array.isArray(v.skills)
  && Array.isArray(v.ops) && Array.isArray(v.results) && Array.isArray(v.traces)
  && (v.lockBefore === undefined || isRecord(v.lockBefore))
  && (v.lockChanged === undefined || isRecord(v.lockChanged))
  && (v.settingsChanged === undefined || isRecord(v.settingsChanged))
  && (v.lockAdded === undefined || (Array.isArray(v.lockAdded) && v.lockAdded.every(isString)))
  && (v.settingsBefore === undefined || isRecord(v.settingsBefore));

const isHistoryFile = (v: unknown): v is { version: 1; actions: unknown[] } => isRecord(v) && v.version === 1 && Array.isArray(v.actions);

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Replaces (or adds) the frontmatter `name` of a SKILL.md. */
function renameSkillMd(text: string, name: string): string {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m?.[1]) return `---\nname: ${name}\n---\n\n${text}`;
  const body = /^name:.*$/m.test(m[1]) ? m[1].replace(/^name:.*$/m, `name: ${name}`) : `name: ${name}\n${m[1]}`;
  return text.replace(m[1], () => body);
}

/** What stops a SKILL.md from saving: no frontmatter, a different name, no description. Null when it can save. */
export function skillMdProblem(text: string, name: string): string | null {
  if (!/^---\r?\n[\s\S]*?\r?\n---/.test(text)) return 'SKILL.md needs frontmatter between two --- lines.';
  const fm = parseFrontmatter(text);
  if (fm.name?.trim() !== name) return `The name must stay ${name}.`;
  if (!fm.description?.trim()) return 'The frontmatter needs a description: agents pick skills by it.';
  return null;
}

/** Every file in a folder (relative paths), skipping .git and the like. */
function listFiles(dir: string, limit = 500): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    let entries;
    try { entries = readdirSync(join(dir, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= limit) return;
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(child); } else if (e.name !== '.DS_Store') out.push(child);
    }
  };
  walk('');
  return out.sort();
}

/** Each file's sha256 digest, for telling what an editor changed. */
function fileHashes(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of listFiles(dir, 5000)) {
    try {
      out.set(f, createHash('sha256').update(readFileSync(join(dir, f))).digest('hex'));
    } catch { /* a file that vanished mid-read */ }
  }
  return out;
}

function filesRevision(files: Map<string, string>): string {
  const hash = createHash('sha256');
  for (const [f, digest] of [...files].sort(([a], [b]) => a.localeCompare(b))) hash.update(`${f}\0${digest}\0`);
  return hash.digest('hex').slice(0, 16);
}

function compareFiles(before: Map<string, string>, after: Map<string, string>): FileChange[] {
  const changes: FileChange[] = [];
  for (const [f, h] of after) {
    const old = before.get(f);
    if (old === undefined) changes.push({ path: f, change: 'added' });
    else if (old !== h) changes.push({ path: f, change: 'modified' });
  }
  for (const f of before.keys()) if (!after.has(f)) changes.push({ path: f, change: 'removed' });
  return changes.sort((a, b) => a.path.localeCompare(b.path));
}

const realOrNull = (path: string): string | null => {
  try { return realpathSync(path); } catch { return null; }
};

const HARNESS_LABEL: Record<Harness, string> = { 'claude-code': 'Claude Code', codex: 'Codex', cursor: 'Cursor', antigravity: 'Antigravity' };

/** Why a built-in copy is read-only: who ships it and what would undo an edit. */
function builtInReason(copy: Copy): string {
  const agent = HARNESS_LABEL[copy.builtIn ?? 'claude-code'];
  if (copy.installs.some((i) => i.kind === 'synced') || copy.realPath.includes('/.claude/skills/synced/')) return `Built into ${agent}: claude.ai syncs it. Edit it there.`;
  return `Built into ${agent}: its next update would undo your change.`;
}

export function createLifecycle(ctx: LifecycleContext) {
  const { home, host } = ctx;
  const plans = new Map<string, Plan>();
  const fetches = new Map<string, Fetched>();
  // One snapshot per skill (digests only), replaced on each Open in: an editor session can last as long as it likes.
  const editorSnapshots = new Map<string, { files: Map<string, string>; lastRevision: string }>();
  const historyPath = join(skillerDir(home), 'history.json');
  const draftPath = (name: string): string => join(skillerDir(home), 'drafts', name, 'SKILL.md');
  const realHome = realOrNull(home) ?? home;
  const tilde = (p: string): string => {
    for (const h of [home, realHome]) if (p.startsWith(h + sep)) return `~${p.slice(h.length)}`;
    return p;
  };
  const inSources = (p: string): boolean => [sourcesDir(home), join(realHome, '.skiller/sources')].some((d) => p.startsWith(d + sep));
  const expand = (p: string): string => resolve(p.startsWith('~/') || p === '~' ? join(home, p.slice(1)) : p);

  // --- Reading

  let historyCache: { mtimeMs: number; size: number; ino: number; actions: ActionRecord[] } | null = null;
  const readHistory = (): ActionRecord[] => {
    let st: ReturnType<typeof statSync>;
    try { st = statSync(historyPath); } catch { historyCache = null; return []; }
    if (historyCache && historyCache.mtimeMs === st.mtimeMs && historyCache.size === st.size && historyCache.ino === st.ino) {
      return historyCache.actions;
    }
    const actions = readJsonOrNull(historyPath, isHistoryFile)?.actions.filter(isActionRecord) ?? [];
    historyCache = { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, actions };
    return actions;
  };
  /**
   * An earlier version's whole-file snapshots (lockBefore/settingsBefore) stay only on the record that can still be
   * undone, or on the one whose newest undo failed in part: an older one would write the whole lock back.
   */
  const stripOldSnapshots = (actions: ActionRecord[]): ActionRecord[] => {
    const newest = actions[0];
    const keep = new Set<string>();
    if (newest && newest.kind !== 'undo' && !newest.undoneBy) keep.add(newest.id);
    if (newest?.kind === 'undo' && newest.undoOf && newest.results.some((r) => !r.ok)) keep.add(newest.undoOf);
    return actions.map((rec) => {
      if (keep.has(rec.id)) return rec;
      if (rec.lockBefore === undefined && rec.settingsBefore === undefined) return rec;
      const { lockBefore: _l, settingsBefore: _s, ...slim } = rec;
      return slim;
    });
  };
  const writeHistory = (actions: ActionRecord[]): void => {
    const trimmed = stripOldSnapshots(actions.slice(0, HISTORY_MAX));
    writeJsonAtomic(historyPath, { version: 1, actions: trimmed });
    try {
      const st = statSync(historyPath);
      historyCache = { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, actions: trimmed };
    } catch {
      historyCache = null;
    }
  };

  const view = (rec: ActionRecord, newest: ActionRecord | undefined): ActionView => {
    const { traces: _t, lockBefore: _l, settingsBefore: _s, lockChanged: _c, lockAdded: _a, settingsChanged: _sc, ...rest } = rec;
    return {
      ...rest,
      failed: rec.results.filter((r) => !r.ok && !r.skipped).length,
      canUndo: newest?.id === rec.id && rec.kind !== 'undo' && !rec.undoneBy && rec.results.some((r) => r.ok && !r.skipped),
    };
  };

  const agentsInUse = (scan: ScanResult): AgentDef[] => AGENTS.filter((a) => scan.locations.some((l) => l.agent === a.agent && l.exists));

  /** A skill Skiller manages but no agent loads any more: its source is still on disk. */
  const lockOnly = (scan: ScanResult, lock: Lock): LockEntry[] =>
    Object.values(lock).filter((e) => !scan.skills.some((s) => s.name === e.name && isYours(s)) && existsSync(join(e.source, 'SKILL.md')));

  const sourceLabel = (skill: Skill | undefined, entry: LockEntry | undefined): string | null => {
    const p = entry?.provenance;
    if (p?.kind === 'github') return p.url.replace(/^https:\/\/github\.com\//, '').replace(/^file:\/\//, '');
    // A local skill Skiller didn't make has no source: its own folder is where it lives, not where it came from.
    if (p?.kind === 'local') return entry?.owned ? `local · ${tilde(dirname(entry.source))}` : null;
    return skill?.source?.url?.replace(/^https:\/\/(github\.com\/)?/, '') ?? null;
  };

  const provenanceOf = (skill: Skill, entry: LockEntry | undefined): Provenance => {
    if (entry) return entry.provenance;
    const s = skill.source;
    if (s?.kind === 'plugin') return { kind: 'plugin', name: skill.copies[0]?.lineage ?? skill.name };
    if (s?.url) return { kind: 'github', url: s.url, ...(s.commit ? { commit: s.commit } : {}), ...(s.skillPath ? { path: s.skillPath } : {}) };
    return { kind: 'local' };
  };

  /** The copy your agents load: the source Skiller recorded, else your first copy. */
  const canonical = (skill: Skill | undefined, entry: LockEntry | undefined): string | null => {
    if (entry && existsSync(entry.source)) return realOrNull(entry.source) ?? entry.source;
    // With no lock: the copy agents link to is the source; a folder copied into one agent is not.
    const mine = skill?.copies.filter(isYourCopy) ?? [];
    return (mine.find((c) => c.installs.some((i) => i.via === 'symlink')) ?? mine[0])?.realPath ?? null;
  };

  const yours = (name: string): { skill: Skill | undefined; entry: LockEntry | undefined; lock: Lock; scan: ScanResult } => {
    if (typeof name !== 'string') throw new Error('name must be a skill name');
    const scan = ctx.scan();
    const lock = readLock(home);
    const skill = scan.skills.find((s) => s.name === name && isYours(s));
    const entry = lock[name];
    if (!skill && !(entry && existsSync(entry.source))) throw new Error(`You have no skill named ${name}.`);
    return { skill, entry, lock, scan };
  };

  const readOnlyReason = (skill: Skill | undefined, source: string | null): string | null => {
    if (!source) return 'No copy of it is on disk.';
    const copy = skill?.copies.find((c) => c.realPath === source);
    if (copy?.builtIn) return builtInReason(copy);
    try { accessSync(join(source, 'SKILL.md'), constants.W_OK); } catch { return `${tilde(source)} is not writable.`; }
    return null;
  };

  /** One row per destination: what each folder holds for this skill, honestly. */
  const installRows = (scan: ScanResult, skill: Skill | undefined, entry: LockEntry | undefined, source: string | null): InstallRow[] => {
    const inUse = new Set<string>(agentsInUse(scan).map((a) => a.agent));
    const hashOf = new Map((skill?.copies ?? []).map((c) => [c.realPath, c.hash]));
    const sourceHash = source ? hashOf.get(source) ?? (existsSync(source) ? hashFolder(source).hash : null) : null;
    const yourInstalls = (skill?.copies ?? []).filter(isYourCopy).flatMap((c) => c.installs.filter((i) => i.kind === 'user').map((i) => ({ i, c })));
    const managedPaths = new Set(entry?.installs.map((i) => i.path) ?? []);
    const rows: InstallRow[] = [];
    for (const dest of DESTINATIONS) {
      if (dest !== 'shared' && !inUse.has(dest)) continue;
      const own = yourInstalls.filter(({ i }) => i.agent === dest);
      const found = own.find(({ i }) => i.kind === 'user') ?? own[0];
      const path = found?.i.path ?? join(home, DEST_FOLDER[dest], skill?.name ?? entry?.name ?? '');
      const label = DEST_LABEL[dest];
      if (found) {
        const { i, c } = found;
        const state = c.realPath === source ? (i.via === 'symlink' ? 'linked' : 'source')
          : c.hash === sourceHash ? (i.via === 'symlink' ? 'linked' : 'copied') : 'drifted';
        const note = i.kind === 'synced' ? 'synced from claude.ai' : null;
        rows.push({ dest, label, path, state, managed: managedPaths.has(i.path), note });
        continue;
      }
      if (dest !== 'shared') {
        const via = READS_FROM[dest].find((d) => d !== dest && yourInstalls.some(({ i }) => i.agent === d && i.kind === 'user'));
        if (via) { rows.push({ dest, label, path, state: 'via', managed: false, note: `loads it from ${DEST_FOLDER[via].replace(/^/, '~/')}` }); continue; }
      }
      const broken = lstatOrNull(path)?.isSymbolicLink() ? 'a broken link is there' : null;
      rows.push({ dest, label, path, state: 'missing', managed: managedPaths.has(path), note: broken });
    }
    return rows;
  };

  const clashOf = (skill: Skill | undefined, settings: Settings): SkillDetail['clash'] => {
    if (!skill?.clash) return null;
    const copies: ClashCopy[] = skill.copies.map((c) => {
      const kinds = [...new Set(c.installs.map((i) => i.kind))];
      const why = !isYourCopy(c) ? `ships with ${c.lineage}: not yours to rename`
        : kinds.includes('synced') ? 'claude.ai syncs it: rename it there'
        : readOnlyReason(skill, c.realPath);
      return { path: c.realPath, lineage: c.lineage, kinds, renamable: why === null, why };
    });
    return { kept: settings.keptClashes.includes(skill.name), copies };
  };

  const historyFor = (name?: string): ActionView[] => {
    const all = readHistory();
    return all.filter((r) => name === undefined || r.skills.includes(name)).map((r) => view(r, all[0]));
  };

  // --- Planning

  const plan = (kind: PlanKind, title: string, skills: string[], ops: PlannedOp[], extra: Partial<Pick<Plan, 'notes' | 'changedFiles' | 'workflows' | 'select' | 'repos' | 'kept'>> = {}): Plan => {
    const p: Plan = { id: randomUUID(), kind, title, skills, ops, notes: extra.notes ?? [], changedFiles: extra.changedFiles ?? [], workflows: extra.workflows ?? [], select: extra.select ?? null, repos: extra.repos ?? [], ...(extra.kept ? { kept: extra.kept } : {}) };
    plans.set(p.id, p);
    return p;
  };

  const nameTaken = (scan: ScanResult, lock: Lock, name: string): boolean => scan.skills.some((s) => s.name === name) || name in lock;

  /** Links `name` (at `source`) into each picked destination. An agent that already reads another picked folder needs no link of its own. */
  const linkOps = (name: string, source: string, dests: Destination[], provenance: Provenance): PlannedOp[] => {
    const ops: PlannedOp[] = [];
    for (const dest of DESTINATIONS) {
      if (!dests.includes(dest)) continue;
      const target = DEST_LABEL[dest];
      const via = dest === 'shared' ? undefined : READS_FROM[dest].find((d) => d !== dest && dests.includes(d));
      if (via) { ops.push({ kind: 'skip', path: null, reason: `${target} loads it from ~/${DEST_FOLDER[via]}: no link of its own needed.`, skill: name, target }); continue; }
      const path = join(home, DEST_FOLDER[dest], name);
      if (lstatOrNull(path)) { ops.push({ kind: 'skip', path, reason: `Something is already at ${tilde(path)}; Skiller won't overwrite it.`, skill: name, target }); continue; }
      ops.push({ kind: 'link', path, to: source, skill: name, target, effect: { type: 'install', dest, path, how: 'link', source, provenance } });
    }
    return ops;
  };

  const checkDests = (dests: unknown): Destination[] => {
    if (!Array.isArray(dests)) throw new Error('dests must be a list');
    const out = DESTINATIONS.filter((d) => dests.includes(d));
    if (out.length === 0) throw new Error('Pick at least one agent to install for.');
    return out;
  };

  const planAdd = async ({ fetchId, picks, dests }: { fetchId: string; picks: { name: string; as?: string }[]; dests: Destination[] }): Promise<Plan> => {
    const f = fetches.get(fetchId);
    if (!f) throw new Error('That fetch is gone. Fetch the repository again.');
    if (!Array.isArray(picks) || picks.length === 0) throw new Error('Pick at least one skill to install.');
    const to = checkDests(dests);
    const scan = ctx.scan();
    const lock = readLock(home);
    const ops: PlannedOp[] = [];
    const names: string[] = [];
    for (const pick of picks) {
      const found = f.skills.find((s) => s.name === pick.name);
      if (!found) throw new Error(`${pick.name} is not in ${f.address.display}.`);
      if (found.problem) throw new Error(`${found.name} can't be installed: ${found.problem}.`);
      const name = pick.as?.trim() || found.name;
      if (!SKILL_NAME.test(name)) throw new Error(`"${name}" is not a skill name: lowercase letters, digits and dashes.`);
      if (nameTaken(scan, lock, name) || names.includes(name)) {
        throw new Error(name === found.name ? `You already have a skill named ${name}. Untick it, or install it under another name.` : `${name} is taken too. Pick another name.`);
      }
      const source = join(sourcesDir(home), name);
      if (lstatOrNull(source)) throw new Error(`${tilde(source)} already exists. Pick another name.`);
      const provenance: Provenance = { kind: 'github', url: f.address.url, commit: f.commit, path: found.path };
      ops.push({ kind: 'copy-dir', from: found.dir, path: source, skill: name, target: 'Source', blocking: true, effect: { type: 'source', source, owned: true, provenance } });
      if (name !== found.name) ops.push({ kind: 'write-file', path: join(source, 'SKILL.md'), content: renameSkillMd(found.skillMd, name), skill: name, target: 'Source', blocking: true });
      ops.push(...linkOps(name, source, to, provenance));
      names.push(name);
    }
    const notes = [`From ${f.address.display} at ${f.commit.slice(0, 7)}. Nothing in the repository was run.`];
    const links = f.skills.filter((s) => picks.some((p) => p.name === s.name) && s.links > 0);
    for (const s of links) notes.push(`${s.name} has ${s.links} symbolic link${s.links === 1 ? '' : 's'}; links are never copied.`);
    return plan('add', `Install ${names.length === 1 ? names[0] : `${names.length} skills`} from ${f.address.display}`, names, ops, { notes, select: names[0] ?? null });
  };

  const planCreate = async ({ name, description, folder, dests, body }: { name: string; description: string; folder?: string; dests: Destination[]; body?: string }): Promise<Plan> => {
    const n = typeof name === 'string' ? name.trim() : '';
    if (!SKILL_NAME.test(n)) throw new Error('A skill name is lowercase letters, digits and dashes, up to 64 characters.');
    const line = typeof description === 'string' ? description.trim() : '';
    if (!line) throw new Error('Say when to use it, in one line.');
    if (line.includes('\n')) throw new Error('Keep the description to one line.');
    const where = folder?.trim() || readSettings(home).newSkillFolder;
    if (!where) throw new Error('Choose where new skills live.');
    const to = checkDests(dests);
    const scan = ctx.scan();
    if (nameTaken(scan, readLock(home), n)) throw new Error(`You already have a skill named ${n}.`);
    const source = join(expand(where), n);
    if (lstatOrNull(source)) throw new Error(`${tilde(source)} already exists.`);
    const provenance: Provenance = { kind: 'local', path: source };
    const says = (typeof body === 'string' && body.trim()) || 'When to use it, and what to do, step by step.';
    const content = `---\nname: ${n}\ndescription: ${JSON.stringify(line)}\n---\n\n# ${n}\n\n${says}\n`;
    const ops: PlannedOp[] = [
      { kind: 'write-file', path: join(source, 'SKILL.md'), content, skill: n, target: 'Source', blocking: true, effect: { type: 'source', source, owned: true, provenance } },
      ...linkOps(n, source, to, provenance),
    ];
    return plan('create', `Create ${n}`, [n], ops, { select: n, changedFiles: [{ path: 'SKILL.md', change: 'added' }] });
  };

  /**
   * Writing files of a skill in the copy your agents load: SKILL.md and others in its folder, by relative path.
   * Saving SKILL.md by hand and approving the agent's proposed edit both come through here.
   */
  const planEdit = async ({ name, files, title }: { name: string; files: { path: string; content: string }[]; title?: string }): Promise<Plan> => {
    const { skill, entry } = yours(name);
    if (entry?.provenance.kind === 'github') throw new Error(`${name} came from ${sourceLabel(skill, entry)}. Save a draft, then Apply locally.`);
    const source = canonical(skill, entry);
    const ro = readOnlyReason(skill, source);
    if (ro || !source) throw new Error(ro ?? 'No copy on disk.');
    const ops: PlannedOp[] = [];
    const changedFiles: FileChange[] = [];
    for (const f of files) {
      if (typeof f.content !== 'string') throw new Error('content must be text');
      const rel = typeof f.path === 'string' ? f.path.replace(/\\/g, '/') : '';
      if (!rel || rel.startsWith('/') || rel.split('/').some((p) => p === '' || p === '.' || p === '..' || SKIP_DIRS.has(p))) throw new Error(`${String(f.path)} is not a file in ${name}'s folder.`);
      if (rel === 'SKILL.md') {
        const problem = skillMdProblem(f.content, name);
        if (problem) throw new Error(problem);
      }
      const path = join(source, rel);
      const before = lstatOrNull(path);
      if (before && !before.isFile()) throw new Error(`${rel} is not a file.`);
      if (before && readFileSync(path, 'utf8') === f.content) continue;
      ops.push({ kind: 'write-file', path, content: f.content, skill: name, target: 'Source' });
      changedFiles.push({ path: rel, change: before ? 'modified' : 'added' });
    }
    if (ops.length === 0) throw new Error('Nothing changed.');
    const loads = skill ? skill.copies.filter((c) => c.realPath === source).flatMap((c) => c.installs).length : 0;
    const where = changedFiles.length === 1 ? tilde(join(source, changedFiles[0]?.path ?? '')) : `${changedFiles.length} files in ${tilde(source)}`;
    return plan('save', title ?? `Save ${name}`, [name], ops, {
      changedFiles,
      workflows: ctx.workflowsUsing(name),
      notes: [`Writes ${where}.${loads > 1 ? ` All ${loads} installs load it.` : ''}`],
      select: name,
    });
  };

  const planSave = async ({ name, content }: { name: string; content: string }): Promise<Plan> => planEdit({ name, files: [{ path: 'SKILL.md', content }] });

  const saveDraft = async ({ name, content }: { name: string; content: string }): Promise<void> => {
    yours(name);
    if (typeof content !== 'string') throw new Error('content must be text');
    const problem = skillMdProblem(content, name);
    if (problem) throw new Error(problem);
    writeTextAtomic(draftPath(name), content);
  };

  const planApplyDraft = async (name: string): Promise<Plan> => {
    const { skill, entry } = yours(name);
    if (!existsSync(draftPath(name))) throw new Error(`${name} has no draft.`);
    const source = canonical(skill, entry);
    const ro = readOnlyReason(skill, source);
    if (ro || !source) throw new Error(ro ?? 'No copy on disk.');
    const content = readFileSync(draftPath(name), 'utf8');
    const p = entry?.provenance;
    return plan('apply-draft', `Apply the draft of ${name} locally`, [name], [
      { kind: 'write-file', path: join(source, 'SKILL.md'), content, skill: name, target: 'Source', effect: { type: 'draft-applied' } },
    ], {
      changedFiles: [{ path: 'SKILL.md', change: 'modified' }],
      workflows: ctx.workflowsUsing(name),
      notes: [`Lands in ${tilde(join(source, 'SKILL.md'))}.${p?.kind === 'github' ? ` ${name} came from ${sourceLabel(skill, entry)}${p.commit ? ` at ${p.commit.slice(0, 7)}` : ''}; the repository is not changed.` : ''}`],
      select: name,
    });
  };

  const planSync = async ({ skills, dests }: { skills?: string[]; dests?: Destination[] }): Promise<Plan> => {
    const scan = ctx.scan();
    const lock = readLock(home);
    const agents = agentsInUse(scan).filter((a) => !dests || dests.includes(a.agent));
    const wanted = (n: string): boolean => !skills || skills.includes(n);
    const ops: PlannedOp[] = [];
    for (const skill of scan.skills.filter((s) => isYours(s) && wanted(s.name))) {
      const entry = lock[skill.name];
      const source = canonical(skill, entry);
      if (!source) continue;
      for (const a of agents) {
        if (skill.copies.some((c) => isYourCopy(c) && c.installs.some(a.loads))) continue;
        const theirs = skill.copies.find((c) => !isYourCopy(c) && c.installs.some(a.loads));
        if (theirs) {
          ops.push({ kind: 'skip', path: null, reason: `${a.label} has its own ${skill.name} (from ${theirs.lineage}): same name. Resolve it first.`, skill: skill.name, target: a.label });
          continue;
        }
        ops.push(...linkOps(skill.name, source, [a.agent], provenanceOf(skill, entry)));
      }
    }
    for (const entry of lockOnly(scan, lock).filter((e) => wanted(e.name))) {
      ops.push(...linkOps(entry.name, entry.source, agents.map((a) => a.agent), entry.provenance));
    }
    const linking = ops.filter((o) => o.kind === 'link');
    const named = new Set(linking.map((o) => o.skill)).size;
    const into = [...new Set(linking.map((o) => o.target))].join(', ');
    return plan('sync', linking.length === 0 ? 'Nothing to sync' : `Link ${named} skill${named === 1 ? '' : 's'} into ${into}`, [...new Set(ops.map((o) => o.skill))], ops, {
      notes: linking.length === 0 && ops.length === 0 ? ['Every agent already loads every skill.'] : [],
      select: skills?.length === 1 ? skills[0] ?? null : null,
    });
  };

  const planResolveDrift = async ({ name, winner }: { name: string; winner: string }): Promise<Plan> => {
    const { skill, entry } = yours(name);
    const win = skill?.copies.find((c) => c.realPath === winner && isYourCopy(c));
    if (!skill || !win) throw new Error('Pick one of your copies to keep.');
    const provenance = provenanceOf(skill, entry);
    const losers = skill.copies.filter((c) => isYourCopy(c) && c.lineage === win.lineage && c.hash !== win.hash);
    if (losers.length === 0) throw new Error(`${name} has no other version to replace.`);
    const ops: PlannedOp[] = [];
    const notes: string[] = [];
    for (const c of losers) {
      for (const i of c.installs) {
        const target = DEST_LABEL[i.agent];
        if (i.kind === 'synced') { ops.push({ kind: 'skip', path: i.path, reason: 'claude.ai syncs this copy. Change it there.', skill: name, target }); continue; }
        if (i.kind !== 'user') continue;
        if (i.via === 'symlink') ops.push({ kind: 'unlink', path: i.path, to: readlinkSync(i.path), skill: name, target, effect: { type: 'uninstall', path: i.path } });
        else ops.push({ kind: 'trash', path: i.path, skill: name, target, blocking: true, effect: { type: 'uninstall', path: i.path } });
        ops.push({ kind: 'link', path: i.path, to: win.realPath, skill: name, target, effect: { type: 'install', dest: i.agent, path: i.path, how: 'link', source: win.realPath, provenance } });
      }
      if (!c.installs.some((i) => i.via === 'folder' && realOrNull(i.path) === c.realPath)) notes.push(`${tilde(c.realPath)} stays; nothing links to it now.`);
    }
    notes.unshift(`Keeps ${tilde(win.realPath)}. The other${losers.length === 1 ? ' goes' : 's go'} to the Trash; their places link to it.`);
    return plan('resolve-drift', `Resolve drift in ${name}`, [name], ops, { notes, select: name });
  };

  const planResolveClash = async (input: { name: string; action: 'keep' } | { name: string; action: 'rename'; copy: string; newName: string }): Promise<Plan> => {
    const { skill, lock, scan } = yours(input.name);
    const name = input.name;
    if (!skill?.clash) throw new Error(`${name} has no other skill of the same name.`);
    if (input.action === 'keep') {
      return plan('resolve-clash', `Keep both ${name} skills`, [name], [
        { kind: 'record', text: `Keep both. An agent may pick either ${name}.`, skill: name, target: 'Skiller', effect: { type: 'keep-clash' } },
      ], { select: name });
    }
    const newName = input.newName.trim();
    if (!SKILL_NAME.test(newName)) throw new Error(`"${newName}" is not a skill name: lowercase letters, digits and dashes.`);
    if (nameTaken(scan, lock, newName)) throw new Error(`${newName} is taken too. Pick another name.`);
    const copy = skill.copies.find((c) => c.realPath === input.copy);
    const info = clashOf(skill, readSettings(home))?.copies.find((c) => c.path === input.copy);
    if (!copy || !info) throw new Error('Pick one of the copies.');
    if (!info.renamable) throw new Error(`Can't rename that copy: ${info.why ?? 'it is not yours'}.`);
    const real = copy.realPath;
    // A folder install is the copy itself (an install path may spell home through a link: compare real paths).
    const folderInstall = copy.installs.find((i) => i.via === 'folder' && realOrNull(i.path) === real);
    const inFolder = folderInstall !== undefined;
    const newReal = inFolder ? join(dirname(real), newName) : inSources(real) ? join(sourcesDir(home), newName) : real;
    const ops: PlannedOp[] = [];
    const from = folderInstall?.path ?? real;
    const to = inFolder ? join(dirname(from), newName) : newReal;
    if (to !== from) ops.push({ kind: 'move', from, path: to, skill: name, target: folderInstall ? DEST_LABEL[folderInstall.agent] : 'Source', blocking: true });
    const text = readFileSync(join(real, 'SKILL.md'), 'utf8');
    ops.push({ kind: 'write-file', path: join(to, 'SKILL.md'), content: renameSkillMd(text, newName), skill: name, target: 'Source', blocking: true, effect: { type: 'rename', to: newName, source: to } });
    const provenance = provenanceOf(skill, lock[name]);
    for (const i of copy.installs.filter((x) => x.via === 'symlink' && x.kind === 'user')) {
      const target = DEST_LABEL[i.agent];
      const linkPath = join(dirname(i.path), newName);
      ops.push({ kind: 'unlink', path: i.path, to: readlinkSync(i.path), skill: newName, target, effect: { type: 'uninstall', path: i.path } });
      ops.push({ kind: 'link', path: linkPath, to, skill: newName, target, effect: { type: 'install', dest: i.agent, path: linkPath, how: 'link', source: to, provenance } });
    }
    const others = skill.copies.filter((c) => c !== copy).map((c) => c.lineage);
    return plan('resolve-clash', `Rename your ${name} to ${newName}`, [name, newName], ops, {
      notes: [`Your copy becomes ${newName}; calls to ${name} now reach ${[...new Set(others)].join(' and ')}'s.`],
      workflows: ctx.workflowsUsing(name),
      select: newName,
    });
  };

  /**
   * Delete or remove any skill of yours, whoever put it there: every link and folder each agent loads it from (only
   * the agents in `dests`, when given), and with `source` every copy of it on disk. Everything goes to the Trash or is
   * unlinked, with a backup for Undo. A copy inside a git repository is named in `repos`, so the app can warn first.
   */
  const planDelete = async ({ name, installs, source, dests }: { name: string; installs: boolean; source: boolean; dests?: Destination[] }): Promise<Plan> => {
    const { skill, entry, scan } = yours(name);
    if (!installs && !source) throw new Error('Choose what to remove.');
    if (source && !installs) throw new Error('Remove the installs too: links to a source in the Trash would break.');
    if (dests !== undefined && (!Array.isArray(dests) || source)) throw new Error('Pick agents only to remove installs; Delete takes the skill from every agent.');
    const only = dests === undefined ? null : DESTINATIONS.filter((d) => dests.includes(d));
    const wanted = (agent: Destination): boolean => only === null || only.includes(agent);
    const ops: PlannedOp[] = [];
    const managed = new Set(entry?.installs.map((i) => i.path) ?? []);
    const uninstall = (path: string): PlannedOp['effect'] => (managed.has(path) ? { type: 'uninstall', path } : undefined);
    const copies = (skill?.copies ?? []).filter(isYourCopy);
    const sources = new Map<string, { label: string; repo: Copy['repo'] }>();
    for (const c of copies) sources.set(c.realPath, { label: 'Source', repo: c.repo });
    const lockSource = entry && existsSync(entry.source) ? realOrNull(entry.source) ?? entry.source : null;
    if (lockSource && !sources.has(lockSource)) sources.set(lockSource, { label: 'Source', repo: undefined });
    const canon = canonical(skill, entry) ?? copies[0]?.realPath ?? null;
    const canonHash = copies.find((c) => c.realPath === canon)?.hash;
    const repos: Plan['repos'] = [];
    const seen = new Set<string>();
    for (const c of copies) {
      for (const i of c.installs) {
        if (!wanted(i.agent) || seen.has(i.path)) continue;
        seen.add(i.path);
        const target = DEST_LABEL[i.agent];
        if (i.kind === 'synced') { ops.push({ kind: 'skip', path: i.path, reason: 'claude.ai syncs this copy: remove it on claude.ai.', skill: name, target }); continue; }
        if (i.kind !== 'user') continue;
        const stat = lstatOrNull(i.path);
        if (!stat) { ops.push({ kind: 'skip', path: i.path, reason: 'Already gone.', skill: name, target }); continue; }
        if (stat.isSymbolicLink()) { ops.push({ kind: 'unlink', path: i.path, to: readlinkSync(i.path), skill: name, target, effect: uninstall(i.path) }); continue; }
        // A folder in an agent's own skills folder: the skill itself goes with the source, or stays; another copy goes.
        const real = realOrNull(i.path) ?? i.path;
        const self = sources.get(real);
        if (source && self) { self.label = target; continue; }
        if (real === canon) ops.push({ kind: 'skip', path: i.path, reason: `The skill itself lives in ${tilde(i.path)}. Delete it to remove it here.`, skill: name, target });
        else if (!source && c.hash !== canonHash) ops.push({ kind: 'skip', path: i.path, reason: 'This copy has edits of its own. Resolve the drift first, or delete it.', skill: name, target });
        else {
          ops.push({ kind: 'trash', path: i.path, skill: name, target, effect: uninstall(i.path) });
          if (!source && c.repo) repos.push({ path: i.path, repo: c.repo.root, dirty: c.repo.dirty });
        }
      }
    }
    // Installs Skiller recorded that the scan didn't see as yours (a broken link, a copy it made).
    for (const i of entry?.installs ?? []) {
      if (!wanted(i.dest) || seen.has(i.path)) continue;
      seen.add(i.path);
      const target = DEST_LABEL[i.dest];
      const stat = lstatOrNull(i.path);
      if (!stat) { ops.push({ kind: 'skip', path: i.path, reason: 'already gone', skill: name, target, effect: { type: 'uninstall', path: i.path } }); continue; }
      if (stat.isSymbolicLink()) {
        // Only a link that still points at this skill: one repointed since (to another skill) is left alone.
        const to = readlinkSync(i.path);
        const real = realOrNull(i.path);
        const hop = resolve(dirname(i.path), to);
        // A broken link (its target gone) still counts as this skill's when it points where the skill was.
        // Its parent folder resolved, so /var and /private/var spell the same place.
        const spelled = (p: string): string => { const d = realOrNull(dirname(p)); return d ? join(d, basename(p)) : p; };
        const mine = real !== null ? sources.has(real) || real === realOrNull(entry?.source ?? '') : spelled(hop) === spelled(entry?.source ?? '') || sources.has(spelled(hop));
        if (mine) ops.push({ kind: 'unlink', path: i.path, to, skill: name, target, effect: { type: 'uninstall', path: i.path } });
        else ops.push({ kind: 'skip', path: i.path, reason: `Now links to ${tilde(hop)}. Left alone.`, skill: name, target });
      } else if (i.how === 'copy') ops.push({ kind: 'trash', path: i.path, skill: name, target, effect: { type: 'uninstall', path: i.path } });
      else ops.push({ kind: 'skip', path: i.path, reason: 'Now a folder, not Skiller\'s link. Left alone.', skill: name, target });
    }
    // Removing from some agents: an agent whose link goes through a path that goes would be left with a broken link,
    // so it goes too, and the plan says why.
    const through: string[] = [];
    const picked = new Set(only ?? []);
    if (only !== null) {
      const gone = new Set(ops.filter((o) => o.kind === 'unlink' || o.kind === 'trash').map((o) => o.path));
      for (let grew = true; grew;) {
        grew = false;
        for (const c of copies) {
          for (const i of c.installs) {
            if (seen.has(i.path) || i.kind !== 'user' || !lstatOrNull(i.path)?.isSymbolicLink()) continue;
            const to = readlinkSync(i.path);
            const hop = resolve(dirname(i.path), to);
            if (!gone.has(hop)) continue;
            seen.add(i.path); gone.add(i.path); picked.add(i.agent); grew = true;
            ops.push({ kind: 'unlink', path: i.path, to, skill: name, target: DEST_LABEL[i.agent], effect: uninstall(i.path) });
            through.push(`${DEST_LABEL[i.agent]} loads it through ${tilde(hop)}, so it goes too.`);
          }
        }
      }
    }
    if (source) {
      for (const [path, s] of sources) {
        ops.push({ kind: 'trash', path, skill: name, target: s.label, effect: { type: 'drop' } });
        if (s.repo) repos.push({ path, repo: s.repo.root, dirty: s.repo.dirty });
      }
    }
    const labels = only ? [...new Set(DESTINATIONS.filter((d) => picked.has(d)).map((d) => DEST_LABEL[d]))].join(', ') : null;
    const kept = !source && canon !== null && sources.has(canon) ? canon : undefined;
    // What else changes, said before it happens: an agent that reads a folder losing the skill stops too; with no agent
    // left loading it (and no source Skiller keeps), the skill leaves the list until it is installed again.
    const going = new Set(ops.filter((o) => o.kind === 'unlink' || o.kind === 'trash').map((o) => o.path));
    const left = copies.flatMap((c) => c.installs.filter((i) => i.kind === 'user' && !going.has(i.path) && lstatOrNull(i.path) !== null));
    const riders: string[] = [];
    if (only !== null) {
      const lost = copies.flatMap((c) => c.installs.filter((i) => i.kind === 'user' && going.has(i.path)));
      const readers = agentsInUse(scan).filter((a) => !picked.has(a.agent) && !left.some((i) => READS_FROM[a.agent].includes(i.agent))
        && lost.some((i) => i.agent !== a.agent && READS_FROM[a.agent].includes(i.agent)));
      if (readers.length > 0) riders.push(`${readers.map((a) => a.label).join(' and ')} ${readers.length === 1 ? 'reads' : 'read'} it from there, so ${readers.length === 1 ? 'it stops' : 'they stop'} too.`);
    }
    const loads = (agent: keyof typeof READS_FROM, from: { agent: Destination }[]): boolean => from.some((i) => READS_FROM[agent].includes(i.agent));
    const before = copies.flatMap((c) => c.installs.filter((i) => i.kind === 'user' && lstatOrNull(i.path) !== null));
    const stops = agentsInUse(scan).some((a) => loads(a.agent, before) && !loads(a.agent, left));
    if (!source && left.length === 0 && !entry) riders.push('No agent will load it, so it leaves Skiller\'s list. Undo brings it back.');
    return plan('delete', source ? `Delete ${name}` : labels ? `Remove ${name} from ${labels}` : `Remove ${name} from every agent`, [name], ops, {
      // Callers lose it wherever an agent stops loading it (agents read different folders); with every agent still
      // loading it, none do.
      workflows: source || stops ? ctx.workflowsUsing(name) : [],
      notes: [...(kept ? [`Its folder stays in ${tilde(kept)}.`] : []), ...through, ...riders],
      ...(kept ? { kept: tilde(kept) } : {}),
      repos,
      ...(source ? {} : { select: name }),
    });
  };

  // --- Team skills on this Mac (slice 7): nothing installs itself; each of these is a plan you preview and apply.

  /** Get a copy: the team revision (already fetched into `from`) becomes one copy in sources, linked into every agent you use. */
  const planTeamCopy = ({ name, from, provenance, team }: { name: string; from: string; provenance: Provenance; team: string }): Plan => {
    const scan = ctx.scan();
    const lock = readLock(home);
    if (nameTaken(scan, lock, name)) throw new Error(`You already have a skill named ${name}. Rename or delete yours first.`);
    const source = join(sourcesDir(home), name);
    if (lstatOrNull(source)) throw new Error(`${tilde(source)} already exists.`);
    const dests: Destination[] = ['shared', ...agentsInUse(scan).map((a) => a.agent)];
    const ops: PlannedOp[] = [
      { kind: 'copy-dir', from, path: source, skill: name, target: 'Source', blocking: true, effect: { type: 'source', source, owned: true, provenance } },
      ...linkOps(name, source, dests, provenance),
    ];
    const v = provenance.kind === 'team' ? provenance.version : undefined;
    return plan('team-install', `Get a copy of ${name}${v ? ` v${v}` : ''} from ${team}`, [name], ops, {
      notes: [`A copy for ${HERE} only. ${team}'s updates show; you choose to apply them.`],
      select: name,
    });
  };

  /** Apply a team version over the copy here: the old copy goes to the Trash, the new one takes its place. */
  const planTeamApply = ({ name, from, provenance, team, edits }: { name: string; from: string; provenance: Provenance; team: string; edits: boolean }): Plan => {
    const entry = readLock(home)[name];
    if (!entry || entry.provenance.kind !== 'team') throw new Error(`${name} on ${HERE} didn't come from ${team}.`);
    const v = provenance.kind === 'team' ? provenance.version : undefined;
    const ops: PlannedOp[] = [
      { kind: 'trash', path: entry.source, skill: name, target: 'Source', blocking: true },
      { kind: 'copy-dir', from, path: entry.source, skill: name, target: 'Source', blocking: true, effect: { type: 'source', source: entry.source, owned: true, provenance } },
    ];
    return plan('team-update', `Apply ${team} v${v ?? '?'} of ${name}`, [name], ops, {
      notes: [`The copy here${edits ? ', with your local edits,' : ''} goes to the Trash; every agent keeps loading ${name} from ${tilde(entry.source)}.`],
      workflows: ctx.workflowsUsing(name),
      select: name,
    });
  };

  /** Keep as a private fork: the copy here stays as it is and stops following the team. */
  const planFork = ({ name, team }: { name: string; team: string }): Plan => {
    const entry = readLock(home)[name];
    if (!entry || entry.provenance.kind !== 'team') throw new Error(`${name} on ${HERE} didn't come from ${team}.`);
    const provenance: Provenance = { kind: 'local', path: entry.source, forkOf: team };
    return plan('fork', `Keep ${name} as a private fork`, [name], [
      { kind: 'record', text: `${name} stops following ${team}. Your copy stays.`, skill: name, target: 'Skiller', effect: { type: 'source', source: entry.source, owned: entry.owned, provenance } },
    ], { select: name });
  };

  // --- Running

  const applyEffect = (op: PlannedOp, lock: Lock, settings: Settings): void => {
    const e = op.effect;
    if (!e) return;
    const now = new Date().toISOString();
    switch (e.type) {
      case 'source':
        lock[op.skill] = { name: op.skill, source: e.source, owned: e.owned, provenance: e.provenance, installs: lock[op.skill]?.installs ?? [], addedAt: now };
        return;
      case 'install': {
        const entry = lock[op.skill] ?? { name: op.skill, source: e.source, owned: false, provenance: e.provenance, installs: [], addedAt: now };
        if (!entry.installs.some((i) => i.path === e.path)) entry.installs.push({ dest: e.dest, path: e.path, how: e.how });
        lock[op.skill] = entry;
        return;
      }
      case 'uninstall': {
        const entry = lock[op.skill];
        if (!entry) return;
        entry.installs = entry.installs.filter((i) => i.path !== e.path);
        if (!entry.owned && entry.installs.length === 0) delete lock[op.skill];
        return;
      }
      case 'drop':
        delete lock[op.skill];
        return;
      case 'rename': {
        const entry = lock[op.skill];
        if (!entry) return;
        delete lock[op.skill];
        lock[e.to] = { ...entry, name: e.to, source: e.source };
        return;
      }
      case 'keep-clash':
        if (!settings.keptClashes.includes(op.skill)) settings.keptClashes.push(op.skill);
        return;
      case 'draft-applied':
        if (existsSync(draftPath(op.skill))) unlinkSync(draftPath(op.skill));
        return;
      case 'draft-back':
        if (!existsSync(draftPath(op.skill))) writeTextAtomic(draftPath(op.skill), e.content);
        return;
    }
  };

  /**
   * Runs the operations at `indices` of `rec`, in order, recording each result. Their effects on the lock and settings
   * are applied at the end, in one synchronous step on the files as they are then: another action that finished while
   * this one awaited keeps its changes, and only this one's changes are noted for its undo.
   */
  const execute = async (rec: ActionRecord, indices: number[]): Promise<void> => {
    const done: PlannedOp[] = [];
    const blocked = new Set<string>();
    for (const i of indices) {
      const op = rec.ops[i];
      if (!op) continue;
      if (op.kind === 'skip') { rec.results[i] = { ok: true, skipped: true, error: null }; continue; }
      if (blocked.has(op.skill)) { rec.results[i] = { ok: false, skipped: false, error: 'Not run: an earlier step for this skill failed.' }; continue; }
      try {
        rec.traces[i] = await runOp(op, { home, host, backup: join(skillerDir(home), 'undo', rec.id, String(i)) });
        rec.results[i] = { ok: true, skipped: false, error: null };
        done.push(op);
      } catch (e) {
        rec.results[i] = { ok: false, skipped: false, error: message(e) };
        if (op.blocking) blocked.add(op.skill);
      }
    }
    const lockAt = readLock(home);
    const settingsAt = readSettings(home);
    const lock = structuredClone(lockAt);
    const settings = structuredClone(settingsAt);
    for (const op of done) applyEffect(op, lock, settings);
    if (differs(lock, lockAt)) writeLock(home, lock);
    if (differs(settings, settingsAt)) writeSettings(home, settings);
    if (rec.kind !== 'undo') noteChanges(rec, lockAt, lock, settingsAt, settings);
    ctx.changed();
  };

  const save = (rec: ActionRecord): ActionView => {
    const all = [...readHistory()];
    const at = all.findIndex((r) => r.id === rec.id);
    if (at >= 0) all[at] = rec; else all.unshift(rec);
    writeHistory(all);
    return view(rec, all[0]);
  };

  const applyPlan = async (planId: string): Promise<ActionView> => {
    const p = plans.get(planId);
    if (!p) throw new Error('That preview is gone. Preview it again.');
    plans.delete(planId);
    const rec: ActionRecord = {
      id: randomUUID(), at: new Date().toISOString(), kind: p.kind, title: p.title, skills: p.skills, ops: p.ops,
      results: p.ops.map((): OpResult => ({ ok: false, skipped: false, error: 'Not run.' })), traces: p.ops.map(() => null),
      undoOf: null, undoneBy: null, select: p.select, lockChanged: {}, lockAdded: [], settingsChanged: {},
    };
    await execute(rec, p.ops.map((_, i) => i));
    return save(rec);
  };

  /** Adds what Skiller's records looked like before, for each entry this run of `rec` changed and none before it did. */
  const noteChanges = (rec: ActionRecord, lockAt: Lock, lockNow: Lock, settingsAt: Settings, settingsNow: Settings): void => {
    if (rec.lockAdded === undefined) return;
    const lockBefore = rec.lockChanged ?? {};
    for (const name of new Set([...Object.keys(lockAt), ...Object.keys(lockNow)])) {
      if (!differs(lockAt[name], lockNow[name]) || name in lockBefore || rec.lockAdded.includes(name)) continue;
      const was = lockAt[name];
      if (was) lockBefore[name] = was; else rec.lockAdded.push(name);
    }
    rec.lockChanged = lockBefore;
    const settingsBefore: Partial<Settings> = rec.settingsChanged ?? {};
    for (const key of Object.keys(SETTINGS_KEYS).filter(isSettingsKey)) {
      if (differs(settingsAt[key], settingsNow[key]) && !(key in settingsBefore)) Object.assign(settingsBefore, { [key]: settingsAt[key] });
    }
    rec.settingsChanged = settingsBefore;
  };

  /** After an undo has fully run, Skiller's records go back to what they were before the undone action. */
  const finishUndo = (rec: ActionRecord, original?: ActionRecord): void => {
    if (rec.kind !== 'undo' || rec.results.some((r) => !r.ok)) return;
    const orig = original ?? readHistory().find((r) => r.id === rec.undoOf);
    if (!orig) return;
    if (orig.lockAdded === undefined) {
      if (orig.lockBefore) writeLock(home, orig.lockBefore);
      if (orig.settingsBefore) writeSettings(home, orig.settingsBefore);
      return;
    }
    // Only the entries the action changed go back: what other actions did since stays.
    const lock = readLock(home);
    for (const name of orig.lockAdded) delete lock[name];
    Object.assign(lock, orig.lockChanged ?? {});
    writeLock(home, lock);
    if (orig.settingsChanged && Object.keys(orig.settingsChanged).length > 0) writeSettings(home, { ...readSettings(home), ...orig.settingsChanged });
  };

  const retryFailed = async (actionId: string): Promise<ActionView> => {
    const all = readHistory();
    const found = all.find((r) => r.id === actionId);
    if (!found) throw new Error('No such action.');
    const rec = structuredClone(found);
    const original = rec.kind === 'undo' ? all.find((r) => r.id === rec.undoOf) : undefined;
    if (rec.kind === 'undo') {
      // An undo put back what was there before its action: after a later action on the same skill, that is out of date.
      const later = all.slice(0, all.indexOf(found)).find((r) => r.skills.some((name) => rec.skills.includes(name)));
      if (later) throw new Error(`${later.title} changed ${rec.skills.find((name) => later.skills.includes(name)) ?? 'this skill'} since. This undo can't be finished.`);
    }
    const failed = rec.results.flatMap((r, i) => (!r.ok && !r.skipped ? [i] : []));
    if (failed.length === 0) throw new Error('Nothing failed.');
    await execute(rec, failed);
    const v = save(rec);
    finishUndo(rec, original);
    return v;
  };

  const undo = async (actionId: string): Promise<ActionView> => {
    const all = readHistory();
    const rec = all.find((r) => r.id === actionId);
    if (!rec) throw new Error('No such action.');
    if (!view(rec, all[0]).canUndo) throw new Error('Only the latest action can be undone, once.');
    const ops: PlannedOp[] = [];
    for (let i = rec.ops.length - 1; i >= 0; i--) {
      const op = rec.ops[i];
      const r = rec.results[i];
      if (!op || !r?.ok || r.skipped) continue;
      const back: Op | null = inverse(op, rec.traces[i] ?? {});
      if (!back) continue;
      const undone: PlannedOp = { ...back, skill: op.skill, target: op.target };
      // Applying the draft deleted it: its text is still in the operation that wrote it.
      if (op.kind === 'write-file' && op.effect?.type === 'draft-applied') undone.effect = { type: 'draft-back', content: op.content };
      ops.push(undone);
    }
    const u: ActionRecord = {
      id: randomUUID(), at: new Date().toISOString(), kind: 'undo', title: `Undo: ${rec.title}`, skills: rec.skills, ops,
      results: ops.map(() => ({ ok: false, skipped: false, error: 'Not run.' })), traces: ops.map(() => null),
      undoOf: rec.id, undoneBy: null, select: rec.kind === 'delete' ? rec.skills[0] ?? null : null,
    };
    await execute(u, ops.map((_, i) => i));
    // Read again: another action may have been saved while this undo ran. The undo goes just above the action it
    // undid, so one saved meanwhile stays the newest (and can still be undone).
    const latest = readHistory().map((r) => (r.id === rec.id ? { ...r, undoneBy: u.id } : r));
    const at = latest.findIndex((r) => r.id === rec.id);
    const next = at < 0 ? [u, ...latest] : [...latest.slice(0, at), u, ...latest.slice(at)];
    writeHistory(next);
    finishUndo(u, rec);
    return view(u, next[0]);
  };

  // --- The API

  return {
    library: async (): Promise<LibrarySkill[]> => {
      const scan = ctx.scan();
      const lock = readLock(home);
      const settings = readSettings(home);
      const row = (name: string, skill: Skill | undefined, entry: LockEntry | undefined): LibrarySkill => ({
        name, sourceLabel: sourceLabel(skill, entry), managed: (entry?.installs.length ?? 0) > 0, owned: entry?.owned ?? false,
        imported: entry?.provenance.kind === 'github', keptClash: settings.keptClashes.includes(name), loading: skill ? loadingOf(skill) : 'automatic',
      });
      return [
        ...scan.skills.filter(isYours).map((s) => row(s.name, s, lock[s.name])),
        ...lockOnly(scan, lock).map((e) => row(e.name, undefined, e)),
      ];
    },

    skillDetail: async (name: string): Promise<SkillDetail> => {
      // Any skill the scan found can be shown; only your own can be changed. A plugin's skill is read-only.
      const theirs = ctx.scan().skills.find((s) => s.id === name && !isYours(s));
      const { skill, entry, scan } = theirs ? { skill: theirs, entry: undefined, scan: ctx.scan() } : yours(name);
      const source = canonical(skill, entry) ?? skill?.copies[0]?.realPath ?? null;
      // An agent's own skill can sit where Skiller may not read it (a synced folder it locks, a file it removed since the
      // scan): its detail still opens, and says why there is no content.
      let unreadable: string | null = null;
      let content = '';
      if (source) {
        try { content = readFileSync(join(source, 'SKILL.md'), 'utf8'); } catch (e) {
          if (!theirs) throw e;
          const code: unknown = e instanceof Error ? Reflect.get(e, 'code') : undefined;
          unreadable = `Skiller can't read its SKILL.md (${code === 'ENOENT' ? 'the file is gone since the scan' : code === 'EACCES' || code === 'EPERM' ? (IS_MAC ? 'macOS denies access to it' : 'its permissions deny access') : typeof code === 'string' ? code : 'unreadable'}).`;
        }
      }
      const fm = parseFrontmatter(content);
      return {
        name: skill?.name ?? name,
        ...(theirs?.builtIn ? { builtIn: theirs.builtIn } : {}),
        description: skill?.description ?? fm.description ?? '',
        provenance: skill ? provenanceOf(skill, entry) : entry?.provenance ?? { kind: 'local' },
        sourceLabel: sourceLabel(skill, entry),
        source,
        managed: (entry?.installs.length ?? 0) > 0,
        owned: entry?.owned ?? false,
        imported: entry?.provenance.kind === 'github',
        readOnly: unreadable ?? readOnlyReason(skill, source),
        files: source ? listFiles(source) : [],
        content,
        draft: existsSync(draftPath(name)) ? readFileSync(draftPath(name), 'utf8') : null,
        installs: theirs ? [] : installRows(scan, skill, entry, source),
        workflows: theirs ? [] : ctx.workflowsUsing(name),
        calls: [],
        missingCalls: [],
        history: theirs ? [] : historyFor(name),
        clash: clashOf(skill, readSettings(home)),
      };
    },

    settings: async (): Promise<Settings> => readSettings(home),
    updateSettings: async (patch: Partial<Pick<Settings, 'newSkillFolder' | 'toolSkills'>>): Promise<Settings> => {
      const settings = readSettings(home);
      if (patch.toolSkills !== undefined) {
        if (!Array.isArray(patch.toolSkills)) throw new Error('toolSkills must be a list');
        settings.toolSkills = TOOL_SKILL_KINDS.filter((k) => patch.toolSkills?.includes(k));
      }
      if (patch.newSkillFolder !== undefined) {
        if (patch.newSkillFolder !== null && (typeof patch.newSkillFolder !== 'string' || !patch.newSkillFolder.trim())) throw new Error('newSkillFolder must be a folder');
        settings.newSkillFolder = patch.newSkillFolder?.trim() ?? null;
      }
      writeSettings(home, settings);
      return settings;
    },

    fetchRepo: async (url: string): Promise<FetchResult> => {
      if (typeof url !== 'string') throw new Error('url must be text');
      const address = parseRepoAddress(url);
      // One fetch at a time is kept: older clones are Skiller's own cache, removed here.
      for (const old of fetches.values()) rmSync(old.dir, { recursive: true, force: true });
      fetches.clear();
      const f = await fetchRepo(home, address);
      fetches.set(f.id, f);
      const scan = ctx.scan();
      const lock = readLock(home);
      return {
        id: f.id, url: address.url, display: address.display, commit: f.commit,
        skills: f.skills.map(({ dir: _dir, ...s }) => {
          const mine = scan.skills.find((x) => x.name === s.name);
          const entry = lock[s.name];
          const path = canonical(mine, entry) ?? mine?.copies[0]?.realPath ?? null;
          const clash = mine || entry ? {
            source: sourceLabel(mine, entry) ?? (mine?.copies[0] ? `${mine.copies[0].lineage}, at ${tilde(mine.copies[0].realPath)}` : 'unknown'),
            path: path ? tilde(path) : '',
            skillMd: path && existsSync(join(path, 'SKILL.md')) ? readFileSync(join(path, 'SKILL.md'), 'utf8') : '',
          } : null;
          return { ...s, clash };
        }),
      };
    },

    planAdd, planCreate, planSave, planEdit, planApplyDraft, planSync, planResolveDrift, planResolveClash, planDelete, planTeamCopy, planTeamApply, planFork,
    saveDraft,

    editors: async (): Promise<EditorsView> => {
      const apps = await host.apps();
      return { apps, chosen: chooseApp(apps, readLastEditor(home)).id };
    },
    openInEditor: async (name: string, appId?: string): Promise<{ opened: string; app: EditorApp }> => {
      const { skill, entry } = yours(name);
      const source = canonical(skill, entry);
      if (!source) throw new Error('No copy on disk.');
      const apps = await host.apps();
      const app = appId === undefined ? chooseApp(apps, readLastEditor(home)) : apps.find((a) => a.id === appId);
      if (!app) throw new Error(`${String(appId)} isn't installed here.`);
      const files = fileHashes(source);
      editorSnapshots.set(name, { files, lastRevision: filesRevision(files) });
      await host.open(app, source);
      writeJsonAtomic(editorFile(home), { version: 1, app: app.id });
      return { opened: source, app };
    },
    editorChanges: async (name: string): Promise<{ files: FileChange[]; workflows: string[]; revision: string }> => {
      const snap = editorSnapshots.get(name);
      if (!snap) throw new Error(`Open ${name} in your editor first.`);
      const { skill, entry } = yours(name);
      const source = canonical(skill, entry);
      const current = source ? fileHashes(source) : new Map<string, string>();
      const files = source ? compareFiles(snap.files, current) : [];
      // Changes on every save, so a second edit to the same file still refreshes the panel.
      const revision = filesRevision(current);
      if (revision !== snap.lastRevision) {
        snap.lastRevision = revision;
        ctx.changed();
      }
      return { files, workflows: files.length > 0 ? ctx.workflowsUsing(name) : [], revision };
    },

    applyPlan, retryFailed, undo,
    history: async (skill?: string): Promise<ActionView[]> => historyFor(skill),
  };
}
