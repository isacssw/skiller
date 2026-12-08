import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import type { Call, ScanResult, Workflow, WorkflowEdge, WorkflowEntry, WorkflowNode } from './types.ts';

/** How far the parser follows skill-to-skill references from the entry skill. */
const MAX_SKILL_DEPTH = 3;

type Target = { file: string; via: Call['via'] };

const kebab = (text: string): string =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** The line as a reader sees it: no bold, code, link or list markup. */
function plain(line: string): string {
  return line
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/, '')
    .replace(/^#+\s*/, '')
    .trim();
}

/** A call's line, at most `max` characters: cut at a word, never mid-word, and ending in "…" when cut. */
export function excerpt(text: string, max = 280): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const space = head.lastIndexOf(' ');
  return `${(space > max / 2 ? head.slice(0, space) : head.slice(0, max - 1)).replace(/[\s,;:.\-–—(]+$/, '')}…`;
}

/**
 * A path template a file declares, like `../<name>/SKILL.md` or `playbooks/<title>.md`. Bold names and list titles
 * in the same file resolve through it.
 */
type Template = { before: string; after: string; baseDir: string };

/**
 * Templates by the section that declares them. A template in the intro (before the first `##`) applies to the whole
 * file under the key ''. One declared in a later section applies only in that section.
 */
function templatesIn(lines: string[], fileDir: string): Map<string, Template[]> {
  const out = new Map<string, Template[]>();
  let key = '';
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence) continue;
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      if ((heading[1] ?? '').length >= 2) key = plain(heading[2] ?? '');
      continue;
    }
    for (const m of line.matchAll(/`([^`\s]*<(?:name|title)>[^`\s]*\.md)`/g)) {
      const [before = '', after = ''] = (m[1] ?? '').split(/<(?:name|title)>/);
      if (/[<>]/.test(before + after)) continue;
      out.set(key, [...(out.get(key) ?? []), { before, after, baseDir: fileDir }]);
    }
  }
  return out;
}

