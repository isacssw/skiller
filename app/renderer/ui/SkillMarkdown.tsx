import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from './cx.ts';
import { Icon, type IconName } from './Icon.tsx';
import { Blocks } from './Markdown.tsx';
import { skillDocument, type Frontmatter } from './markdown.logic.ts';

export type MdView = 'rendered' | 'raw';

// Raw or Rendered, the same for every SKILL.md shown, kept for this session and the next (when storage works).
const KEY = 'skiller.skillMdView';
let view: MdView = (() => { try { return localStorage.getItem(KEY) === 'raw' ? 'raw' : 'rendered'; } catch { return 'rendered'; } })();
const keep = (v: MdView) => { view = v; try { localStorage.setItem(KEY, v); } catch { /* storage off: this session only */ } };

/** A pair of icon buttons, one lit (a radio group): each names itself to screen readers and on hover. */
export function IconToggle<T extends string>({ label, value, options, onChange, className }: {
  label: string; value: T; options: { value: T; label: string; icon: IconName }[]; onChange: (v: T) => void; className?: string;
}) {
  const onKey = (e: KeyboardEvent) => {
    const i = options.findIndex((o) => o.value === value);
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    const o = options[(i + step + options.length) % options.length];
    if (!step || !o) return;
    e.preventDefault();
    onChange(o.value);
    (e.currentTarget.querySelector(`[data-value="${o.value}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKey} className={cx('no-drag inline-flex h-7 items-center rounded-lg border border-line bg-void p-0.5', className)}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} aria-label={o.label} title={o.label} data-value={o.value}
          tabIndex={o.value === value ? 0 : -1} onClick={() => onChange(o.value)}
          className={cx('grid h-full w-7 place-items-center rounded-md', o.value === value ? 'bg-ink-hot text-bone' : 'text-grave hover:text-bone')}>
          <Icon name={o.icon} className="size-3.5" />
        </button>
      ))}
    </div>
  );
}

const VIEWS: { value: MdView; label: string; icon: IconName }[] = [{ value: 'rendered', label: 'Rendered', icon: 'eye' }, { value: 'raw', label: 'Raw', icon: 'code' }];

/** The frontmatter as a small key/value card: name, description, then the rest in file order. */
function FrontmatterCard({ fields: all, skip = [] }: { fields: Frontmatter; skip?: readonly string[] }) {
  const fields = all.filter((f) => !skip.includes(f.key));
  if (fields.length === 0) return null;
  return (
    <dl data-testid="frontmatter" className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg border border-line bg-ink px-3 py-2 text-xs">
      {fields.map((f) => (
        <div key={f.key} className="contents">
          <dt className="text-grave">{f.key}</dt>
          <dd className="break-words whitespace-pre-wrap text-bone">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A SKILL.md rendered: the frontmatter card, then the Markdown body. Text only: no HTML from the file is rendered. */
export function MarkdownDocument({ text, label, className, skip }: { text: string; label?: string; className?: string; skip?: readonly string[] }) {
  const doc = useMemo(() => skillDocument(text), [text]);
  return (
    <div aria-label={label} data-view="rendered" className={cx('selectable space-y-3 overflow-auto rounded-xl border border-line p-3 text-[13px] leading-6 text-fog', className)}>
      {doc.frontmatter ? <FrontmatterCard fields={doc.frontmatter} skip={skip} /> : null}
      <Blocks blocks={doc.blocks} doc />
    </div>
  );
}

/**
 * A whole SKILL.md with a Raw / Rendered toggle (Rendered first). `label` names the viewer (`SKILL.md` by default);
 * `header` sits left of the toggle; `className` sizes the box (a max height).
 */
export function SkillMarkdown({ text, label = 'SKILL.md', header, className, skip }: {
  text: string; label?: string; header?: ReactNode; className?: string;
  /** Frontmatter keys the rendered card leaves out, because the page already shows them (the drawer's name and description). */
  skip?: readonly string[];
}) {
  const [mode, setMode] = useState<MdView>(view);
  const change = (v: MdView) => { keep(v); setMode(v); };
  return (
    // The Rendered / Raw toggle shows on hover or focus: the file is what you came to read.
    <div className="group/md">
      <div className="mb-2 flex items-center gap-2">
        {header}
        <IconToggle label="View" value={mode} options={VIEWS} onChange={change} className="ml-auto opacity-0 transition-opacity duration-150 group-hover/md:opacity-100 focus-within:opacity-100" />
      </div>
      {mode === 'rendered' ? <MarkdownDocument text={text} label={label} className={className} {...(skip ? { skip } : {})} /> : (
        <pre aria-label={label} data-view="raw" className={cx('selectable overflow-auto rounded-xl border border-line p-3 font-mono text-[11px] leading-5 whitespace-pre-wrap text-fog', className)}>{text}</pre>
      )}
    </div>
  );
}
