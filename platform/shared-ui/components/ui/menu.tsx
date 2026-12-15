'use client';

// shadcn/ui dropdown menu on Radix, in NordStern colours. Arrow keys, type-ahead and Escape work.

import * as React from 'react';
import * as Primitive from '@radix-ui/react-dropdown-menu';
import { cn } from '../../lib/cn';

export const Menu = Primitive.Root;
/** Wraps the button that opens the menu. Give an icon-only button an aria-label. */
export const MenuTrigger = ({ children }: { children: React.ReactElement }) => <Primitive.Trigger asChild>{children}</Primitive.Trigger>;

export const MenuContent = ({ className, align = 'end', ...p }: React.ComponentProps<typeof Primitive.Content>) => (
  <Primitive.Portal>
    <Primitive.Content align={align} sideOffset={6} collisionPadding={12}
      className={cn('z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-48 origin-(--radix-dropdown-menu-content-transform-origin) overflow-y-auto rounded-md border border-line bg-canvas p-1 text-ink shadow-[0_18px_40px_-18px_rgb(19_46_42/.35)] animate-[pop-in_.14s_var(--ease-out-expo)]', className)} {...p} />
  </Primitive.Portal>
);

export const MenuItem = ({ className, danger, ...p }: React.ComponentProps<typeof Primitive.Item> & { danger?: boolean }) => (
  <Primitive.Item className={cn('flex min-h-9 cursor-pointer select-none items-center gap-2.5 rounded-md px-2.5 text-sm outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-45 data-[highlighted]:bg-surface max-sm:min-h-11 [&_svg]:size-4 [&_svg]:shrink-0',
    danger ? 'text-danger data-[highlighted]:bg-danger-bg' : '[&_svg]:text-subtle', className)} {...p} />
);

export const MenuLabel = ({ className, ...p }: React.ComponentProps<typeof Primitive.Label>) => <Primitive.Label className={cn('px-2.5 py-1.5 text-[13px] text-subtle', className)} {...p} />;
export const MenuSeparator = ({ className, ...p }: React.ComponentProps<typeof Primitive.Separator>) => <Primitive.Separator className={cn('-mx-1 my-1 h-px bg-line', className)} {...p} />;
