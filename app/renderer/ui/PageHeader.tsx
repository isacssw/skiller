import type { ReactNode } from 'react';

/**
 * A screen's title row. The row is a window drag area; controls inside it opt out with `no-drag`. `wrap`: when space
 * runs short the controls wrap onto more rows, and the title keeps at least 16rem, instead of the title being crushed.
 */
export function PageHeader({ title, summary, back, children, wrap }: { title: string; summary: ReactNode; back?: { label: string; onClick: () => void }; children?: ReactNode; wrap?: boolean }) {
  return (
    <header className="drag flex items-end justify-between gap-6 px-8 pt-12 pb-6">
      <div className={wrap ? 'min-w-64' : 'min-w-0'}>
        {back ? <button type="button" onClick={back.onClick} className="no-drag -ml-1 mb-1 rounded-md px-1 text-[13px] text-grave hover:text-bone">← {back.label}</button> : null}
        <h1 className="text-2xl font-semibold tracking-tight text-bone">{title}</h1>
        {summary}
      </div>
      {children ? <div className={wrap ? 'flex min-w-0 shrink-[100] flex-wrap items-center justify-end gap-2' : 'flex shrink-0 items-center gap-2'}>{children}</div> : null}
    </header>
  );
}
