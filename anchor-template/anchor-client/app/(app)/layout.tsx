'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowDownToLine, ArrowUpFromLine, Globe2, Home, LifeBuoy, ReceiptText } from 'lucide-react';
import { useCustomer } from '@/components/customer-context';
import { useBrand } from '@/components/brand-context';
import { BrandMark } from '@/components/brand-mark';
import { Badge, Skeleton } from '@/components/ui';
import { ProvisionedByNordStern } from '@/components/ecosystem';
import { Avatar } from '@/components/avatar';

const NAV = [
  { href: '/home', label: 'Home', icon: Home },
  { href: '/buy', label: 'Buy', icon: ArrowDownToLine },
  { href: '/sell', label: 'Sell', icon: ArrowUpFromLine },
  { href: '/pay', label: 'Pay abroad', icon: Globe2 },
  { href: '/transactions', label: 'Activity', icon: ReceiptText },
];

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { customer, loading } = useCustomer();
  const brand = useBrand();
  // From the anchor's real network at runtime: a mainnet anchor must never say "Testnet".
  const isMainnet = brand.network === 'mainnet';
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => { if (!loading && !customer) router.replace('/login'); }, [customer, loading, router]);

  const current = (href: string) => (pathname === href || pathname.startsWith(`${href}/`) ? 'page' as const : undefined);
  const ready = !loading && !!customer;

  return (
    <div className="account-shell">
      <header className="topbar">
        <div className="bar-inner">
          <Link className="tenant" href="/home"><BrandMark size={30} /><span>{brand.name}</span></Link>
          <nav aria-label="Main">
            {NAV.map(({ href, label }) => <Link key={href} href={href} aria-current={current(href)}>{label}</Link>)}
          </nav>
          <div className="utilities">
            <Badge tone={isMainnet ? 'success' : 'neutral'}>{isMainnet ? 'Mainnet' : 'Testnet'}</Badge>
            <Link href="/support" aria-label="Support" aria-current={current('/support')}><LifeBuoy size={19} /></Link>
            <Link href="/profile" aria-label="Profile" aria-current={current('/profile')}>{customer ? <Avatar customer={customer} size="sm" /> : <Skeleton className="size-8 !rounded-full" />}</Link>
          </div>
        </div>
      </header>

      <main id="main">
        {!isMainnet && <p className="network-note">Test network. Assets have no value, and bank transfers and payouts are simulated.</p>}
        {ready ? children : (
          <div role="status" aria-label="Loading your account">
            <Skeleton className="h-9 w-48" /><Skeleton className="mt-6 h-40 w-full" /><Skeleton className="mt-4 h-40 w-full" />
          </div>
        )}
      </main>

      <footer><ProvisionedByNordStern /></footer>

      <nav className="tabbar" aria-label="Main">
        {NAV.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} aria-current={current(href)}><Icon size={21} aria-hidden />{label}</Link>
        ))}
      </nav>
    </div>
  );
}
