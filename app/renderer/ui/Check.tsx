import type { ReactNode } from 'react';

/** A labelled checkbox. The label is the accessible name. */
export function Check({ checked, onChange, disabled, title, children }: {
  checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; title?: string; children: ReactNode;
}) {
  return (
    <label title={title} className={`no-drag flex items-center gap-2 text-sm font-medium ${disabled ? 'cursor-not-allowed text-grave' : 'cursor-pointer text-fog hover:text-bone'}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-bone disabled:cursor-not-allowed" />
      {children}
    </label>
  );
}
