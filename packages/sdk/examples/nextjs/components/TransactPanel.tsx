'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type AnchorTransaction, type InteractiveTransaction, type IssuedAsset, type Nordstern, type PaymentSummary, type Session, isNordsternError,
} from '@nordstern/sdk';
import { describeError } from '@/lib/describe-error';
import { removeRecord, saveRecord } from '@/lib/payments-store';
import type { Wallet } from '@/lib/wallets';
import { ApprovalDialog } from './ApprovalDialog';
import { type Step, Timeline, toStep } from './Timeline';

type Problem = ReturnType<typeof describeError>;

export function TransactPanel({ client, session, wallet, asset, onRecordsChanged }: {
  client: Nordstern; session: Session; wallet: Wallet; asset: IssuedAsset; onRecordsChanged: () => void;
}) {
  const [amount, setAmount] = useState('10');
  const [flow, setFlow] = useState<InteractiveTransaction>();
  const [tx, setTx] = useState<AnchorTransaction>();
  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<Problem>();
  const [paid, setPaid] = useState<{ hash: string; ledger: number }>();
  const [summary, setSummary] = useState<PaymentSummary | null>(null);
  const decide = useRef<(ok: boolean) => void>(() => {});

  // Track the transaction until it reaches a final SEP-24 status (cancellable: leaving the page aborts the poll).
  useEffect(() => {
    if (!flow) return;
    const ac = new AbortController();
    setTx(undefined); setSteps([]); setPaid(undefined);
    (async () => {
      try {
        for await (const t of client.transactions.watch(session, flow, { intervalMs: 2500, timeoutMs: 30 * 60_000, signal: ac.signal })) {
          setTx(t); setSteps((s) => (s.at(-1)?.status === t.status ? s : [...s, toStep(t)]));
        }
      } catch (e) { if (!ac.signal.aborted) setProblem(describeError(e)); }
    })();
    return () => ac.abort();
  }, [client, session, flow]);

  const run = useCallback(async (label: string, fn: () => Promise<void>) => {
    setBusy(label); setProblem(undefined);
    try { await fn(); } catch (e) { setProblem(describeError(e)); } finally { setBusy(undefined); }
  }, []);

  const start = (kind: 'deposit' | 'withdrawal') => run(kind, async () => {
    const opts = { asset, amount: amount || undefined };
    setFlow(kind === 'deposit' ? await client.deposits.start(session, opts) : await client.withdrawals.start(session, opts));
  });

  const addTrustline = () => run('trust', async () => {
    const ok = window.confirm(`Add a trustline for ${asset.code}?\n\nIssuer:\n${asset.issuer}\n\nThis reserves 0.5 XLM and costs a small network fee.`);
    if (!ok) return;
    await client.deposits.addTrustline(session, asset, { wallet: wallet.adapter });
  });

  const pay = () => run('pay', async () => {
    if (!flow) return;
    try {
      const receipt = await client.withdrawals.pay(session, flow, {
        wallet: wallet.adapter,
        resolveTimeoutMs: 30_000,   // if the result is lost, stop waiting after 30s and report "unknown" (never "failed") so the UI is not stuck
        approve: (s) => new Promise<boolean>((resolve) => { decide.current = resolve; setSummary(s); }),
        // Written to storage BEFORE the payment is sent. If this throws, the SDK sends nothing.
        onBeforeSubmit: (rec) => { saveRecord(rec); onRecordsChanged(); },
      });
      removeRecord(receipt.hash); onRecordsChanged();
      setPaid(receipt);
    } catch (e) {
      // A definite failure means nothing was paid: forget the record. An UNKNOWN outcome keeps it for recovery.
      const hash = isNordsternError(e) ? (e as { hash?: string }).hash : undefined;
      const unknown = isNordsternError(e) && e.code === 'outcome_unknown';
      if (hash && !unknown) { removeRecord(hash); onRecordsChanged(); }
      throw e;
    }
  });

  const answer = (ok: boolean) => { setSummary(null); decide.current(ok); };
  const needsTrust = tx?.status === 'pending_trust';
  const payable = flow?.kind === 'withdrawal' && tx?.status === 'pending_user_transfer_start' && !paid;

  return (
    <>
      <div className="row">
        <label className="muted small">Amount ({asset.code})</label>
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label={`Amount in ${asset.code}`} />
        <button className="primary" disabled={!!busy || !!(flow && !tx?.terminal)} onClick={() => start('deposit')}>{busy === 'deposit' ? 'Starting…' : 'Start deposit'}</button>
        <button disabled={!!busy || !!(flow && !tx?.terminal)} onClick={() => start('withdrawal')}>{busy === 'withdrawal' ? 'Starting…' : 'Start withdrawal'}</button>
      </div>

      {flow && (
        <div style={{ marginTop: 16 }}>
          <div className="row">
            <span className="badge">{flow.kind}</span>
            <span className="mono muted">{flow.id}</span>
            {tx && <span className={`badge ${tx.phase === 'completed' ? 'ok' : tx.phase === 'failed' ? 'err' : 'warn'}`}>{tx.phase}</span>}
          </div>
          {tx?.status === 'incomplete' && (
            <div className="notice">
              <b>Finish in the anchor&apos;s page</b>
              KYC and payment details happen on the anchor&apos;s own site — this app never touches them.{' '}
              <button className="primary" onClick={() => window.open(flow.url, '_blank', 'noopener,noreferrer')}>Open anchor page ↗</button>
            </div>
          )}
          {needsTrust && (
            <div className="notice warn"><b>Trustline needed</b>The anchor can&apos;t send {asset.code} until your account trusts it.{' '}
              <button className="primary" disabled={!!busy} onClick={addTrustline}>{busy === 'trust' ? 'Adding…' : 'Add trustline'}</button></div>
          )}
          {payable && (
            <div className="notice"><b>Ready for your payment</b>Review the full details, then sign with your wallet.{' '}
              <button className="primary" disabled={!!busy} onClick={pay}>{busy === 'pay' ? 'Working…' : 'Review & pay'}</button></div>
          )}
          {paid && <div className="notice ok"><b>Payment confirmed</b>Ledger {paid.ledger}. <span className="mono">{paid.hash}</span></div>}
          {tx?.terminal && <div className={`notice ${tx.phase === 'completed' ? 'ok' : 'err'}`}><b>{tx.phase === 'completed' ? 'Completed' : `Ended: ${tx.status}`}</b>{tx.message ?? ''}
            {tx.amountOut && <> You receive {tx.amountOut.amount} {tx.amountOut.asset.kind === 'native' ? 'XLM' : tx.amountOut.asset.code}.</>}</div>}
          <Timeline steps={steps} />
        </div>
      )}

      {problem && (
        <div className={`notice ${problem.severity === 'warn' ? 'warn' : 'err'}`} role="alert"><b>{problem.title}</b>{problem.detail}{problem.hash && <div className="mono">hash {problem.hash}</div>}</div>
      )}
      <ApprovalDialog summary={summary} onDecision={answer} />
    </>
  );
}
