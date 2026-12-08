import { Fragment } from 'react';
import { cx } from './cx.ts';
import { markdownBlocks, type Inline } from './markdown.logic.ts';

const Spans = ({ spans }: { spans: Inline[] }) => (
  <>
    {spans.map((s, i) => s.kind === 'bold' ? <strong key={i} className="font-semibold text-bone">{s.text}</strong>
      : s.kind === 'italic' ? <em key={i}>{s.text}</em>
      : s.kind === 'code' ? <code key={i} className="rounded bg-ink px-1 font-mono text-[0.92em] text-bone">{s.text}</code>
      : <Fragment key={i}>{s.text}</Fragment>)}
  </>
);

/** An agent's reply as Markdown: paragraphs, headings, lists, code. Text only: no HTML from the reply is rendered. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cx('space-y-2', className)}>
      {markdownBlocks(text).map((b, i) => {
        if (b.kind === 'heading') return <p key={i} className="font-semibold text-bone"><Spans spans={b.text} /></p>;
        if (b.kind === 'code') return <pre key={i} className="overflow-auto rounded-lg bg-ink px-2 py-1 font-mono text-xs">{b.text}</pre>;
        if (b.kind === 'list') {
          const List = b.ordered ? 'ol' : 'ul';
          return <List key={i} className={cx('space-y-1 pl-5', b.ordered ? 'list-decimal' : 'list-disc')}>{b.items.map((it, j) => <li key={j}><Spans spans={it} /></li>)}</List>;
        }
        return <p key={i}>{b.lines.map((l, j) => <Fragment key={j}>{j ? <br /> : null}<Spans spans={l} /></Fragment>)}</p>;
      })}
    </div>
  );
}
