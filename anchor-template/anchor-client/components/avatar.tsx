'use client';

// Profile pictures: eight classical busts in the same dots as the statue on the landing page.
// The files come from packages/design-system/avatars (see docs/design/ART.md).

import { cn } from '@/lib/cn';

/** The stored value is the key, so this list can be reordered without changing anyone's picture. */
export const AVATARS = {
  curls: 'Young man with curls', helen: 'Woman with tied hair', elder: 'Bearded philosopher', braid: 'Woman with a braided crown',
  athena: 'Goddess in a helmet', laurel: 'Youth with a laurel wreath', veil: 'Veiled woman', senator: 'Roman statesman',
} as const;
export type AvatarKey = keyof typeof AVATARS;
const KEYS = Object.keys(AVATARS) as AvatarKey[];

// Small, stable string hash (FNV-1a), so a customer keeps the same default on every device.
function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

type AvatarCustomer = { id?: string; email?: string | null; preferences?: Record<string, unknown> | null };

/** The picture they chose, or a default from their id. Emoji saved by older versions fall back to the default. */
export function avatarKey(customer: AvatarCustomer): AvatarKey {
  const picked = customer.preferences?.avatar;
  if (typeof picked === 'string' && Object.hasOwn(AVATARS, picked)) return picked as AvatarKey;
  return KEYS[hash(customer.id || customer.email || 'guest') % KEYS.length];
}

// `s` is 64 dots across, `l` is 128. Each is shown at half that, so a dot is one pixel on a sharp screen.
const Bust = ({ name, large, className }: { name: AvatarKey; large?: boolean; className?: string }) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src={`/art/avatars/${name}-${large ? 'l' : 's'}.png`} alt="" width={large ? 64 : 32} height={large ? 64 : 32} draggable={false} className={cn('block shrink-0 select-none rounded-full bg-paper', className)} />
);

export function Avatar({ customer, size = 'sm', className }: { customer: AvatarCustomer; size?: 'sm' | 'lg'; className?: string }) {
  return <Bust name={avatarKey(customer)} large={size === 'lg'} className={cn(size === 'lg' ? 'size-16' : 'size-8', 'ring-1 ring-line-strong', className)} />;
}

/** Grid of every portrait. The chosen one has the ring. */
export function AvatarPicker({ value, onPick }: { value: AvatarKey; onPick: (key: AvatarKey) => void }) {
  return (
    <div role="group" aria-label="Profile picture" className="grid w-fit grid-cols-4 gap-3 sm:grid-cols-8">
      {KEYS.map((key) => (
        <button key={key} type="button" onClick={() => onPick(key)} aria-label={AVATARS[key]} aria-pressed={value === key}
          className={cn('rounded-full transition-[box-shadow,transform] duration-200 active:scale-95', value === key ? 'ring-2 ring-brand-700 ring-offset-2 ring-offset-paper' : 'ring-1 ring-line-strong hover:ring-ink')}>
          <Bust name={key} large className="size-16" />
        </button>
      ))}
    </div>
  );
}
