'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Clock, XCircle } from 'lucide-react';
import { customer as identityApi } from '@/lib/customer';
import { startKyc } from '@/lib/anchor';
import { useCustomer } from '@/components/customer-context';
import { useBrand } from '@/components/brand-context';
import { Button, Notice, Spinner, buttonClass } from '@/components/ui';
import { Receipt } from '@/components/receipt';
import { DiditMark } from '@/components/ecosystem';
import Link from 'next/link';

type View = 'intro' | 'processing' | 'approved' | 'pending' | 'declined';

const STEPS = [
  ['Your details', 'Name, date of birth and address.'],
  ['A photo ID and a selfie', 'A government ID, and a short check that you are the person on it.'],
  ['The result', 'It appears on this page. Review times vary.'],
];

function viewFor(status: string): View {
  if (status === 'approved') return 'approved';
  if (status === 'declined') return 'declined';
  if (status === 'pending') return 'pending';
  return 'intro';
}

export default function VerifyPage() {
  const { customer, refresh } = useCustomer();
  const brand = useBrand();
  const [view, setView] = useState<View>(viewFor(customer?.kycStatus ?? 'unverified'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  // Poll the CENTRAL status (updated server-to-server after DIDIT) while waiting.
  useEffect(() => {
    if (view !== 'processing' && view !== 'pending') return;
    poll.current = setInterval(async () => {
      const { kycStatus } = await identityApi.kyc().catch(() => ({ kycStatus: 'unverified' as const }));
      if (kycStatus === 'approved' || kycStatus === 'declined') {
        setView(kycStatus === 'approved' ? 'approved' : 'declined');
        await refresh();
      }
    }, 4000);
    return () => { if (poll.current) clearInterval(poll.current); };
  }, [view, refresh]);

  async function start() {
    setBusy(true); setError('');
    try {
      const { url } = await startKyc(`${window.location.origin}/verify`);
      window.open(url, '_blank', 'noopener');
      setView('processing');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start verification');
    } finally { setBusy(false); }
  }

  if (view === 'approved') return (
    <Result icon={<CheckCircle2 className="size-9 text-success" />} title="Identity verified" body={`You can buy and sell with ${brand.name} while your verification is valid.`}>
      <Link href="/buy" className={buttonClass('primary')}>Buy {brand.assetCode} <ArrowRight size={16} /></Link>
      <Link href="/home" className={buttonClass('ghost')}>Go to Home</Link>
    </Result>
  );

  if (view === 'declined') return (
    <Result icon={<XCircle className="size-9 text-danger" />} title="We could not verify you" body="Something in the check did not match. Make sure your ID is valid, readable and in your name, then try again.">
      <Button onClick={() => setView('intro')}>Try again</Button>
      <Link href="/support" className={buttonClass('outline')}>Contact support</Link>
    </Result>
  );

  if (view === 'pending') return (
    <Result icon={<Clock className="size-9 text-warning" />} title="Your check is in review" body="You do not need to do anything. This page updates when there is a decision, and you can leave it in the meantime.">
      <Link href="/home" className={buttonClass('outline')}>Go to Home</Link>
    </Result>
  );

  if (view === 'processing') return (
    <Result icon={<Spinner className="size-9 text-brand-700" />} title="Finish in the other window" body="Complete the check in the window that opened. This page updates when you are done.">
      <Button variant="outline" busy={busy} onClick={start}>Open the window again</Button>
    </Result>
  );

  return (
    <div className="slip !max-w-[600px]">
      <h1>Verify your identity</h1>
      <p className="mt-3 text-base leading-relaxed text-muted">{brand.name} has to confirm who you are before you buy or sell {brand.assetCode}. Have a government ID within reach.</p>
      <ol className="my-8 border-y border-line">
        {STEPS.map(([title, desc], i) => (
          <li key={title} className="flex gap-5 border-line py-5 [&+li]:border-t">
            <span className="w-4 shrink-0 text-lg font-semibold leading-snug text-brand-700 tabular-nums">{i + 1}</span>
            <div><p className="font-semibold">{title}</p><p className="mt-1 text-[15px] text-muted">{desc}</p></div>
          </li>
        ))}
      </ol>
      {error && <Notice tone="danger" className="mb-5">{error}</Notice>}
      <Button size="block" busy={busy} onClick={start}>{busy ? 'Opening the check' : 'Start the check'}</Button>
      <p className="mt-4 text-sm leading-relaxed text-muted">The check is run by <DiditMark /> and opens in a new window.</p>
    </div>
  );
}

function Result({ icon, title, body, children }: { icon: React.ReactNode; title: string; body: string; children: React.ReactNode }) {
  return (
    <div className="slip"><Receipt>
      <div className="p-7 sm:p-9" aria-live="polite">
        {icon}
        <h1 className="!mt-5 !text-2xl">{title}</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-muted">{body}</p>
        <div className="mt-7 flex flex-wrap gap-3">{children}</div>
      </div>
    </Receipt></div>
  );
}
