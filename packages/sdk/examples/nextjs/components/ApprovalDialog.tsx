'use client';
import { useLayoutEffect, useRef } from 'react';
import type { PaymentSummary, TrustlineSummary } from '@nordstern/sdk';

const Row = ({ label, mono, children }: { label: string; mono?: boolean; children: React.ReactNode }) => <div><dt>{label}</dt><dd className={mono ? 'mono' : undefined}>{children}</dd></div>;

/**
 * The last thing a user sees before a wallet is asked to sign. It shows EVERY field that determines where
 * the money goes: who pays, who receives, how much, which asset AND which issuer, the memo (type and value),
 * the network fee and the network. Nothing is abbreviated: the issuer and destination are shown in full.
 */
export function ApprovalDialog({ summary: s, onDecision }: { summary: PaymentSummary | TrustlineSummary; onDecision: (ok: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { const d = ref.current; d?.showModal(); return () => d?.close(); }, []); // closing returns focus to the button
  const trust = 'kind' in s && s.kind === 'trustline';

  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onDecision(false); }} aria-labelledby="approve-title">
      <div className="body">
        <h3 id="approve-title">{trust ? `Let your account hold ${s.asset.code}` : 'Check this payment'}</h3>
        <p className="muted small">{trust ? 'On Stellar, an account has to accept an asset before it can receive it. Your wallet will ask you to sign.' : 'A payment on Stellar cannot be reversed. Your wallet will ask you to sign.'}</p>
        {'amount' in s && <p className="big">{s.amount} {s.asset.code}</p>}
        <dl className="kv" style={{ marginTop: 16 }}>
          {'amount' in s && <><Row label="From you" mono>{s.from}</Row><Row label="To the anchor" mono>{s.destination}</Row><Row label="Memo" mono>{s.memo.type}: {s.memo.value}</Row></>}
          <Row label="Asset">{s.asset.code}<div className="mono muted">Issuer {s.asset.issuer}</div></Row>
          {trust && <Row label="Set aside">{s.reserveXlm} XLM, returned if you remove the asset later</Row>}
          <Row label="Network fee">{s.networkFee.amount} XLM</Row>
          <Row label="Network">{s.network}</Row>
          {'amount' in s && <><Row label="Anchor">{s.anchorId} at {s.anchorHomeDomain}</Row><Row label="Transaction" mono>{s.transactionId}</Row></>}
        </dl>
      </div>
      <div className="foot">
        <button onClick={() => onDecision(false)}>Cancel</button>
        <button className="primary" onClick={() => onDecision(true)}>{trust ? 'Add trustline' : 'Sign and send'}</button>
      </div>
    </dialog>
  );
}
