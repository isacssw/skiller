import type { TextareaHTMLAttributes } from 'react';
import { cx } from './cx.ts';
import { FIELD } from './field.ts';

/** A multi-line field with the same look as Input. */
export function TextArea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx(FIELD, 'h-auto resize-y py-2 leading-snug', className)} {...rest} />;
}
