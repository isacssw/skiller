import type { InputHTMLAttributes } from 'react';
import { cx } from './cx.ts';
import { FIELD } from './field.ts';

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(FIELD, className)} {...rest} />;
}
