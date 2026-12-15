'use client';

import { ArrowUpRight, Copy, MoreHorizontal } from 'lucide-react';
import Link from 'next/link';
import { Badge, Button, buttonVariants, ButtonLink, copyText, Empty, InitialMark, InkPanel, LoadError, Menu, MenuContent, MenuItem, MenuTrigger, PageHeader, RowsSkeleton, Section, type BadgeTone } from '@nordstern/shared-ui';
import { useMyAnchors, type MyAnchor } from '@/lib/session';

// The founder's anchors and where each one stands. Running an anchor happens in its own
// operator console; this page is the way in.
const STATUS: Record<MyAnchor['status'], { label: string; tone: BadgeTone; note: string }> = {
  active: { label: 'Running', tone: 'success', note: '' },
  provisioning: { label: 'Setting up', tone: 'info', note: 'We are creating the accounts, database and servers. This page updates by itself.' },
  draft: { label: 'Not launched', tone: 'neutral', note: 'Open the invitation link in your approval email to launch it.' },
  error: { label: 'Setup failed', tone: 'danger', note: 'Setup stopped before the anchor was ready. Reply to your approval email and we will look into it.' },
  suspended: { label: 'Suspended', tone: 'warning', note: 'NordStern has paused this anchor. Reply to your approval email to find out why.' },
  removed: { label: 'Removed', tone: 'neutral', note: 'This anchor has been taken down.' },
};

export default function OverviewPage() {
  const { data, isLoading, isError, refetch } = useMyAnchors();
  const anchors = data?.anchors ?? [];

  return (
    <>
      <PageHeader title="Your anchors" desc="Open an operator console to manage its money, customers and limits.">
        {anchors.length > 0 && <Link href="/" className={buttonVariants({ variant: 'outline' })}>Apply for another anchor</Link>}
      </PageHeader>
      {anchors.length > 0 && <InkPanel label="Anchors running" value={anchors.filter((a) => a.status === 'active').length} unit={`of ${anchors.length}`} />}
      <Section flush>
        {isLoading ? <RowsSkeleton rows={3} /> : isError ? <LoadError what="your anchors" retry={() => void refetch()} /> : anchors.length === 0 ? (
          <Empty title="No anchors yet">
            <p>Apply for a testnet anchor. A person on our team reviews each application, then emails you a link to launch it.</p>
            <Link href="/" className={buttonVariants({ className: 'mt-5' })}>Start an application</Link>
          </Empty>
        ) : (
          <ul className="divide-y divide-line">
            {anchors.map((a) => {
              const s = STATUS[a.status] ?? STATUS.draft;
              const running = a.status === 'active';
              return (
                <li key={a.id} className="flex flex-wrap items-center gap-x-6 gap-y-4 px-0 py-5">
                  {a.branding?.logoUrl
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={a.branding.logoUrl} alt="" className="size-11 rounded-lg object-contain" />
                    : <InitialMark name={a.branding?.displayName || a.name} size={44} />}
                  <div className="min-w-52 flex-1">
                    <p className="flex flex-wrap items-center gap-2.5 text-base font-semibold tracking-[-0.01em]">{a.branding?.displayName || a.name}<Badge tone={s.tone}>{s.label}</Badge></p>
                    <p className="mt-1 max-w-[62ch] text-sm leading-relaxed text-subtle">{running ? <>{a.slug}, on {a.network}</> : s.note}</p>
                  </div>
                  {running && (a.consoleUrl || a.customerUrl) && (
                    <div className="flex flex-wrap gap-2">
                      {a.customerUrl && <ButtonLink variant="outline" href={a.customerUrl} target="_blank" rel="noopener noreferrer">Customer app<ArrowUpRight className="size-4" aria-hidden /></ButtonLink>}
                      {a.consoleUrl && <ButtonLink href={a.consoleUrl} target="_blank" rel="noopener noreferrer">Operator console<ArrowUpRight className="size-4" aria-hidden /></ButtonLink>}
                      <Menu>
                        <MenuTrigger><Button variant="ghost" size="icon" className="size-10" aria-label={`More for ${a.branding?.displayName || a.name}`}><MoreHorizontal className="size-[18px]" aria-hidden /></Button></MenuTrigger>
                        <MenuContent>
                          {a.customerUrl && <MenuItem onSelect={() => void copyText(a.customerUrl!, 'Customer app address')}><Copy aria-hidden />Copy customer app address</MenuItem>}
                          {a.consoleUrl && <MenuItem onSelect={() => void copyText(a.consoleUrl!, 'Console address')}><Copy aria-hidden />Copy console address</MenuItem>}
                        </MenuContent>
                      </Menu>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </>
  );
}
