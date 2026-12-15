import Link from 'next/link';

export default function RegisterLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="border-b border-line">
        <div className="mx-auto flex h-16 max-w-[1040px] items-center justify-between px-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <span className="flex items-center gap-2.5 text-[17px] font-semibold tracking-[-0.015em]"><img src="/nordstern-dark.png" alt="" className="size-7 object-contain" />NordStern</span>
          <Link href="/login" className="text-sm text-brand-700 underline-offset-4 hover:underline">Sign in</Link>
        </div>
      </header>
      {children}
    </div>
  );
}
