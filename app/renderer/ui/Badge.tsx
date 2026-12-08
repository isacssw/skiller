import { cx } from './cx.ts';

const TONE = {
  blood: 'bg-blood-soft text-blood-hot',
  handle: 'bg-ink text-fog',
  outline: 'border border-line text-grave',
} as const;

/** A short status chip, quiet: a tinted pill in small lowercase. */
export function Badge({ tone, children, title }: { tone: keyof typeof TONE; children: string; title?: string }) {
  return <span title={title} className={cx('inline-block rounded-md px-1.5 text-[11px] leading-[18px] font-medium whitespace-nowrap lowercase', TONE[tone])}>{children}</span>;
}
