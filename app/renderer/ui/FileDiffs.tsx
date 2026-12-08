import { useState } from 'react';
import type { FileDiff } from '../../../src/engine/types.ts';
import { cx } from './cx.ts';
import { diffCount, diffLines, diffParts, type DiffLine } from './diff.logic.ts';
import { Eyebrow } from './Tile.tsx';

/**
 * A line diff per changed file (team versions, suggestions, updates). Binary files say so; unchanged files are left out.
 * `fold`: only the changes and a few lines around them, long lines wrapped, unchanged stretches folded until opened.
 */
export function FileDiffs({ diffs, label, empty, fold }: { diffs: FileDiff[]; label: string; empty?: string; fold?: boolean }) {
  if (diffs.length === 0) return <p className="text-sm text-fog" data-testid="diff-empty">{empty ?? 'No file changed.'}</p>;
  return (
    <div className="space-y-3" aria-label={label}>
      {diffs.map((d) => {
        const lines = d.binary ? [] : diffLines(d.before ?? '', d.after ?? '');
        const n = diffCount(lines);
        return (
          <div key={d.path} data-testid="file-diff" data-path={d.path}>
            <Eyebrow>{d.path} · {d.change}{fold && !d.binary ? <span className="text-grave"> · +{n.added} −{n.removed}</span> : null}</Eyebrow>
            {d.binary ? <p className="text-xs text-fog">A binary file: Skiller doesn't show its bytes.</p> : fold ? <Folded lines={lines} /> : (
              <pre className="selectable max-h-[360px] overflow-auto rounded-xl border border-line bg-void p-3 font-mono text-[11px] leading-5">
                {lines.map((l, i) => <Line key={i} line={l} />)}
              </pre>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Line({ line: l, wrap }: { line: DiffLine; wrap?: boolean }) {
  return (
    <div className={cx('min-h-5', wrap && 'pl-[2ch] -indent-[2ch] break-words whitespace-pre-wrap', l.kind === 'add' ? 'bg-up/10 text-bone' : l.kind === 'del' ? 'bg-blood/10 text-blood-hot' : 'text-grave')}>
      {l.kind === 'add' ? '+ ' : l.kind === 'del' ? '- ' : '  '}{l.text}
    </div>
  );
}

function Folded({ lines }: { lines: DiffLine[] }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  return (
    <div className="selectable rounded-xl border border-line bg-void py-2 font-mono text-[12px] leading-5" data-testid="diff-folded">
      {diffParts(lines).map((p, i) => (p.kind === 'shown' || open.has(i) ? (
        <div key={i} className="px-3">{p.lines.map((l, j) => <Line key={j} line={l} wrap />)}</div>
      ) : (
        <button key={i} type="button" onClick={() => setOpen(new Set(open).add(i))} className="no-drag my-1 block w-full border-y border-line bg-panel px-3 py-1 text-left font-sans text-xs text-grave hover:text-bone" data-testid="diff-fold">
          {p.lines.length} unchanged lines
        </button>
      )))}
    </div>
  );
}
