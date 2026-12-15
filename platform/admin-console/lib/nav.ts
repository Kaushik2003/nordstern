import type { LucideIcon } from 'lucide-react';
import {
  Activity, BadgeIndianRupee, Bell, Building2, FileText, Gauge, Inbox, KeyRound,
  LayoutDashboard, ListChecks, ScrollText, Server, ShieldAlert, Users, Wallet,
} from 'lucide-react';

/** `planned` pages have no data behind them yet. They say so, in the menu and on the page. */
export interface NavItem { href: string; label: string; icon: LucideIcon; planned?: boolean }

export const navSections: { title: string; items: NavItem[] }[] = [
  { title: 'Review', items: [
    { href: '/', label: 'Overview', icon: LayoutDashboard },
    { href: '/applications', label: 'Applications', icon: Inbox },
    { href: '/audit', label: 'Audit log', icon: ScrollText },
  ] },
  { title: 'Anchors', items: [
    { href: '/anchors', label: 'All anchors', icon: Server },
    { href: '/provisioning', label: 'Setup runs', icon: ListChecks },
    { href: '/credentials', label: 'Credentials', icon: KeyRound },
  ] },
  { title: 'People', items: [
    { href: '/organizations', label: 'Organisations', icon: Building2 },
    { href: '/users', label: 'Operators', icon: Users },
    { href: '/customers', label: 'Customers', icon: Wallet },
  ] },
  { title: 'Planned', items: [
    { href: '/health', label: 'Anchor health', icon: Gauge, planned: true },
    { href: '/alerts', label: 'Reconciliation', icon: ShieldAlert, planned: true },
    { href: '/compliance', label: 'Compliance', icon: FileText, planned: true },
    { href: '/infrastructure', label: 'Infrastructure', icon: Activity, planned: true },
    { href: '/notifications', label: 'Notifications', icon: Bell, planned: true },
    { href: '/billing', label: 'Billing', icon: BadgeIndianRupee, planned: true },
  ] },
];
