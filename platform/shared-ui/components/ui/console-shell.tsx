'use client';

import { useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LogOut, Menu, X, type LucideIcon } from 'lucide-react';
import { cn } from '../../lib/cn';
import { blueprint, Scene } from '../iso';
import { Button } from './button';
import { Badge } from './badge';

export interface ShellNavItem { href: string; label: string; icon: LucideIcon; note?: string }
export interface ShellNavSection { title?: string; items: ShellNavItem[] }

/**
 * NordStern's own console frame: a labelled sidebar on desktop and the same list in a drawer
 * below 1024px. The operator console has a matching frame in its own repo folder.
 */
export function ConsoleShell({ name, context, user, network, sections, onSignOut, children }: {
  /** Which console this is: "Founder", "Admin". */
  name: string;
  /** What the person is working on, shown in the top bar. */
  context: React.ReactNode;
  user?: string | null;
  /** Set only when everything on screen is on one network. */
  network?: string;
  sections: ShellNavSection[];
  onSignOut: () => void;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const drawer = useRef<HTMLDialogElement>(null);
  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`));

  const sidebar = (onNavigate?: () => void) => (
    <>
      <div className="flex h-16 shrink-0 items-center gap-2.5 px-6 text-[17px] font-semibold tracking-[-0.015em] text-white">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/nordstern-light.png" alt="" className="size-7 object-contain" />NordStern<span className="font-normal text-white/65">{name}</span>
      </div>
      <nav aria-label="Main" className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 pb-4 [scrollbar-color:rgb(255_255_255/.2)_transparent]">
        {sections.map((s, i) => (
          <div key={s.title ?? i}>
            {s.title && <p className="px-3 pb-1.5 text-[13px] text-white/65">{s.title}</p>}
            <ul className="space-y-0.5">
              {s.items.map(({ href, label, icon: Icon, note }) => {
                const on = isActive(href);
                return (
                  <li key={href}>
                    <Link href={href} onClick={onNavigate} aria-current={on ? 'page' : undefined}
                      className={cn('flex h-9 items-center gap-3 rounded-md px-3 text-sm transition-colors duration-150', on ? 'bg-white/12 font-semibold text-white' : 'text-white/80 hover:bg-white/6 hover:text-white')}>
                      <Icon aria-hidden className={cn('size-[18px] shrink-0', on ? 'text-brand' : 'text-white/60')} />
                      <span className="truncate">{label}</span>
                      {note && <span className="ml-auto text-[13px] font-normal text-white/60">{note}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t border-white/10 p-3">
        {user && <p className="truncate px-3 pb-1.5 text-[13px] text-white/65" title={user}>{user}</p>}
        <button type="button" onClick={onSignOut} className="flex h-9 w-full items-center gap-3 rounded-md px-3 text-sm text-white/80 transition-colors hover:bg-white/6 hover:text-white"><LogOut aria-hidden className="size-[18px] text-white/60" />Sign out</button>
      </div>
    </>
  );

  return (
    <div className="min-h-dvh lg:pl-60">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col bg-noir lg:flex">{sidebar()}</aside>
      <dialog ref={drawer} aria-label="Menu" onClick={(e) => { if (e.target === drawer.current) drawer.current?.close(); }}
        className="m-0 h-dvh max-h-none w-72 bg-noir p-0 backdrop:bg-noir/50 open:animate-[fade-in_.18s_ease-out]">
        <div className="relative flex h-full flex-col">
          <button type="button" aria-label="Close menu" onClick={() => drawer.current?.close()} className="absolute right-3 top-3 grid size-10 place-items-center rounded-lg text-white/70 hover:text-white"><X className="size-5" /></button>
          {sidebar(() => drawer.current?.close())}
        </div>
      </dialog>
      <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line bg-paper px-4 sm:px-8">
        <Button variant="ghost" size="icon" aria-label="Open menu" className="-ml-1 lg:hidden" onClick={() => drawer.current?.showModal()}><Menu className="size-5" /></Button>
        <span className="min-w-0 truncate font-semibold tracking-[-0.01em]">{context}</span>
        {network && <Badge tone={network === 'testnet' ? 'neutral' : 'success'} className="ml-auto">{network === 'testnet' ? 'Testnet' : 'Mainnet'}</Badge>}
      </header>
      <main className="mx-auto max-w-[1240px] px-4 py-7 sm:px-8">{children}</main>
    </div>
  );
}

/** Sign-in page: the form on the left; on wide screens, a close-up of NordStern's servers in the connected system. */
export function SignInFrame({ name, title, desc, children }: { name: string; title: string; desc?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <main className="grid place-items-center px-5 py-10">
        <div className="sign-in w-full max-w-[380px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <p className="mb-10 flex items-center gap-2.5 text-[17px] font-semibold tracking-[-0.015em]"><img src="/nordstern-dark.png" alt="" className="size-7 object-contain" />NordStern<span className="font-normal text-subtle">{name}</span></p>
          <h1 className="text-2xl font-semibold tracking-[-0.022em]">{title}</h1>
          {desc && <p className="mt-1.5 text-[15px] leading-relaxed text-subtle">{desc}</p>}
          <div className="mt-7">{children}</div>
        </div>
      </main>
      <div aria-hidden className="hidden place-items-center border-l border-line bg-paper p-12 lg:grid" style={blueprint}>
        <Scene part="server" className="w-full max-w-[640px]" />
      </div>
    </div>
  );
}
