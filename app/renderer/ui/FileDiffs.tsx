import { useState } from 'react';
import type { FileDiff } from '../../../src/engine/types.ts';
import { cx } from './cx.ts';
import { diffCount, diffLines, diffParts, type DiffLine } from './diff.logic.ts';
import { IconToggle, MarkdownDocument } from './SkillMarkdown.tsx';
import { Eyebrow } from './Tile.tsx';

/**
 * A line diff per changed file (team versions, suggestions, updates). Binary files say so; unchanged files are left out.
 * `fold`: only the changes and a few lines around them, long lines wrapped, unchanged stretches folded until opened.
 */
export function FileDiffs({ diffs, label, empty, fold }: { diffs: FileDiff[]; label: string; empty?: string; fold?: boolean }) {
  if (diffs.length === 0) return <p className="text-sm text-fog" data-testid="diff-empty">{empty ?? 'No file changed.'}</p>;
  return (
    <div className="space-y-3" aria-label={label}>
      {diffs.map((d) => <OneDiff key={d.path} diff={d} fold={fold} />)}
    </div>
  );
}

const DIFF_VIEWS = [{ value: 'diff' as const, label: 'Diff', icon: 'code' as const }, { value: 'rendered' as const, label: 'Rendered', icon: 'eye' as const }];

/** One file's diff. A Markdown file that is still there can also be read rendered, as it will be after the change. */
function OneDiff({ diff: d, fold }: { diff: FileDiff; fold?: boolean }) {
  const [view, setView] = useState<'diff' | 'rendered'>('diff');
  const lines = d.binary ? [] : diffLines(d.before ?? '', d.after ?? '');
  const n = diffCount(lines);
  const readable = !d.binary && d.after !== null && d.after !== undefined && /\.md$/i.test(d.path);
  return (
    <div data-testid="file-diff" data-path={d.path}>
      <div className="mb-2 flex items-center gap-2">
        <Eyebrow className="mb-0">{d.path} · {d.change}{fold && !d.binary ? <span className="text-grave"> · +{n.added} −{n.removed}</span> : null}</Eyebrow>
        {readable ? <IconToggle label="Diff or rendered" value={view} options={DIFF_VIEWS} onChange={setView} className="ml-auto" /> : null}
      </div>
      {d.binary ? <p className="text-xs text-fog">A binary file: Skiller doesn't show its bytes.</p>
        : readable && view === 'rendered' ? <MarkdownDocument text={d.after ?? ''} label={`${d.path} rendered`} className="max-h-[360px]" />
        : fold ? <Folded lines={lines} /> : (
          <pre className="selectable max-h-[360px] overflow-auto rounded-xl border border-line bg-void p-3 font-mono text-[11px] leading-5">
            {lines.map((l, i) => <Line key={i} line={l} />)}
          </pre>
        )}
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
    <div className="selectable overflow-hidden rounded-xl border border-line bg-void py-2 font-mono text-[12px] leading-5" data-testid="diff-folded">
      {diffParts(lines).map((p, i) => (p.kind === 'shown' || open.has(i) ? (
        <div key={i} className="px-3">{p.lines.map((l, j) => <Line key={j} line={l} wrap />)}</div>
      ) : (
        <button key={i} type="button" onClick={() => setOpen(new Set(open).add(i))} className="no-drag my-1 block w-full border-y border-line bg-panel px-3 py-1 first:-mt-2 first:border-t-0 last:-mb-2 last:border-b-0 text-left font-sans text-xs text-grave hover:text-bone" data-testid="diff-fold">
          {p.lines.length} unchanged lines
        </button>
      )))}
    </div>
  );
}
