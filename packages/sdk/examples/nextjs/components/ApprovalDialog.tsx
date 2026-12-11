'use client';
import { useEffect, useRef } from 'react';
import type { PaymentSummary } from '@nordstern/sdk';

/**
 * The last thing a user sees before a wallet is asked to sign. It shows EVERY field that determines where
 * the money goes: who pays, who receives, how much, which asset AND which issuer, the memo (type and value),
 * the network fee and the network. Nothing is abbreviated: the issuer and destination are shown in full.
 */
export function ApprovalDialog({ summary, onDecision }: { summary: PaymentSummary | null; onDecision: (ok: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current; if (!d) return;
    if (summary && !d.open) d.showModal();
    if (!summary && d.open) d.close();
  }, [summary]);
  if (!summary) return <dialog ref={ref} />;
  const s = summary;
  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onDecision(false); }} aria-labelledby="approve-title">
      <div className="body">
        <h3 id="approve-title">Confirm withdrawal payment</h3>
        <p className="muted small" style={{ margin: 0 }}>Check every line. Your wallet will ask you to sign next.</p>
        <p className="big" style={{ margin: '14px 0 0' }}>{s.amount} {s.asset.code}</p>
        <dl className="kv">
          <dt>From (you)</dt><dd className="mono">{s.from}</dd>
          <dt>To (anchor)</dt><dd className="mono">{s.destination}</dd>
          <dt>Asset</dt><dd><b>{s.asset.code}</b><div className="mono muted">issuer {s.asset.issuer}</div></dd>
          <dt>Memo</dt><dd className="mono">{s.memo.type}: {s.memo.value}</dd>
          <dt>Network fee</dt><dd>{s.networkFee.amount} XLM</dd>
          <dt>Network</dt><dd>{s.network}</dd>
          <dt>Anchor</dt><dd>{s.anchorId} <span className="muted">· {s.anchorHomeDomain}</span></dd>
          <dt>Transaction</dt><dd className="mono">{s.transactionId}</dd>
        </dl>
      </div>
      <div className="foot">
        <button className="ghost" onClick={() => onDecision(false)}>Cancel</button>
        <button className="primary" onClick={() => onDecision(true)}>Sign &amp; send</button>
      </div>
    </dialog>
  );
}
