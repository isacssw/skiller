import { memo, useMemo, useState } from 'react';
import type { FileDiff } from '../../../src/engine/types.ts';
import { diffCount, diffLines, diffParts, numbered, type DiffLine } from './diff.logic.ts';
import { IconToggle, MarkdownDocument } from './SkillMarkdown.tsx';
import { Eyebrow } from './Tile.tsx';

/**
 * A line diff per changed file (team versions, suggestions, updates). Binary files say so; unchanged files are left out.
 * `fold`: only the changes and a few lines around them, long lines wrapped, unchanged stretches folded until opened.
 */
export const FileDiffs = memo(function FileDiffs({ diffs, label, empty, fold }: { diffs: FileDiff[]; label: string; empty?: string; fold?: boolean }) {
  if (diffs.length === 0) return <p className="text-sm text-fog" data-testid="diff-empty">{empty ?? 'No file changed.'}</p>;
  return (
    <div className="space-y-3" aria-label={label}>
      {diffs.map((d) => <OneDiff key={d.path} diff={d} fold={fold} />)}
    </div>
  );
});

const DIFF_VIEWS = [{ value: 'diff' as const, label: 'Diff', icon: 'code' as const }, { value: 'rendered' as const, label: 'Rendered', icon: 'eye' as const }];

/** One file's diff. A Markdown file that is still there can also be read rendered, as it will be after the change. */
const OneDiff = memo(function OneDiff({ diff: d, fold }: { diff: FileDiff; fold?: boolean }) {
  const [view, setView] = useState<'diff' | 'rendered'>('diff');
  const lines = useMemo(() => (d.binary ? [] : diffLines(d.before ?? '', d.after ?? '')), [d.binary, d.before, d.after]);
  const numberedLines = useMemo(() => numbered(lines), [lines]);
  const n = useMemo(() => diffCount(lines), [lines]);
  const readable = !d.binary && d.after !== null && d.after !== undefined && /\.md$/i.test(d.path);
  return (
    <div data-testid="file-diff" data-path={d.path}>
      <div className="mb-2 flex items-center gap-2">
        <Eyebrow className="mb-0">{d.path} · {d.change}{fold && !d.binary ? <span className="text-grave"> · +{n.added} −{n.removed}</span> : null}</Eyebrow>
        {readable ? <IconToggle label="Diff or rendered" value={view} options={DIFF_VIEWS} onChange={setView} className="ml-auto" /> : null}
      </div>
      {d.binary ? <p className="text-xs text-fog">A binary file: Skiller doesn't show its bytes.</p>
        : readable && view === 'rendered' ? <MarkdownDocument text={d.after ?? ''} label={`${d.path} rendered`} className="max-h-[360px]" />
        : (
          <div className="diff-box">
            {fold ? <Folded lines={numberedLines} /> : (
              <pre className="selectable max-h-[360px] overflow-auto rounded-lg border border-line bg-void py-2 font-mono text-[12px] leading-[18px]">
                {numberedLines.map((l, i) => <Line key={i} line={l} />)}
              </pre>
            )}
            {d.after ? <CopyButton text={d.after} /> : null}
          </div>
        )}
    </div>
  );
});

/** Copies the file as it will be: shown on hover over its diff. */
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => { navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }, () => {}); };
  return <button type="button" className="md-copy no-drag" onClick={copy} aria-label="Copy the new file" data-copied={copied || undefined}>{copied ? 'Copied' : 'Copy'}</button>;
}

/** One line: its number in the file, + or −, the text wrapped under itself, tinted by what changed. */
function Line({ line: l }: { line: DiffLine & { n: number } }) {
  return (
    <div className="diff-line pr-3" data-kind={l.kind}>
      <span className="diff-num" aria-hidden>{l.n}</span>
      <span className="diff-sign" aria-hidden>{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
      <span className="diff-text">{l.text || ' '}</span>
    </div>
  );
}

function Folded({ lines }: { lines: (DiffLine & { n: number })[] }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const parts = useMemo(() => diffParts(lines), [lines]);
  return (
    <div className="selectable overflow-hidden rounded-lg border border-line bg-void py-1 font-mono text-[12px] leading-[18px]" data-testid="diff-folded">
      {parts.map((p, i) => (p.kind === 'shown' || open.has(i) ? (
        <div key={i}>{p.lines.map((l, j) => <Line key={j} line={l} />)}</div>
      ) : (
        <button key={i} type="button" onClick={() => setOpen(new Set(open).add(i))} className="no-drag my-1 flex w-full items-center gap-2 border-y border-line bg-panel px-3 py-1 first:-mt-1 first:border-t-0 last:-mb-1 last:border-b-0 text-left font-sans text-xs text-grave hover:text-bone" data-testid="diff-fold">
          <span aria-hidden>⋯</span>{p.lines.length} unchanged lines
        </button>
      )))}
    </div>
  );
}
