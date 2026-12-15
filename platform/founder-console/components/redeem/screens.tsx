'use client';

import { ArrowUpRight, Loader2 } from 'lucide-react';
import { Badge, Button, buttonVariants, ButtonLink, Certificate, cn, Mono, Notice, Row, Rows, Section, Steps } from '@nordstern/shared-ui';

export type Network = 'testnet' | 'mainnet';
export interface Evidence { assetCode?: string; issuer?: string; webAuth?: string; network?: 'testnet' | 'public' }

/** The frame of every launch screen: mark, network, and one column. */
export function LaunchFrame({ network, step, children }: { network?: Network; step?: { now: number; count: number }; children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-line bg-paper">
        <div className="mx-auto flex h-16 max-w-[1040px] items-center justify-between px-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <span className="flex items-center gap-2.5 text-[17px] font-semibold tracking-[-0.015em]"><img src="/nordstern-dark.png" alt="" className="size-7 object-contain" />NordStern</span>
          {network && <Badge tone={network === 'testnet' ? 'neutral' : 'success'}>{network === 'testnet' ? 'Testnet' : 'Mainnet'}</Badge>}
        </div>
      </header>
      <main className="mx-auto w-full max-w-[600px] flex-1 px-5 py-10 sm:py-16">{step && <Steps label="Setup steps" count={step.count} now={step.now} className="mb-8" />}{children}</main>
    </div>
  );
}

export const Title = ({ children, desc }: { children: React.ReactNode; desc?: React.ReactNode }) => (
  <><h1 className="text-3xl font-semibold tracking-[-0.025em]">{children}</h1>{desc && <p className="mt-2.5 text-base leading-relaxed text-subtle">{desc}</p>}</>
);

export function Message({ network, title, children, action }: { network?: Network; title: string; children: React.ReactNode; action?: { label: string; onClick: () => void } }) {
  return <LaunchFrame network={network}><Title desc={children}>{title}</Title>{action && <Button variant="outline" className="mt-8" onClick={action.onClick}>{action.label}</Button>}</LaunchFrame>;
}

// The stages the provisioner reports, in the order it runs them.
const STAGES = ['Create the Stellar accounts and asset', 'Create your database and servers', 'Connect your web address and check it answers'];
function stageIndex(stage: string | null) {
  if (/database|container|creat/i.test(stage ?? '')) return 1;
  if (/health|live|active|complete|running|route|routing|aggregator/i.test(stage ?? '')) return 2;
  return 0;
}

export function Provisioning({ network, stage, homeDomain, failed, onBack }: { network: Network; stage: string | null; homeDomain: string | null; failed?: string; onBack: () => void }) {
  const now = stageIndex(stage);
  return (
    <LaunchFrame network={network}>
      <Title desc={failed ? undefined : 'This usually takes a few minutes. You can leave this page. We will email you when it is ready.'}>{failed ? 'Setup did not finish' : 'Setting up your anchor'}</Title>
      <ol className="steps-upright mt-9">
        {STAGES.map((label, i) => {
          const on = i === now;
          return (
            <li key={label} data-done={i < now || undefined} data-stopped={(on && failed) || undefined} aria-current={on ? 'step' : undefined}>
              <span className={cn('block', on && 'font-semibold')}>{label}</span>
              {on && !failed && <span role="status" className="mt-0.5 flex items-center gap-2 text-sm text-subtle"><Loader2 aria-hidden className="size-3.5 animate-spin" />{stage ?? 'Starting'}</span>}
            </li>
          );
        })}
      </ol>
      {failed && <><Notice tone="danger" className="mt-8">{failed}</Notice><Button variant="outline" className="mt-5" onClick={onBack}>Back to your answers</Button></>}
      {homeDomain && !failed && <p className="mt-8 text-sm text-subtle">Your address will be <span className="font-medium text-ink">{homeDomain}</span></p>}
    </LaunchFrame>
  );
}

export function Launched({ network, slug, name, logoUrl, homeDomain, evidence, onLogin }: { network: Network; slug: string; name?: string; logoUrl?: string; homeDomain: string | null; evidence: Evidence | null; onLogin: () => void }) {
  const domain = homeDomain ?? (slug ? `${slug}.nordstern.live` : null);
  const net = evidence?.network ?? (network === 'mainnet' ? 'public' : 'testnet');
  const link = 'inline-flex items-center gap-1 text-brand-700 underline-offset-4 hover:underline';
  return (
    <LaunchFrame network={network}>
      {slug && <Certificate name={name || slug} logoUrl={logoUrl} className="mb-8"><p className="text-xl font-semibold tracking-[-0.018em] [overflow-wrap:anywhere]">{name || slug}</p>{domain && <p className="mt-1 text-sm text-subtle [overflow-wrap:anywhere]">{domain}</p>}</Certificate>}
      <Title desc={network === 'testnet' ? 'It is running on the Stellar test network. No real money moves through it.' : 'It is running on the Stellar network.'}>Your anchor is ready</Title>
      <Section className="mt-8">
        <Rows>
          {domain && <Row label="Customer app"><a className={link} href={`https://${domain}`} target="_blank" rel="noreferrer">{domain}<ArrowUpRight className="size-3.5" aria-hidden /></a></Row>}
          {evidence?.assetCode && <Row label="Asset">{evidence.assetCode}</Row>}
          {evidence?.issuer && <Row label="Issuer account"><a className={link} href={`https://stellar.expert/explorer/${net}/account/${evidence.issuer}`} target="_blank" rel="noreferrer"><Mono>{evidence.issuer.slice(0, 6)}…{evidence.issuer.slice(-6)}</Mono><ArrowUpRight className="size-3.5" aria-hidden /></a></Row>}
        </Rows>
      </Section>
      <p className="mt-6 text-sm leading-relaxed text-subtle">Next, open your operator console and sign in with the email we invited. Make a small test purchase before you share the address.</p>
      <div className="mt-6 flex flex-wrap gap-2">
        {slug && <ButtonLink className="h-11 px-6 text-[15px]" href={`https://console-${slug}.nordstern.live`} target="_blank" rel="noreferrer">Open operator console<ArrowUpRight className="size-4" aria-hidden /></ButtonLink>}
        <button type="button" onClick={onLogin} className={buttonVariants({ variant: 'ghost', className: 'h-11' })}>See all your anchors</button>
      </div>
    </LaunchFrame>
  );
}
