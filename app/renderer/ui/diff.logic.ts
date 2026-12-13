// Line diff (longest common subsequence) for two SKILL.md copies. Pure, so tests can import it.
export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string };

export function diffLines(a: string, b: string): DiffLine[] {
  // An empty side has no lines: a new file is all additions, not one blank "unchanged" line.
  const x = a === '' ? [] : a.split('\n');
  const y = b === '' ? [] : b.split('\n');
  const n = x.length;
  const m = y.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const row = lcs[i];
      if (!row) continue;
      row[j] = x[i] === y[j] ? (lcs[i + 1]?.[j + 1] ?? 0) + 1 : Math.max(lcs[i + 1]?.[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { out.push({ kind: 'same', text: x[i] ?? '' }); i++; j++; }
    else if ((lcs[i + 1]?.[j] ?? 0) >= (lcs[i]?.[j + 1] ?? 0)) { out.push({ kind: 'del', text: x[i] ?? '' }); i++; }
    else { out.push({ kind: 'add', text: y[j] ?? '' }); j++; }
  }
  while (i < n) out.push({ kind: 'del', text: x[i++] ?? '' });
  while (j < m) out.push({ kind: 'add', text: y[j++] ?? '' });
  return out;
}

/** A stretch of a diff to show: changed lines with their context, or unchanged lines folded away until asked for. */
export type DiffPart<T extends DiffLine = DiffLine> = { kind: 'shown' | 'folded'; lines: T[] };

/**
 * The changes with `context` unchanged lines around each; longer unchanged stretches fold. A fold that would hide a
 * single line shows it instead. No change at all: one fold.
 */
export function diffParts<T extends DiffLine>(lines: T[], context = 3): DiffPart<T>[] {
  const changed = lines.flatMap((l, i) => (l.kind === 'same' ? [] : [i]));
  const near = (i: number) => changed.some((c) => Math.abs(c - i) <= context);
  const keep = lines.map((l, i) => l.kind !== 'same' || near(i));
  const parts: DiffPart<T>[] = [];
  lines.forEach((l, i) => {
    const kind = keep[i] ? 'shown' : 'folded';
    const last = parts.at(-1);
    if (last?.kind === kind) last.lines.push(l);
    else parts.push({ kind, lines: [l] });
  });
  return parts.map((p) => (p.kind === 'folded' && p.lines.length === 1 ? { kind: 'shown' as const, lines: p.lines } : p))
    .reduce<DiffPart<T>[]>((out, p) => {
      const last = out.at(-1);
      if (last?.kind === 'shown' && p.kind === 'shown') last.lines.push(...p.lines);
      else out.push(p);
      return out;
    }, []);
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