function viaTemplates(name: string, templates: Template[]): string | undefined {
  const slug = kebab(name);
  if (!slug) return undefined;
  for (const t of templates) {
    const candidate = resolve(t.baseDir, `${t.before}${slug}${t.after}`);
    if (isFile(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Every reference in one markdown file, with the line and heading it sits under. Four ways count, matching how
 * bald-mode wires its skills: a relative `.md` path, a markdown link, a bold name that resolves through a declared
 * template or a sibling skill folder, and a title in a comma list that resolves through a template.
 */
function referencesIn(file: string, skillRoot: string): { target: Target; call: Call }[] {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const fileDir = dirname(file);
  const declared = templatesIn(lines, fileDir);
  const siblings: Template = { before: '../', after: '/SKILL.md', baseDir: skillRoot };
  const out: { target: Target; call: Call }[] = [];
  let section = '';
  let templateKey = '';
  let inFence = false;
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      section = plain(heading[2] ?? '');
      if ((heading[1] ?? '').length >= 2) templateKey = section;
      return;
    }
    const templates = [...(declared.get('') ?? []), ...(templateKey ? (declared.get(templateKey) ?? []) : [])];
    const seen = new Set<string>();
    const add = (path: string, via: Call['via']): void => {
      const target = real(path);
      if (target === real(file) || seen.has(target)) return;
      seen.add(target);
      out.push({ target: { file: target, via }, call: { via, section, context: excerpt(plain(line)), file, line: index + 1 } });
    };

    for (const m of line.matchAll(/\[[^\]]*\]\(([^)\s#]+\.md)(?:#[^)]*)?\)/g)) {
      const path = resolvePath(m[1] ?? '', fileDir, skillRoot);
      if (path) add(path, 'link');
    }
    for (const m of line.matchAll(/(?<![\w<>/.~-])((?:\.{1,2}\/|[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.md)\b/g)) {
      const written = m[1] ?? '';
      const path = resolvePath(written, fileDir, skillRoot);
      if (path) add(path, 'path');
      // A SKILL.md that is named but not on disk: shown as a missing node.
      else if (written.endsWith('SKILL.md') && /^\.{1,2}\//.test(written)) add(resolve(fileDir, written), 'path');
    }
    // `<path>/worker.md`, alone or inside a longer code span: a placeholder for this skill's own folder.
    for (const m of line.matchAll(/<[a-z]+>\/([A-Za-z0-9_./-]+\.md)/g)) {
      const path = join(skillRoot, m[1] ?? '');
      if (isFile(path)) add(path, 'path');
    }
    // A bold name. Bold text that ends in `:` or `.` is a label (**Why:**, **Laziness Protocol.**): it counts only
    // when a template this file declares resolves it, never as a bare sibling skill name.
    for (const m of line.matchAll(/\*\*([^*]+?)\*\*/g)) {
      const raw = (m[1] ?? '').trim();
      const name = raw.replace(/[.:]+$/, '');
      if (name.split(/\s+/).length > 6) continue;
      const path = viaTemplates(name, templates) ?? (name === raw ? viaTemplates(name, [siblings]) : undefined);
      if (path) add(path, 'name');
    }
    // A skill name alone in a code span (`create-verification-skill`). A line with five or more code spans is a word
    // list (forbidden words, search terms), not a set of calls.
    const spans = [...line.matchAll(/`([^`]+)`/g)];
    if (spans.length < 5) {
      for (const m of spans) {
        const name = m[1] ?? '';
        if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) continue;
        const path = viaTemplates(name, templates) ?? viaTemplates(name, [siblings]);
        if (path) add(path, 'code');
      }
    }
    // "the Babysit playbook", "→ the Opening a PR playbook": a playbook by its title, next to this file or in the
    // skill's `playbooks/`. The title starts with a capital, so "the next playbook" stays prose.
    for (const m of line.matchAll(/\b[Tt]he\s+\**([A-Z][\w-]*(?:\s+[\w-]+){0,4}?)\**\s+playbook\b/g)) {
      const slug = kebab(m[1] ?? '');
      const path = [fileDir, join(skillRoot, 'playbooks')].map((dir) => join(dir, `${slug}.md`)).find(isFile);
      if (path) add(path, 'name');
    }
    const listText = plain(line).replace(/\.$/, '');
    const items = listText.split(/,\s*|\s+and\s+/);
    if (templates.length > 0 && items.length >= 3) {
      for (const item of items) {
        if (item.split(/\s+/).length > 5) continue;
        const path = viaTemplates(item, templates);
        if (path) add(path, 'list');
      }
    }
  });
  return out;
}

/**
 * Resolves a written path against the file's folder, then, for a path with a folder in it, the skill's root. A bare
 * file name never falls back to the root, so prose like "a SKILL.md change" does not point at the skill itself.
 */
function resolvePath(written: string, fileDir: string, skillRoot: string): string | undefined {
  if (/^[a-z]+:\/\//.test(written) || written.startsWith('~') || written.startsWith('/')) return undefined;
  for (const base of written.includes('/') ? [fileDir, skillRoot] : [fileDir]) {
    const candidate = resolve(base, written);
    if (isFile(candidate)) return candidate;
  }
  return undefined;
}

/** The folder that holds SKILL.md for a file, if the file sits inside a skill. */
function skillRootOf(file: string): string | undefined {
  let dir = dirname(file);
  if (!existsSync(dir)) return undefined;
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, 'SKILL.md'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
  return undefined;
}

/**
 * Builds the workflow that starts at `entry`: its own docs (playbooks, references), the skills they reference,
 * and those skills' references to further skills, up to MAX_SKILL_DEPTH. Read-only.
 */
export function parseWorkflow(scanResult: ScanResult, entry: string): Workflow {
  const slash = entry.indexOf('/');
  if (slash > 0) return parsePlaybook(scanResult, entry.slice(0, slash), entry.slice(slash + 1));
  const entryRoot = skillRoot(scanResult, entry);

  const nameByRoot = new Map<string, string>();
  for (const s of scanResult.skills) for (const c of s.copies) nameByRoot.set(c.realPath, s.name);

  const nodes = new Map<string, WorkflowNode>();
  const edges = new Map<string, WorkflowEdge>();

  const nodeFor = (file: string, depth: number): WorkflowNode => {
    const root = skillRootOf(file);
    const inEntry = root === entryRoot;
    const isSkillFile = basename(file) === 'SKILL.md' || !inEntry;
    const skillDir = isSkillFile ? (root ?? dirname(file)) : entryRoot;
    const name = nameByRoot.get(skillDir) ?? basename(skillDir);
    const id = isSkillFile ? `skill:${name}` : `doc:${entry}/${relative(entryRoot, file).split(sep).join('/')}`;
    let node = nodes.get(id);
    if (!node) {
      const rel = relative(entryRoot, file).split(sep);
      node = {
        id,
        kind: isSkillFile ? 'skill' : 'doc',
        label: isSkillFile ? name : basename(file, '.md'),
        path: isSkillFile ? join(skillDir, 'SKILL.md') : file,
        group: id === `skill:${entry}` ? 'entry' : isSkillFile ? 'skill' : rel.length > 1 ? singular(rel[0] ?? 'doc') : 'doc',
        depth,
        missing: !existsSync(isSkillFile ? join(skillDir, 'SKILL.md') : file),
      };
      nodes.set(id, node);
    } else if (depth < node.depth) {
      node.depth = depth;
    }
    return node;
  };

  const entryFile = join(entryRoot, 'SKILL.md');
  nodeFor(entryFile, 0);
  const queue: { file: string; depth: number; skillDepth: number }[] = [{ file: entryFile, depth: 0, skillDepth: 0 }];
  const visited = new Set<string>();
  while (queue.length > 0) {
    const item = queue.shift();
    if (!item || visited.has(item.file)) continue;
    visited.add(item.file);
    const from = nodeFor(item.file, item.depth);
    const root = skillRootOf(item.file) ?? dirname(item.file);
    for (const { target, call } of referencesIn(item.file, root)) {
      const to = nodeFor(target.file, item.depth + 1);
      if (to.id === from.id) continue;
      const key = `${from.id}->${to.id}`;
      const edge = edges.get(key) ?? { from: from.id, to: to.id, calls: [] };
      edge.calls.push(call);
      edges.set(key, edge);
      const targetInEntry = skillRootOf(target.file) === entryRoot;
      if (targetInEntry) {
        queue.push({ file: target.file, depth: item.depth + 1, skillDepth: item.skillDepth });
      } else if (to.kind === 'skill' && !to.missing && item.skillDepth + 1 < MAX_SKILL_DEPTH) {
        queue.push({ file: to.path, depth: item.depth + 1, skillDepth: item.skillDepth + 1 });
      }
    }
  }

  groupByPrefix([...nodes.values()]);
  return { id: entry, kind: 'skill', title: entry, skill: entry, entry: `skill:${entry}`, root: entryRoot, nodes: [...nodes.values()], edges: [...edges.values()] };
}

function skillRoot(scanResult: ScanResult, name: string): string {
  const copy = scanResult.skills.find((s) => s.name === name)?.copies[0];
  if (!copy) throw new Error(`No installed skill named "${name}".`);
  return copy.realPath;
}

const posix = (path: string): string => path.split(sep).join('/');

/**
 * The workflow that starts at one playbook inside a skill (`bald-mode` + `playbooks/bug-fix.md`): the playbooks it
 * runs, in order, as stages (bug-fix → opening-a-pr → babysit), then the skills and docs each stage calls. Called
 * skills and docs are not followed further, and the skill's own SKILL.md (the router) is shown but not followed, so
 * the map stays this one workflow and not the whole router. Read-only.
 */
function parsePlaybook(scanResult: ScanResult, skill: string, rel: string): Workflow {
  const root = skillRoot(scanResult, skill);
  const file = real(resolve(root, rel));
  if (!file.startsWith(`${root}${sep}`) || !file.endsWith('.md') || !isFile(file)) throw new Error(`No playbook "${rel}" in ${skill}.`);
  const stageDir = dirname(file);
  const router = join(root, 'SKILL.md');
  const nameByRoot = new Map<string, string>();
  for (const s of scanResult.skills) for (const c of s.copies) nameByRoot.set(c.realPath, s.name);

  const nodes = new Map<string, WorkflowNode>();
  const edges = new Map<string, WorkflowEdge>();
  let stages = 0;
  /** The node for a file, and whether its own references are followed (only stages are). */
  const nodeFor = (target: string, depth: number): { node: WorkflowNode; follow: boolean } => {
    const inSkill = target !== router && skillRootOf(target) === root;
    const isStage = inSkill && dirname(target) === stageDir;
    let id: string;
    let make: () => WorkflowNode;
    if (inSkill) {
      const relPath = posix(relative(root, target));
      id = `doc:${skill}/${relPath}`;
      make = () => ({
        id, kind: 'doc', label: basename(target, '.md'), path: target, depth,
        group: isStage ? (stages === 0 ? 'entry' : 'stage') : 'doc',
        missing: !existsSync(target),
        ...(isStage ? { stage: stages++ } : {}),
      });
    } else {
      const dir = basename(target) === 'SKILL.md' ? dirname(target) : (skillRootOf(target) ?? dirname(target));
      const name = nameByRoot.get(dir) ?? basename(dir);
      id = `skill:${name}`;
      make = () => ({ id, kind: 'skill', label: name, path: join(dir, 'SKILL.md'), group: 'skill', depth, missing: !existsSync(join(dir, 'SKILL.md')) });
    }
    const known = nodes.get(id);
    if (known) {
      known.depth = Math.min(known.depth, depth);
      return { node: known, follow: false };
    }
    const node = make();
    nodes.set(id, node);
    return { node, follow: isStage };
  };

  const queue = [nodeFor(file, 0).node];
  while (queue.length > 0) {
    const from = queue.shift();
    if (!from) break;
    for (const { target, call } of referencesIn(from.path, root)) {
      const { node: to, follow } = nodeFor(target.file, from.depth + 1);
      if (to.id === from.id) continue;
      const key = `${from.id}->${to.id}`;
      const edge = edges.get(key) ?? { from: from.id, to: to.id, calls: [] };
      edge.calls.push(call);
      edges.set(key, edge);
      if (follow) queue.push(to);
    }
  }
  const entry = `doc:${skill}/${posix(relative(root, file))}`;
  return { id: `${skill}/${rel}`, kind: 'playbook', title: basename(file, '.md'), skill, entry, root, nodes: [...nodes.values()], edges: [...edges.values()] };
}

/** Workflows tried first in the picker: the first workflow (docs/product/plan.md section 7). */
const FIRST = ['bug-fix'];

/**
 * The workflows to pick from: for each skill in `skills`, every playbook that runs another playbook (bug-fix runs
 * opening-a-pr), then each skill's whole map. Read-only.
 */
export function listWorkflows(scanResult: ScanResult, skills: string[]): WorkflowEntry[] {
  const playbooks: WorkflowEntry[] = [];
  for (const skill of skills) {
    const root = skillRoot(scanResult, skill);
    const dir = join(root, 'playbooks');
    let files: string[];
    try { files = readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch { continue; }
    for (const name of files) {
      const file = join(dir, name);
      if (!isFile(file)) continue;
      const runs = referencesIn(file, root).some((r) => dirname(r.target.file) === real(dir) && isFile(r.target.file));
      if (runs) playbooks.push({ id: `${skill}/playbooks/${name}`, kind: 'playbook', title: basename(name, '.md'), skill });
    }
  }
  const rank = (e: WorkflowEntry): number => { const i = FIRST.indexOf(e.title); return i < 0 ? FIRST.length : i; };
  playbooks.sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title) || a.skill.localeCompare(b.skill));
  return [...playbooks, ...skills.map((s): WorkflowEntry => ({ id: s, kind: 'skill', title: s, skill: s }))];
}

function singular(folder: string): string {
  return folder.endsWith('s') ? folder.slice(0, -1) : folder;
}

/** Skills that share a name prefix with three or more others (principle-*) get that prefix as their group. */
function groupByPrefix(nodes: WorkflowNode[]): void {
  const skills = nodes.filter((n) => n.group === 'skill');
  const counts = new Map<string, number>();
  for (const n of skills) {
    const prefix = n.label.split('-')[0] ?? '';
    if (prefix && prefix !== n.label) counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
  }
  for (const n of skills) {
    const prefix = n.label.split('-')[0] ?? '';
    if ((counts.get(prefix) ?? 0) >= 3) n.group = prefix;
  }
}
