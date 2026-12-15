'use client';

// shadcn/ui tooltip on Radix, in NordStern colours. Opens on hover and on keyboard focus.

import * as React from 'react';
import * as Primitive from '@radix-ui/react-tooltip';
import { cn } from '../../lib/cn';

/** Extra detail for one element. Wrap something focusable; anything people must know belongs on the page instead. */
export function Tooltip({ content, side = 'top', className, children }: { content: React.ReactNode; side?: 'top' | 'right' | 'bottom' | 'left'; className?: string; children: React.ReactElement }) {
  // A native modal <dialog> covers the rest of the page, so a tooltip opened inside one has to live in it.
  const [host, setHost] = React.useState<HTMLElement | null>(null);
  const trigger = React.useCallback((el: HTMLButtonElement | null) => { if (el) setHost(el.closest('dialog')); }, []);
  if (content == null || content === '') return children;
  return (
    <Primitive.Provider delayDuration={250}>
      <Primitive.Root>
        <Primitive.Trigger asChild ref={trigger}>{children}</Primitive.Trigger>
        <Primitive.Portal container={host ?? undefined}>
          <Primitive.Content side={side} sideOffset={6} collisionPadding={12}
            className={cn('z-50 max-w-[min(340px,calc(100vw-24px))] break-words rounded-lg bg-noir px-3 py-2 text-[13px] leading-snug text-white shadow-[0_10px_28px_-12px_rgb(19_46_42/.5)] animate-[pop-in_.14s_var(--ease-out-expo)]', className)}>
            {content}
            <Primitive.Arrow className="fill-noir" width={10} height={5} />
          </Primitive.Content>
        </Primitive.Portal>
      </Primitive.Root>
    </Primitive.Provider>
  );
}
