'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowDownToLine, ArrowUpFromLine, ArrowRight, Eye, EyeOff, Globe2, RefreshCw } from 'lucide-react';
import { useCustomer } from '@/components/customer-context';
import { useBrand } from '@/components/brand-context';
import { Notice, Skeleton, EmptyState, buttonClass } from '@/components/ui';
import { TransferList } from '@/components/transfer-list';
import { myTransactions, getQuote, type CustomerTx } from '@/lib/anchor';
import { customer as customerApi } from '@/lib/customer';
import { getAccount } from '@/lib/api';
import { isFinal, phaseOf } from '@/lib/phase';
import { inr, dateTime } from '@/lib/format';

export default function HomePage() {
  const { customer } = useCustomer();
  const brand = useBrand();
  const verified = customer?.kycStatus === 'approved';

  const [txns, setTxns] = useState<CustomerTx[] | null>(null);
  const [quote, setQuote] = useState<{ rate: string; source: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [refresh, reload] = useState(0);
  const [balance, setBalance] = useState<number | 'loading' | 'unlinked' | 'unavailable' | 'no-trustline'>('loading');

  useEffect(() => {
    let active = true;
    setBalance('loading');
    setQuote(null);
    setFailed(false);
    setTxns(null);
    myTransactions().then(data => {
      if (active) setTxns(data);
    }).catch(() => { if (active) setFailed(true); });
    getQuote(1, 'buy').then(q => {
      if (active && Number(q.inrPerUnit) > 0 && Number.isFinite(Number(q.inrPerUnit))) {
        setQuote({ rate: q.inrPerUnit, source: q.source });
      }
    }).catch(() => { if (active) setQuote(null); });
    customerApi.wallets().then(async wallets => {
      if (!active) return;
      const linked = wallets.filter(w => w.network === brand.network);
      if (!linked.length) return setBalance('unlinked');
      const accounts = await Promise.all(linked.map(w => getAccount(w.address)));
      if (!active) return;
      if (accounts.some(a => a.error || a.anch === undefined ||
          (a.anch !== null && (!String(a.anch).trim() || !Number.isFinite(Number(a.anch)))))) {
        return setBalance('unavailable');
      }
      if (accounts.every(a => a.anch === null)) return setBalance('no-trustline');
      setBalance(accounts.reduce((sum, a) => sum + Number(a.anch), 0));
    }).catch(() => { if (active) setBalance('unavailable'); });
    return () => { active = false; };
  }, [refresh, brand.network]);

  // This-month volume (completed, INR).
  const now = new Date();
  const monthTx = (txns ?? []).filter((t) => {
    if (t.phase !== 'completed' || !t.completedAt) return false;
    const d = new Date(t.completedAt);
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  });
  const monthKnown = txns && monthTx.every(t => !!t.inrAmount && Number.isFinite(Number(t.inrAmount)));
  const volume = (kind: 'buy' | 'sell') => monthTx.filter(t => t.kind === kind).reduce((sum,t) => sum + Number(t.inrAmount), 0);
  const purchases = volume('buy'), sales = volume('sell');
  const pending = txns?.filter(t => !isFinal(t.phase)) ?? [];
  const recent = [...(txns ?? [])].sort((a,b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || '')).slice(0, 5);
  const total = typeof balance === 'number' ? balance : null;
  const messages = {
    loading: '',
    unlinked: 'No wallet linked yet',
    unavailable: 'Balance unavailable',
    'no-trustline': `${brand.assetCode} is not enabled`,
  };
  const loading = balance === 'loading';
  const retry = () => reload(n => n + 1);

  return (
    <div className="two-col">
      <div>
        <section className="balance">
          <div className="flex items-center gap-1">
            <h1>Wallet balance</h1>
            {total !== null && <button className="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface hover:text-ink" aria-label={hidden ? 'Show balance' : 'Hide balance'} onClick={() => setHidden(v => !v)}>
              {hidden ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>}
          </div>
          <div aria-live="polite" aria-busy={loading} className={`balance-figure ${total === null && !loading ? 'is-message' : ''}`}>
            {total !== null
              ? <>{hidden ? '••••' : total.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 7 })} <small>{brand.assetCode}</small></>
              : loading ? <><span className="sr-only">Checking your wallets</span><Skeleton className="my-2 h-12 w-56" /></> : messages[balance as keyof typeof messages]}
          </div>
          <div className="balance-note">
            {balance === 'unlinked' ? <>Link a wallet to see what you hold. <Link className="link" href="/profile#wallets">Link a wallet</Link></>
              : balance === 'no-trustline' ? <>Your wallet has to accept {brand.assetCode} before it can hold it. <Link className="link" href="/buy">Enable it when you buy</Link></>
              : balance === 'unavailable' ? <>We could not check every wallet. <button className="link" onClick={retry}>Try again</button></>
              : total !== null && quote && !hidden ? <>About {inr(total * Number(quote.rate))} at today’s buy rate</>
              : total !== null ? 'Across your linked wallets' : null}
          </div>
          <div className="money-actions">
            <Link className={buttonClass('primary')} href={verified ? '/buy' : '/verify'}><ArrowDownToLine size={17} />Buy</Link>
            <Link className={buttonClass('outline')} href={verified ? '/sell' : '/verify'}><ArrowUpFromLine size={17} />Sell</Link>
            <Link className={buttonClass('outline')} href="/pay"><Globe2 size={17} />Pay abroad</Link>
          </div>
        </section>

        {!verified && <Notice tone="warning" className="mb-8 flex flex-wrap items-center justify-between gap-3">
          <span>{customer?.kycStatus === 'pending' ? 'Your identity check is in review.' : customer?.kycStatus === 'declined' ? 'Your identity check needs attention before you can buy or sell.' : 'Verify your identity before you buy or sell.'}</span>
          <Link className="arrow-link !text-warning" href="/verify">{customer?.kycStatus === 'pending' ? 'Check status' : 'Verify identity'} <ArrowRight size={15} /></Link>
        </Notice>}

        <section>
          <div className="section-head"><h2>Recent activity</h2>{!!recent.length && <Link className="arrow-link" href="/transactions">View all <ArrowRight size={15} /></Link>}</div>
          {failed ? <Notice tone="danger" className="mt-4">We could not load your activity. <button className="link !text-danger" onClick={retry}>Try again</button></Notice>
            : txns === null ? <div className="space-y-3 pt-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
            : !recent.length ? <EmptyState title="Nothing here yet" desc={`When you buy or sell ${brand.assetCode}, each transfer appears here with its status and reference.`}
                action={verified && balance !== 'unlinked' ? <Link href="/buy" className="arrow-link">Buy {brand.assetCode} <ArrowRight size={15} /></Link> : undefined} />
            : <TransferList items={recent} asset={brand.assetCode} when={(t) => dateTime(t.createdAt)} />}
        </section>
      </div>

      <aside>
        <section className="rate">
          <div className="section-head"><h2>Buy rate</h2>
            <button className="-mr-2 grid size-10 place-items-center rounded-lg text-muted hover:bg-surface hover:text-ink" aria-label="Refresh rate and balance" onClick={retry}><RefreshCw size={16} /></button></div>
          <div className="rate-figure">{quote ? <>1 {brand.assetCode} = {inr(quote.rate)}</> : loading ? <Skeleton className="h-7 w-40" /> : 'Rate unavailable'}</div>
          <p className="mt-1 text-sm leading-relaxed text-muted">{quote ? `Indicative. Source: ${quote.source || 'anchor quote'}. The final price is set when you pay.` : loading ? 'Asking for a quote.' : 'Refresh to ask for a new quote.'}</p>
        </section>

        {pending.length > 0 && <section className="side-section">
          <h2>In progress</h2>
          <ul className="rows mt-2">{pending.slice(0, 3).map(t => <li key={t.id}><Link className="row-link !grid-cols-[minmax(0,1fr)_auto]" href={`/transactions/${t.id}`}>
            <span><b>{t.kind === 'buy' ? 'Buy' : 'Sell'} {t.assetAmount} {t.assetCode ?? brand.assetCode}</b><small>{phaseOf(t.phase).label} · {t.reference ?? t.id.slice(0, 8)}</small></span><ArrowRight size={15} />
          </Link></li>)}</ul>
        </section>}

        <section className="side-section month">
          <h2>{now.toLocaleDateString('en-IN', { month: 'long' })}</h2>
          <dl>
            <div><dt>Bought</dt><dd>{monthKnown ? inr(purchases) : '—'}</dd></div>
            <div><dt>Sold</dt><dd>{monthKnown ? inr(sales) : '—'}</dd></div>
            <div><dt>Completed transfers</dt><dd>{txns ? monthTx.length : '—'}</dd></div>
          </dl>
        </section>
      </aside>
    </div>
  );
}
