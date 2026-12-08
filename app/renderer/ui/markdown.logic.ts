// A small Markdown reader for agent replies: paragraphs, headings, bullet and numbered lists, code blocks, and inline
// bold, italic and code. No HTML passes through: the result is plain data that React renders as text. Pure.

export type Inline = { kind: 'text' | 'bold' | 'italic' | 'code'; text: string };

export type MdBlock =
  | { kind: 'paragraph'; lines: Inline[][] }
  | { kind: 'heading'; text: Inline[] }
  | { kind: 'list'; ordered: boolean; items: Inline[][] }
  | { kind: 'code'; text: string };

/** Bold (`**x**`, `__x__`), italic (`*x*`, `_x_`) and code (`` `x` ``) spans; everything else is text. */
function inlineSpans(line: string): Inline[] {
  const out: Inline[] = [];
  const re = /`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])|(?<![\w_])_(?!\s)(.+?)(?<!\s)_(?![\w_])/g;
  let last = 0;
  for (const m of line.matchAll(re)) {
    if (m.index > last) out.push({ kind: 'text', text: line.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ kind: 'code', text: m[1] });
    else if (m[2] !== undefined || m[3] !== undefined) out.push({ kind: 'bold', text: m[2] ?? m[3] ?? '' });
    else out.push({ kind: 'italic', text: m[4] ?? m[5] ?? '' });
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push({ kind: 'text', text: line.slice(last) });
  return out;
}

/** The blocks of a Markdown text, in order. */
export function markdownBlocks(text: string): MdBlock[] {
  const blocks: MdBlock[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  const item = (l: string) => /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(l);
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (!line.trim()) { i++; continue; }
    if (/^\s*```/.test(line)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i] ?? '')) body.push(lines[i++] ?? '');
      i++;
      blocks.push({ kind: 'code', text: body.join('\n') });
      continue;
    }
    const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (heading) { blocks.push({ kind: 'heading', text: inlineSpans(heading[1] ?? '') }); i++; continue; }
    const first = item(line);
    if (first) {
      const ordered = /\d/.test(first[1] ?? '');
      const items: Inline[][] = [];
      while (i < lines.length) {
        const m = item(lines[i] ?? '');
        if (m && /\d/.test(m[1] ?? '') === ordered) { items.push(inlineSpans(m[2] ?? '')); i++; continue; }
        // A wrapped line of the item before, indented under it.
        const next = lines[i] ?? '';
        if (next.trim() && /^\s+/.test(next) && !item(next) && items.length) { items[items.length - 1]?.push({ kind: 'text', text: ` ${next.trim()}` }); i++; continue; }
        break;
      }
      blocks.push({ kind: 'list', ordered, items });
      continue;
    }
    const para: Inline[][] = [];
    while (i < lines.length && (lines[i] ?? '').trim() && !item(lines[i] ?? '') && !/^\s*(```|#{1,6}\s)/.test(lines[i] ?? '')) para.push(inlineSpans(lines[i++] ?? ''));
    blocks.push({ kind: 'paragraph', lines: para });
  }
  return blocks;
}
