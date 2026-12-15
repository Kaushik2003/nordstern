'use client';

// shadcn/ui toast (sonner), in NordStern colours. For confirming something that already worked.
// Errors someone must act on stay on the page in a Notice. Toasts sit under an open Dialog, so close it first.

import { CircleAlert, CircleCheck } from 'lucide-react';
import { Toaster as Sonner, toast } from 'sonner';

export { toast };

/** Render once per app, in the root layout. */
export const Toaster = () => (
  <Sonner theme="light" position="bottom-right" duration={5000}
    icons={{ success: <CircleCheck className="size-[18px] text-success" aria-hidden />, error: <CircleAlert className="size-[18px] text-danger" aria-hidden /> }}
    style={{ '--normal-bg': 'var(--color-canvas)', '--normal-text': 'var(--color-ink)', '--normal-border': 'var(--color-line-strong)', '--border-radius': '11px' } as React.CSSProperties}
    toastOptions={{ style: { fontFamily: 'var(--font-sans)', fontSize: 14, boxShadow: '0 18px 40px -18px rgb(0 0 0 / .35)' }, classNames: { description: '!text-subtle' } }} />
);

/** Copies text and says so. `what` starts the sentence: "Customer address". */
export async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
  } catch {
    toast.error(`We could not copy it. Select and copy it yourself: ${text}`, { duration: 20000 });
  }
}
