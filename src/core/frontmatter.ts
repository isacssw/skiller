/**
 * Reads the YAML frontmatter of a SKILL.md as flat strings. Skills use a small subset of YAML: `key: value`,
 * quoted values, and `>` or `|` blocks. Nested maps are kept as their raw indented text.
 */
export function parseFrontmatter(text: string): Record<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match?.[1]) return {};
  const out: Record<string, string> = {};
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i] ?? '');
    if (!kv?.[1]) continue;
    const key = kv[1];
    let value = (kv[2] ?? '').trim();
    const block: string[] = [];
    while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1] ?? '')) block.push((lines[++i] ?? '').trim());
    if (value === '>' || value === '>-' || value === '|' || value === '|-') value = block.join(value.startsWith('|') ? '\n' : ' ');
    else if (block.length > 0) value = [value, ...block].filter(Boolean).join(' ');
    out[key] = unquote(value);
  }
  return out;
}

function unquote(value: string): string {
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    return value.slice(1, -1).replaceAll('\\"', '"');
  }
  return value;
}
