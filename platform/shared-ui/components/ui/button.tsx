import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/cn';

export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-semibold transition-colors duration-150 disabled:pointer-events-none disabled:opacity-45',
  {
    variants: {
      variant: {
        default: 'bg-action text-white hover:bg-action-hover',
        outline: 'border border-line-strong bg-canvas text-ink hover:bg-surface',
        ghost: 'text-subtle hover:bg-surface hover:text-ink',
        destructive: 'bg-danger text-white hover:brightness-90',
      },
      size: { default: 'h-10 px-4', sm: 'h-9 px-3', icon: 'size-9' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  /** Shows a spinner and blocks a second click. */
  busy?: boolean;
}

/** A link that looks like a button. Use for navigation; `Button` is for actions. */
export const ButtonLink = ({ className, variant, size, ...p }: React.AnchorHTMLAttributes<HTMLAnchorElement> & VariantProps<typeof buttonVariants>) => <a className={cn(buttonVariants({ variant, size, className }))} {...p} />;

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, busy, disabled, type = 'button', children, ...props }, ref) => (
    <button ref={ref} type={type} disabled={disabled || busy} aria-busy={busy || undefined} className={cn(buttonVariants({ variant, size, className }))} {...props}>
      {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{children}
    </button>
  ),
);
Button.displayName = 'Button';
