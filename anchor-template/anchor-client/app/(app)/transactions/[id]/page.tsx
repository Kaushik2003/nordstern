'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { useBrand } from '@/components/brand-context';
import { EmptyState, Notice, Skeleton, buttonClass } from '@/components/ui';
import { Receipt, Technical, TransferRows, TransferStatus } from '@/components/receipt';
import { myTransaction, type CustomerTx } from '@/lib/anchor';
import { isFinal } from '@/lib/phase';

export default function TransactionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const brand = useBrand();
  const [tx, setTx] = useState<CustomerTx | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const final = tx ? isFinal(tx.phase) : tx === null;

  // Refresh until the transfer reaches a final status. A failed refresh keeps the last known state.
  useEffect(() => {
    if (final) return;
    let alive = true;
    const load = () => myTransaction(id).then((t) => { if (alive) { setTx(t); setFailed(false); } }).catch(() => { if (alive) setFailed(true); });
    void load();
    const iv = setInterval(load, 4000);
    return () => { alive = false; clearInterval(iv); };
  }, [id, final]);

  const simulated = brand.network === 'testnet';
  const asset = tx?.assetCode ?? brand.assetCode;

  return (
    <div className="slip space-y-5">
      <Link href="/transactions" className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-muted hover:text-ink"><ArrowLeft size={16} /> Activity</Link>
      {failed && <Notice tone="warning">We could not refresh this transfer. Retrying automatically.</Notice>}
      {tx === undefined ? <Skeleton className="h-96 w-full !rounded-card" />
        : tx === null ? <EmptyState title="We could not find this transfer" desc="It may belong to another account or to a wallet you have since unlinked." />
        : <>
          <Receipt>
            <TransferStatus tx={tx} asset={asset} simulated={simulated} />
            <TransferRows tx={tx} asset={asset} fiatLabel={tx.phase !== 'completed' ? 'Amount' : tx.kind === 'buy' ? 'You paid' : simulated ? 'Simulated payout' : 'You received'} />
            <Technical tx={tx} />
          </Receipt>
          <Link href="/support" className={buttonClass('outline', 'block')}>Get help with this transfer</Link>
        </>}
    </div>
  );
}
