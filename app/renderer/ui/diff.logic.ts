// Line diff (longest common subsequence) for two SKILL.md copies. Pure, so tests can import it.
export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string };

export function diffLines(a: string, b: string): DiffLine[] {
  // An empty side has no lines: a new file is all additions, not one blank "unchanged" line.
  const x = a === '' ? [] : a.split('\n');
  const y = b === '' ? [] : b.split('\n');
  const n = x.length;
  const m = y.length;
  // Trim common prefix and suffix before running the O(N*M) LCS table.
  let prefix = 0;
  while (prefix < n && prefix < m && x[prefix] === y[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && x[n - 1 - suffix] === y[m - 1 - suffix]) suffix++;

  const out: DiffLine[] = [];
  for (let k = 0; k < prefix; k++) out.push({ kind: 'same', text: x[k] ?? '' });

  const midN = n - prefix - suffix;
  const midM = m - prefix - suffix;
  if (midN === 0) {
    for (let j = 0; j < midM; j++) out.push({ kind: 'add', text: y[prefix + j] ?? '' });
  } else if (midM === 0) {
    for (let i = 0; i < midN; i++) out.push({ kind: 'del', text: x[prefix + i] ?? '' });
  } else {
    const stride = midM + 1;
    const lcs = new Int32Array((midN + 1) * stride);
    for (let i = midN - 1; i >= 0; i--) {
      const xi = x[prefix + i];
      const rowOff = i * stride;
      const nextRowOff = rowOff + stride;
      for (let j = midM - 1; j >= 0; j--) {
        if (xi === y[prefix + j]) {
          lcs[rowOff + j] = (lcs[nextRowOff + j + 1] ?? 0) + 1;
        } else {
          const down = lcs[nextRowOff + j] ?? 0;
          const right = lcs[rowOff + j + 1] ?? 0;
          lcs[rowOff + j] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < midN && j < midM) {
      if (x[prefix + i] === y[prefix + j]) { out.push({ kind: 'same', text: x[prefix + i] ?? '' }); i++; j++; }
      else if ((lcs[(i + 1) * stride + j] ?? 0) >= (lcs[i * stride + j + 1] ?? 0)) { out.push({ kind: 'del', text: x[prefix + i] ?? '' }); i++; }
      else { out.push({ kind: 'add', text: y[prefix + j] ?? '' }); j++; }
    }
    while (i < midN) out.push({ kind: 'del', text: x[prefix + i++] ?? '' });
    while (j < midM) out.push({ kind: 'add', text: y[prefix + j++] ?? '' });
  }

  if (suffix > 0) {
    const suffixStart = out.length;
    for (let k = n - suffix; k < n; k++) out.push({ kind: 'same', text: x[k] ?? '' });
    // Match forward-greedy LCS: if the suffix stole lines from a trailing pure add/del run, shift them back before it.
    // Around a repeated line the pairing can still differ from the full table ("a b b" to "b"); the diff stays minimal.
    let runStart = suffixStart;
    const tailKind = suffixStart > 0 ? out[suffixStart - 1]?.kind : undefined;
    if (tailKind === 'add' || tailKind === 'del') {
      while (runStart > 0 && out[runStart - 1]?.kind === tailKind) runStart--;
      let s = suffixStart;
      while (s < out.length && out[runStart]?.text === out[s]?.text) {
        const text = out[s]?.text ?? '';
        out[runStart] = { kind: 'same', text };
        out[s] = { kind: tailKind, text };
        runStart++;
        s++;
      }
    }
  }
  return out;
}

/** A stretch of a diff to show: changed lines with their context, or unchanged lines folded away until asked for. */
export type DiffPart<T extends DiffLine = DiffLine> = { kind: 'shown' | 'folded'; lines: T[] };

/**
 * The changes with `context` unchanged lines around each; longer unchanged stretches fold. A fold that would hide a
 * single line shows it instead. No change at all: one fold.
 */
export function diffParts<T extends DiffLine>(lines: T[], context = 3): DiffPart<T>[] {
  const len = lines.length;
  const keep = new Uint8Array(len);
  let lastChanged = -Infinity;
  for (let i = 0; i < len; i++) {
    if (lines[i]?.kind !== 'same') { keep[i] = 1; lastChanged = i; }
    else if (i - lastChanged <= context) keep[i] = 1;
  }
  let nextChanged = Infinity;
  for (let i = len - 1; i >= 0; i--) {
    if (lines[i]?.kind !== 'same') nextChanged = i;
    else if (nextChanged - i <= context) keep[i] = 1;
  }
  const parts: DiffPart<T>[] = [];
  for (let i = 0; i < len; i++) {
    const l = lines[i];
    if (!l) continue;
    const kind = keep[i] ? 'shown' : 'folded';
    const last = parts.at(-1);
    if (last?.kind === kind) last.lines.push(l);
    else parts.push({ kind, lines: [l] });
  }
  const merged: DiffPart<T>[] = [];
  for (const raw of parts) {
    const p: DiffPart<T> = raw.kind === 'folded' && raw.lines.length === 1 ? { kind: 'shown', lines: raw.lines } : raw;
    const last = merged.at(-1);
    if (last?.kind === 'shown' && p.kind === 'shown') last.lines.push(...p.lines);
    else merged.push(p);
  }
  return merged;
}

/** Lines added and removed: "+12 −3". */
export function diffCount(lines: DiffLine[]): { added: number; removed: number } {
  return { added: lines.filter((l) => l.kind === 'add').length, removed: lines.filter((l) => l.kind === 'del').length };
}

/** Each line with the number it has in its file: the new file's for added and unchanged lines, the old one's for removed. */
export function numbered(lines: DiffLine[]): (DiffLine & { n: number })[] {
  let a = 0;
  let b = 0;
  return lines.map((l) => {
    if (l.kind === 'del') return { ...l, n: ++a };
    if (l.kind === 'add') return { ...l, n: ++b };
    a++;
    return { ...l, n: ++b };
  });
}
