import { Fragment, useMemo, useState } from 'react';
import { cx } from './cx.ts';
import { markdownBlocks, type Inline, type MdBlock } from './markdown.logic.ts';

/** Inline spans. A link is shown as text with its address on hover: nothing in a file navigates. */
const Spans = ({ spans }: { spans: Inline[] }) => (
  <>
    {spans.map((s, i) => s.kind === 'bold' ? <strong key={i} className="font-semibold text-bone">{s.text}</strong>
      : s.kind === 'italic' ? <em key={i}>{s.text}</em>
      : s.kind === 'strike' ? <s key={i}>{s.text}</s>
      : s.kind === 'code' ? <code key={i} className="md-inline-code">{s.text}</code>
      : s.kind === 'link' ? <span key={i} title={s.href} data-href={s.href} className="text-bone underline decoration-line-strong underline-offset-2">{s.text}</span>
      : <Fragment key={i}>{s.text}</Fragment>)}
  </>
);

// `doc`: a SKILL.md, headings sized h1 to h4; otherwise an agent's reply, where a heading is a bold line. A file's
// headings are styled text, not heading elements: they sit inside a screen whose own headings name it.
const HEADING = ['text-xl', 'text-[17px]', 'text-[15px]', 'text-[13px]'];

/** Markdown blocks as React elements. Text only: nothing from the source is rendered as HTML. */
export function Blocks({ blocks, doc }: { blocks: MdBlock[]; doc?: boolean }) {
  return (
    <>
      {blocks.map((b, i) => {
        if (b.kind === 'heading') {
          if (!doc) return <p key={i} className="font-semibold text-bone"><Spans spans={b.text} /></p>;
          return <p key={i} data-heading={b.level} className={cx('font-semibold text-bone', HEADING[b.level - 1] ?? 'text-[13px] text-fog', b.level <= 2 ? 'pt-2' : 'pt-1')}><Spans spans={b.text} /></p>;
        }
        if (b.kind === 'code') return <CodeBlock key={i} text={b.text} lang={b.lang} />;
        if (b.kind === 'rule') return <hr key={i} className="border-line" />;
        if (b.kind === 'quote') return <blockquote key={i} className="space-y-2 border-l-2 border-line-strong pl-3 text-grave"><Blocks blocks={b.blocks} doc={doc} /></blockquote>;
        if (b.kind === 'table') {
          const align = (c: number) => b.align[c] === 'right' ? 'text-right' : b.align[c] === 'center' ? 'text-center' : 'text-left';
          return (
            <div key={i} className="overflow-x-auto">
              <table className="border-collapse text-xs">
                <thead><tr>{b.head.map((c, j) => <th key={j} className={cx('border border-line bg-ink px-2 py-1 font-medium text-bone', align(j))}><Spans spans={c} /></th>)}</tr></thead>
                <tbody>{b.rows.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j} className={cx('border border-line px-2 py-1 align-top', align(j))}><Spans spans={c} /></td>)}</tr>)}</tbody>
              </table>
            </div>
          );
        }
        if (b.kind === 'list') {
          const List = b.ordered ? 'ol' : 'ul';
          return (
            <List key={i} start={b.start} className={cx('space-y-1 pl-5', b.ordered ? 'list-decimal' : 'list-disc')}>
              {b.items.map((it, j) => (
                <li key={j} className={cx(it.task !== undefined && '-ml-5 list-none')} data-task={it.task === undefined ? undefined : it.task ? 'done' : 'open'}>
                  {it.task !== undefined ? <span role="img" aria-label={it.task ? 'done' : 'to do'} className={cx('mr-1.5 inline-block size-3 translate-y-0.5 rounded-[3px] border text-center text-[9px] leading-[10px]', it.task ? 'border-fog bg-fog text-void' : 'border-line-strong')}>{it.task ? '✓' : ''}</span> : null}
                  <Spans spans={it.spans} />
                  {it.sub.length ? <div className="mt-1 space-y-1"><Blocks blocks={it.sub} doc={doc} /></div> : null}
                </li>
              ))}
            </List>
          );
        }
        return <p key={i}>{b.lines.map((l, j) => <Fragment key={j}>{j ? (doc ? ' ' : <br />) : null}<Spans spans={l} /></Fragment>)}</p>;
      })}
    </>
  );
}

/** A fenced block: mono 12/18 on the canvas, its language named, Copy on hover or focus. */
function CodeBlock({ text, lang }: { text: string; lang?: string | undefined }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }, () => {});
  };
  return (
    <div className="md-code" data-lang={lang}>
      {lang ? <span className="md-code-lang" aria-hidden>{lang}</span> : null}
      <pre className="selectable">{text}</pre>
      <button type="button" className="md-copy no-drag" onClick={copy} aria-label="Copy code" data-copied={copied || undefined}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

/** An agent's reply as Markdown: paragraphs, headings, lists, code. Text only: no HTML from the reply is rendered. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks = useMemo(() => markdownBlocks(text), [text]);
  return <div className={cx('space-y-2', className)}><Blocks blocks={blocks} /></div>;
}
