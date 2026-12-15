'use client';

import { useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { LogOut, Menu, X } from 'lucide-react';
import { Nav } from '@/components/nav';
import { useAnchor } from '@/components/anchor-context';
import { InitialMark } from '@/components/mark';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { api, bizGet } from '@/lib/api';

// Labelled sidebar on desktop, the same sidebar in a drawer below 1024px. The sidebar is
// NordStern's; the bar above the page names the anchor being operated and its network.
export function ConsoleShell({ children }: { children: React.ReactNode }) {
  const { name, assetCode, logoUrl: envLogo, network } = useAnchor();
  const router = useRouter();
  const drawer = useRef<HTMLDialogElement>(null);
  const isMainnet = network === 'mainnet' || network === 'public';
  // The operator's uploaded logo (Settings) wins over the one set at launch.
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: () => bizGet<{ logoUrl: string | null }>('/admin/settings'), staleTime: 30000 });
  const logoUrl = settings?.logoUrl ?? envLogo;

  async function logout() {
    await api.post('/auth/logout').catch(() => {});
    router.replace('/login');
  }

  const sidebar = (onNavigate?: () => void) => (
    <>
      <div className="flex h-16 shrink-0 items-center gap-2.5 px-6 text-[17px] font-semibold tracking-[-0.015em] text-white">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/nordstern-light.png" alt="" className="size-7 object-contain" />NordStern
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 [scrollbar-color:rgb(255_255_255/.2)_transparent]"><Nav onNavigate={onNavigate} /></div>
      <div className="border-t border-white/10 p-3">
        <button onClick={logout} className="flex h-9 w-full items-center gap-3 rounded-md px-3 text-sm text-white/80 transition-colors hover:bg-white/6 hover:text-white"><LogOut className="size-[18px] text-white/60" />Sign out</button>
      </div>
    </>
  );

  return (
    <div className="min-h-dvh lg:pl-60">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col bg-noir lg:flex">{sidebar()}</aside>

      <dialog ref={drawer} aria-label="Menu" onClick={(e) => { if (e.target === drawer.current) drawer.current?.close(); }}
        className="m-0 h-dvh max-h-none w-72 bg-noir p-0 backdrop:bg-noir/50 open:animate-[fade-in_.18s_ease-out]">
        <div className="relative flex h-full flex-col">
          <button aria-label="Close menu" onClick={() => drawer.current?.close()} className="absolute right-3 top-3 grid size-10 place-items-center rounded-lg text-white/70 hover:text-white"><X className="size-5" /></button>
          {sidebar(() => drawer.current?.close())}
        </div>
      </dialog>

      <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line bg-paper px-4 sm:px-8">
        <Button variant="ghost" size="icon" aria-label="Open menu" className="-ml-1 lg:hidden" onClick={() => drawer.current?.showModal()}><Menu className="size-5" /></Button>
        {logoUrl
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={logoUrl} alt="" className="size-8 rounded-lg object-contain" />
          : <InitialMark name={name} size={34} />}
        <span className="truncate font-semibold tracking-[-0.01em]">{name}</span>
        <span className="ml-auto flex items-center gap-3 text-sm text-subtle"><span className="hidden sm:inline">Issuing {assetCode}</span><Badge tone={isMainnet ? 'success' : 'neutral'}>{isMainnet ? 'Mainnet' : 'Testnet'}</Badge></span>
      </header>

      <main className="mx-auto max-w-[1240px] px-4 py-7 sm:px-8">{children}</main>
    </div>
  );
}
