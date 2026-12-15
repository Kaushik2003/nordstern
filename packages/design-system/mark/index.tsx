// Copied into each app by packages/design-system/sync.mjs. Edit the original in packages/design-system/mark.

/**
 * Stands in for an anchor's logo until it uploads one: the first letter of its name on a block drawn
 * like the landing page's isometric map. Say the name in words beside it.
 */
export function InitialMark({ name, size = 34, className }: { name: string; size?: number; className?: string }) {
  return (
    <svg aria-hidden className={className} width={size} height={size} viewBox="-22 -34 44 44" stroke="#45278f" strokeWidth="1.2" strokeLinejoin="round" style={{ flex: 'none' }}>
      <path d="M-17-3.2l24 11v-24l-24-11Z" fill="#fffefb" />
      <path d="M7 7.8l10-4.6v-24l-10 4.6Z" fill="#6b46d1" />
      <path d="M-17-27.2l10-4.6 24 11-10 4.6Z" fill="#c9bff7" />
      <text transform="matrix(1 .46 0 1 -17 -3.2)" x="12" y="-5.6" textAnchor="middle" fontSize="18" fontWeight="700" fill="#45278f" stroke="none">{Array.from(name.trim())[0]?.toUpperCase()}</text>
    </svg>
  );
}
