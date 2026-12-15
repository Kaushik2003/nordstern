'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Download, Search } from 'lucide-react';
import { useBrand } from '@/components/brand-context';
import { useCustomer } from '@/components/customer-context';
import { Button, EmptyState, Notice, Skeleton } from '@/components/ui';
import { TransferList } from '@/components/transfer-list';
import { myTransactions, type CustomerTx } from '@/lib/anchor';
import { PHASES, isFinal, phaseOf } from '@/lib/phase';
import { dateTime } from '@/lib/format';

type Filter = 'all' | 'buy' | 'sell';

export default function HistoryPage() {
  const brand = useBrand();
  const { customer } = useCustomer();
  const verified = customer?.kycStatus === 'approved';
  const [txns, setTxns] = useState<CustomerTx[] | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('all');
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');

  async function load() {
    setError('');
    try { setTxns(await myTransactions()); }
    catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong'); setTxns([]); }
  }
  useEffect(() => { void load(); }, []);

  const rows = useMemo(() => {
    const byFilter = (txns ?? [])
      .filter(t => status === 'all' || (status === 'pending' ? !isFinal(t.phase) : t.phase === status))
      .sort((a,b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''))
      .filter((t) =>
      filter === 'all' ? true : t.kind === filter,
    );
    const q = query.trim().toLowerCase();
    if (!q) return byFilter;
    return byFilter.filter((t) =>
      [t.reference, t.id, t.stellarId, t.payoutReference, t.assetCode, t.kind, t.assetAmount, t.inrAmount, phaseOf(t.phase).label]
        .filter(Boolean).some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [txns, filter, query, status]);

  const groups = new Map<string, CustomerTx[]>();
  for (const tx of rows) {
    const day = tx.createdAt ? new Date(tx.createdAt).toLocaleDateString('en-IN', {weekday:'short', day:'numeric',month:'long',year:'numeric'}) : 'Date unavailable';
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day)!.push(tx);
  }

  // Client-side CSV of the currently-shown rows — no backend, purely presentational.
  function exportCsv() {
    const header = ['Date', 'Type', 'Asset', 'Amount', 'INR', 'Status', 'Reference'];
    const lines = rows.map((t) => [
      dateTime(t.createdAt), t.kind, t.assetCode ?? brand.assetCode, t.assetAmount ?? '',
      t.inrAmount ?? '', phaseOf(t.phase).label, t.reference ?? t.id,
    ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','));
    const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${brand.slug}-activity.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  const filtered = filter !== 'all' || status !== 'all' || !!query;
  const clear = () => { setFilter('all'); setStatus('all'); setQuery(''); };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Activity</h1>
          <p>Every purchase and sale. QR payments are listed in <Link href="/pay" className="link">Pay abroad</Link>.</p>
        </div>
        {!!rows.length && <Button variant="outline" onClick={exportCsv}><Download size={16} /> Export CSV</Button>}
      </div>

      <div className="toolbar">
        <label className="search"><Search size={17} aria-hidden />
          <input id="search" type="search" className="field" aria-label="Search activity" value={query} onChange={e => setQuery(e.target.value)} placeholder="Reference, amount or status" />
        </label>
        <select className="field" aria-label="Type" value={filter} onChange={e => setFilter(e.target.value as Filter)}>
          <option value="all">All types</option><option value="buy">Purchases</option><option value="sell">Sales</option>
        </select>
        <select className="field" aria-label="Status" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="all">Any status</option>
          <option value="pending">In progress</option>
          {Object.entries(PHASES).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}
        </select>
      </div>

      {error ? <Notice tone="danger" className="mt-6">We could not load your activity. <button className="link !text-danger" onClick={load}>Try again</button></Notice>
        : txns === null ? <div className="space-y-3 pt-8">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
        : !rows.length ? (filtered
          ? <EmptyState title="Nothing matches" desc="No transfer matches this search and these filters." action={<Button variant="outline" onClick={clear}>Clear filters</Button>} />
          : <EmptyState title="No transfers yet" desc={verified ? `Buy ${brand.assetCode} and the receipt appears here, with its status and reference.` : `Once your identity is verified you can buy ${brand.assetCode}. Each transfer appears here with its status and reference.`}
              action={<Link href={verified ? '/buy' : '/verify'} className="arrow-link">{verified ? `Buy ${brand.assetCode}` : 'Verify identity'} <ArrowRight size={15} /></Link>} />)
        : Array.from(groups, ([day, items]) => (
          <section key={day} className="day">
            <h2>{day}</h2>
            <TransferList items={items} asset={brand.assetCode}
              when={(t) => [t.createdAt && new Date(t.createdAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }), t.reference ?? t.id.slice(0, 8)].filter(Boolean).join(' · ')} />
          </section>
        ))}
    </div>
  );
}
