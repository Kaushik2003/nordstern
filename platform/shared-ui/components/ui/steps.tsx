import * as React from 'react';
import { cn } from '../../lib/cn';

/** Where you are in a set of steps. Styles are `.steps` in styles/theme.css; the customer app has the same ones. */
export const Steps = ({ count, now, names, label, className }: { count: number; now: number; names?: string[]; label: string; className?: string }) => (
  <ol aria-label={label} className={cn('steps', className)}>
    {Array.from({ length: count }, (_, i) => <li key={i} data-done={i < now || undefined} aria-current={i === now ? 'step' : undefined}><span className={names ? undefined : 'sr-only'}>{names?.[i] ?? `Step ${i + 1}`}</span></li>)}
  </ol>
);
