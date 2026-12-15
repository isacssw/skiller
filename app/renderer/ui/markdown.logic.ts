// A small Markdown reader for agent replies and SKILL.md files: the YAML frontmatter, paragraphs, headings, nested
// lists (task lists too), code fences, blockquotes, simple GFM tables, rules, and inline bold, italic, strikethrough,
// code and links. No HTML passes through: the result is plain data that React renders as text. Pure.

export type Inline =
  | { kind: 'text' | 'bold' | 'italic' | 'strike' | 'code'; text: string }
  | { kind: 'link'; text: string; href: string };

type Align = 'left' | 'center' | 'right' | null;

/** A list item: its own line, whether it is a ticked (true) or open (false) task, and the blocks nested under it. */
type ListItem = { spans: Inline[]; task?: boolean; sub: MdBlock[] };

export type MdBlock =
  | { kind: 'paragraph'; lines: Inline[][] }
  | { kind: 'heading'; level: number; text: Inline[] }
  | { kind: 'list'; ordered: boolean; start?: number; items: ListItem[] }
  | { kind: 'code'; text: string; lang?: string }
  | { kind: 'quote'; blocks: MdBlock[] }
  | { kind: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  | { kind: 'rule' };

const INLINE_RE = /`([^`]+)`|!?\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\*\*(.+?)\*\*|__(.+?)__|~~(.+?)~~|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])|(?<![\w_])_(?!\s)(.+?)(?<!\s)_(?![\w_])/g;

/** Bold, italic, strikethrough, code and `[text](url)` links; everything else, HTML tags included, is text. */
function inlineSpans(line: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of line.matchAll(INLINE_RE)) {
    if (m.index > last) out.push({ kind: 'text', text: line.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ kind: 'code', text: m[1] });
    else if (m[2] !== undefined) out.push({ kind: 'link', text: m[2], href: m[3] ?? '' });
    else if (m[4] !== undefined || m[5] !== undefined) out.push({ kind: 'bold', text: m[4] ?? m[5] ?? '' });
    else if (m[6] !== undefined) out.push({ kind: 'strike', text: m[6] });
    else out.push({ kind: 'italic', text: m[7] ?? m[8] ?? '' });
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push({ kind: 'text', text: line.slice(last) });
  return out;
}

export type Frontmatter = { key: string; value: string }[];

/**
 * A SKILL.md split into its YAML frontmatter (in file order, `name` and `description` first) and the Markdown below it.
 * Skills use a small subset of YAML: `key: value`, quoted values, `>` and `|` blocks, `- item` lists; anything nested
 * is kept as its text. No frontmatter, or one that never closes: `null` and the whole text as the body.
 */
export function splitFrontmatter(text: string): { frontmatter: Frontmatter | null; body: string } {
  const src = text.replace(/\r\n/g, '\n');
  const m = /^---[ \t]*\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/.exec(src);
  if (!m) return { frontmatter: null, body: src };
  const fields: Frontmatter = [];
  const lines = (m[1] ?? '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z0-9_.-]+):\s*(.*)$/.exec(lines[i] ?? '');
    if (!kv) continue;
    let value = (kv[2] ?? '').trim();
    const block: string[] = [];
    const scalar = /^[>|][-+]?$/.test(value);
    // A `>` or `|` block may hold blank lines between its paragraphs: they belong to it while indented lines follow.
    const more = (j: number) => { while (j < lines.length && (lines[j] ?? '').trim() === '') j++; return j < lines.length && /^\s+\S/.test(lines[j] ?? ''); };
    while (i + 1 < lines.length) {
      const next = lines[i + 1] ?? '';
      if (/^(\s+\S|-\s)/.test(next)) block.push(next.trim());
      else if (scalar && next.trim() === '' && more(i + 2)) block.push('');
      else break;
      i++;
    }
    if (scalar && value.startsWith('|')) value = block.join('\n');
    else if (scalar) value = block.join('\n').split(/\n{2,}/).map((para) => para.replaceAll('\n', ' ')).join('\n');
    else if (block.length > 0 && block.every((b) => b.startsWith('- '))) value = [value, ...block.map((b) => unquote(b.slice(2).trim()))].filter(Boolean).join(', ');
    else if (block.length > 0) value = [value, ...block].filter(Boolean).join(' ');
    fields.push({ key: kv[1] ?? '', value: unquote(value) });
  }
  const rank = (k: string) => (k === 'name' ? 0 : k === 'description' ? 1 : 2);
  fields.sort((a, b) => rank(a.key) - rank(b.key));
  return { frontmatter: fields, body: src.slice(m[0].length) };
}

function unquote(value: string): string {
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    return value.slice(1, -1).replaceAll('\\"', '"');
  }
  return value;
}

const FENCE = /^(\s*)(`{3,}|~{3,})\s*([^`\s]*)/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^ {0,3}>/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const indentOf = (l: string) => /^\s*/.exec(l)?.[0].length ?? 0;
const blank = (l: string | undefined) => !l?.trim();

function cells(line: string): string[] {
  const t = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return t.split(/(?<!\\)\|/).map((c) => c.trim().replaceAll('\\|', '|'));
}

const isTableStart = (lines: string[], i: number) => (lines[i] ?? '').includes('|') && TABLE_RULE.test(lines[i + 1] ?? '') && (lines[i + 1] ?? '').includes('-') && ((lines[i + 1] ?? '').includes('|') || cells(lines[i] ?? '').length === 1);

/** Does this line start a block other than a paragraph (so a paragraph ends before it)? */
const startsBlock = (lines: string[], i: number) => {
  const l = lines[i] ?? '';
  return FENCE.test(l) || HEADING.test(l) || RULE.test(l) || ITEM.test(l) || QUOTE.test(l) || isTableStart(lines, i);
};

function parse(lines: string[]): MdBlock[] {
  const blocks: MdBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (blank(line)) { i++; continue; }
    const fence = FENCE.exec(line);
    if (fence) {
      const [, pad = '', mark = ''] = fence;
      const body: string[] = [];
      const closeFence = new RegExp(`^\\s*${mark[0] === '`' ? '`' : '~'}{${mark.length},}\\s*$`);
      i++;
      while (i < lines.length && !closeFence.test(lines[i] ?? '')) {
        const l = lines[i++] ?? '';
        body.push(l.slice(Math.min(pad.length, indentOf(l))));
      }
      i++;
      blocks.push(fence[3] ? { kind: 'code', text: body.join('\n'), lang: fence[3] } : { kind: 'code', text: body.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) { blocks.push({ kind: 'heading', level: heading[1]?.length ?? 1, text: inlineSpans(heading[2] ?? '') }); i++; continue; }
    if (RULE.test(line)) { blocks.push({ kind: 'rule' }); i++; continue; }
    if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i] ?? '')) inner.push((lines[i++] ?? '').replace(/^ {0,3}> ?/, ''));
      blocks.push({ kind: 'quote', blocks: parse(inner) });
      continue;
    }
    if (isTableStart(lines, i)) {
      const head = cells(line);
      const align = cells(lines[i + 1] ?? '').map((c): Align => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null));
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && !blank(lines[i]) && (lines[i] ?? '').includes('|')) {
        const row = cells(lines[i++] ?? '');
        rows.push(head.map((_, c) => inlineSpans(row[c] ?? '')));
      }
      blocks.push({ kind: 'table', align: head.map((_, c) => align[c] ?? null), head: head.map(inlineSpans), rows });
      continue;
    }
    if (ITEM.test(line)) { i = list(lines, i, blocks); continue; }
    const para: Inline[][] = [];
    while (i < lines.length && !blank(lines[i]) && (para.length === 0 || !startsBlock(lines, i))) para.push(inlineSpans((lines[i++] ?? '').trim()));
    blocks.push({ kind: 'paragraph', lines: para });
  }
  return blocks;
}

/** Reads the list that starts at `lines[from]` into `blocks`; returns the index after it. */
function list(lines: string[], from: number, blocks: MdBlock[]): number {
  const first = ITEM.exec(lines[from] ?? '');
  const base = first?.[1]?.length ?? 0;
  const ordered = /\d/.test(first?.[2] ?? '');
  const items: ListItem[] = [];
  let i = from;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i] ?? '');
    if (!m || (m[1]?.length ?? 0) > base + 1 || (m[1]?.length ?? 0) < base || /\d/.test(m[2] ?? '') !== ordered) break;
    // The item's content column: lines indented past the marker belong to it.
    const col = base + 1;
    const own: string[] = [];
    i++;
    while (i < lines.length) {
      const l = lines[i] ?? '';
      if (blank(l)) {
        // A blank line keeps the item open only if something indented under it follows.
        let j = i;
        while (j < lines.length && blank(lines[j])) j++;
        if (j < lines.length && indentOf(lines[j] ?? '') >= col + 1) { own.push(...lines.slice(i, j).map(() => '')); i = j; continue; }
        break;
      }
      if (indentOf(l) < col) break;
      own.push(l);
      i++;
    }
    const strip = Math.min(...own.filter((l) => !blank(l)).map(indentOf));
    const inner = own.map((l) => l.slice(Number.isFinite(strip) ? strip : 0));
    // Lines straight under the item that start no block are its wrapped text.
    let text = m[3] ?? '';
    const task = /^\[([ xX])\]\s+(.*)$/.exec(text);
    if (task) text = task[2] ?? '';
    const spans = inlineSpans(text);
    let k = 0;
    while (k < inner.length && !blank(inner[k]) && !startsBlock(inner, k)) spans.push({ kind: 'text', text: ' ' }, ...inlineSpans((inner[k++] ?? '').trim()));
    const item: ListItem = { spans, sub: parse(inner.slice(k)) };
    if (task) item.task = task[1] !== ' ';
    items.push(item);
    // A blank line then a sibling item keeps the list going.
    let j = i;
    while (j < lines.length && blank(lines[j])) j++;
    const next = ITEM.exec(lines[j] ?? '');
    if (j > i && next && (next[1]?.length ?? 0) <= base + 1 && (next[1]?.length ?? 0) >= base && /\d/.test(next[2] ?? '') === ordered) i = j;
  }
  const start = ordered ? Number.parseInt(first?.[2] ?? '1', 10) : 1;
  blocks.push(ordered && start !== 1 ? { kind: 'list', ordered, start, items } : { kind: 'list', ordered, items });
  return i;
}

/** The blocks of a Markdown text, in order. */
export function markdownBlocks(text: string): MdBlock[] {
  return parse(text.replace(/\r\n/g, '\n').split('\n'));
}

/** A SKILL.md read for display: its frontmatter fields (or `null`) and the blocks of its body. */
export function skillDocument(text: string): { frontmatter: Frontmatter | null; blocks: MdBlock[] } {
  const { frontmatter, body } = splitFrontmatter(text);
  return { frontmatter, blocks: markdownBlocks(body) };
}
