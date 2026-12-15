import Link from 'next/link';
import { Badge } from '@/components/ui';
import type { CustomerTx } from '@/lib/anchor';
import { phaseOf } from '@/lib/phase';
import { inr } from '@/lib/format';

/** Transfers as rows that open the receipt. Same row on Home and in Activity. */
export function TransferList({ items, asset, when }: { items: CustomerTx[]; asset: string; when: (tx: CustomerTx) => string }) {
  return (
    <ul className="rows">
      {items.map((t, i) => {
        const phase = phaseOf(t.phase);
        return (
          <li key={t.id} className="transfer-row" style={{ '--i': i } as React.CSSProperties}>
            <Link href={`/transactions/${t.id}`} className="row-link">
              <span><b>{t.kind === 'buy' ? 'Buy' : 'Sell'} {t.assetAmount ?? ''} {t.assetCode ?? asset}</b><small>{when(t)}</small></span>
              <Badge tone={phase.tone} className="status">{phase.label}</Badge>
              <span className="amount">{inr(t.inrAmount)}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
