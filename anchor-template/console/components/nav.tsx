'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity, ArrowLeftRight, FileBarChart, Globe2, KeyRound, Landmark, LayoutDashboard, LockKeyhole,
  Scale, ScrollText, Settings, ShieldAlert, SlidersHorizontal, Users, UsersRound, Webhook,
} from 'lucide-react';
import { cn } from '@/lib/cn';

type Item = { href: string; label: string; icon: React.ComponentType<{ className?: string }>; soon?: boolean };
const GROUPS: { title: string; items: Item[] }[] = [
  { title: 'Operations', items: [
    { href: '/overview', label: 'Overview', icon: LayoutDashboard },
    { href: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
    { href: '/reviews', label: 'Withdrawal reviews', icon: Scale },
    { href: '/qr-payments', label: 'QR payments', icon: Globe2 },
    { href: '/customers', label: 'Customers', icon: Users },
    { href: '/activity', label: 'Activity', icon: Activity },
  ] },
  { title: 'Money', items: [
    { href: '/treasury', label: 'Treasury', icon: Landmark },
    { href: '/pricing', label: 'Pricing and limits', icon: SlidersHorizontal },
    { href: '/reports', label: 'Reports', icon: FileBarChart },
  ] },
  { title: 'Compliance', items: [
    { href: '/compliance', label: 'Cases', icon: ShieldAlert },
    { href: '/audit', label: 'Audit log', icon: ScrollText },
  ] },
  { title: 'Setup', items: [
    { href: '/team', label: 'Team', icon: UsersRound },
    { href: '/credentials', label: 'Provider keys', icon: LockKeyhole },
    { href: '/api-keys', label: 'API keys', icon: KeyRound },
    { href: '/webhooks', label: 'Webhooks', icon: Webhook, soon: true },
    { href: '/settings', label: 'Settings', icon: Settings },
  ] },
];

export function Nav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="space-y-5">
      {GROUPS.map((g) => (
        <div key={g.title}>
          <p className="mb-1 px-3 text-[13px] text-white/60">{g.title}</p>
          {g.items.map(({ href, label, icon: Icon, soon }) => {
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link key={href} href={href} onClick={onNavigate} aria-current={active ? 'page' : undefined}
                className={cn('flex h-9 items-center gap-3 rounded-md px-3 text-sm transition-colors duration-150',
                  active ? 'bg-white/12 font-semibold text-white' : 'text-white/80 hover:bg-white/6 hover:text-white')}>
                <Icon className={cn('size-[18px] shrink-0', active ? 'text-brand' : 'text-white/60')} />
                <span className="truncate">{label}</span>
                {soon && <span className="ml-auto text-xs text-white/60">Soon</span>}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
