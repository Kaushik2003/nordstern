import * as React from 'react';
import { cn } from '../../lib/cn';

// A state is a mark and a word. The mark differs by shape as well as colour: solid is finished, half is
// waiting on someone, violet is moving, a ring is nothing to do. Only a failure colours the words.
const MARK = {
  neutral: 'border-[1.5px] border-subtle', success: 'bg-ink', info: 'bg-brand-600', danger: 'bg-danger',
  warning: 'border-[1.5px] border-ink bg-[linear-gradient(90deg,var(--color-ink)_50%,transparent_50%)]',
};
export type BadgeTone = keyof typeof MARK;

export function Badge({ className, tone = 'neutral', children, ...props }: React.HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone }) {
  return (
    <span className={cn('inline-flex items-center gap-2 whitespace-nowrap text-[13px] font-medium leading-5', tone === 'danger' ? 'text-danger' : tone === 'neutral' ? 'text-subtle' : 'text-ink', className)} {...props}>
      <span aria-hidden className={cn('size-2 shrink-0 rounded-full', MARK[tone])} />{children}
    </span>
  );
}
