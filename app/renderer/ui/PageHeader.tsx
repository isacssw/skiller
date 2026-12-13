import type { ReactNode } from 'react';

/**
 * A screen's title row. The row is a window drag area; controls inside it opt out with `no-drag`. Going back is the view
 * bar's job (App.tsx), never a small link here: a link in this drag area is hard to hit. `wrap`: when space
 * runs short the controls wrap onto more rows, and the title keeps at least 16rem, instead of the title being crushed.
 */
export function PageHeader({ title, summary, children, wrap }: { title: string; summary: ReactNode; children?: ReactNode; wrap?: boolean }) {
  return (
    <header className={`drag flex items-end justify-between gap-x-6 gap-y-3 px-8 pt-12 pb-6${wrap ? ' flex-wrap' : ''}`}>
      <div className={wrap ? 'min-w-64' : 'min-w-0'}>
        <h1 className="text-[20px] leading-7 font-semibold tracking-[-0.01em] text-bone">{title}</h1>
        {summary}
      </div>
      {children ? <div className={wrap ? 'flex shrink-0 flex-wrap items-center justify-end gap-2' : 'flex shrink-0 items-center gap-2'}>{children}</div> : null}
    </header>
  );
}
