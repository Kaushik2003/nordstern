'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type AnchorTransaction, type InteractiveTransaction, type IssuedAsset, type Nordstern, type PaymentSummary, type Session, type TrustlineSummary, isNordsternError,
} from '@nordstern/sdk';
import { describeError } from '@/lib/describe-error';
import { removeRecord, saveRecord } from '@/lib/payments-store';
import type { Wallet } from '@/lib/wallets';
import { ApprovalDialog } from './ApprovalDialog';
import { type Step, Timeline, statusLabel, toStep } from './Timeline';

type Problem = ReturnType<typeof describeError>;
type CanReceive = Awaited<ReturnType<Nordstern['deposits']['canReceive']>>;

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
  const [account, setAccount] = useState<CanReceive>();
  const [summary, setSummary] = useState<PaymentSummary | TrustlineSummary | null>(null);
  const decide = useRef<(ok: boolean) => void>(() => {});

  // Can the account hold this asset yet? Worth knowing before buying: without it the purchase waits in `pending_trust`.
  // If the check fails we say nothing, because the purchase itself will report the problem.
  // The result is ignored, not aborted, on unmount: the SDK shares one network check between callers, and aborting it fails them all.
  const checkAccount = useCallback(() => client.deposits.canReceive(session, asset).catch(() => undefined), [client, session, asset]);
  useEffect(() => { let stale = false; setAccount(undefined); void checkAccount().then((r) => { if (!stale) setAccount(r); }); return () => { stale = true; }; }, [checkAccount]);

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

  /** Show the summary and wait for the person to decide. */
  const ask = (s: PaymentSummary | TrustlineSummary) => new Promise<boolean>((resolve) => { decide.current = resolve; setSummary(s); });
  const answer = (ok: boolean) => { setSummary(null); decide.current(ok); };

  const start = (kind: 'deposit' | 'withdrawal') => run(kind, async () => {
    const opts = { asset, amount: amount || undefined };
    setFlow(kind === 'deposit' ? await client.deposits.start(session, opts) : await client.withdrawals.start(session, opts));
  });

  const addTrustline = () => run('trust', async () => {
    await client.deposits.addTrustline(session, asset, { wallet: wallet.adapter, approve: ask });
    setAccount(await checkAccount());
  });

  const pay = () => run('pay', async () => {
    if (!flow) return;
    try {
      const receipt = await client.withdrawals.pay(session, flow, {
        wallet: wallet.adapter,
        resolveTimeoutMs: 30_000,   // if the result is lost, stop waiting after 30s and report "unknown" (never "failed") so the UI is not stuck
        approve: ask,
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

  const trustButton = <button className="primary" disabled={!!busy} onClick={addTrustline}>{busy === 'trust' ? 'Adding…' : 'Add trustline'}</button>;
  const needsTrust = tx?.status === 'pending_trust';
  const payable = flow?.kind === 'withdrawal' && tx?.status === 'pending_user_transfer_start' && !paid;
  const open = !!flow && !tx?.terminal;
  const out = tx?.amountOut;

  return (
    <div className="stack">
      {account && !account.accountExists && <div className="notice warn"><b>Your account is not on the test network yet</b>It needs test XLM before it can hold {asset.code}.</div>}
      {account?.accountExists && !account.hasTrustline && !needsTrust && (
        <div className="notice"><b>Your account cannot hold {asset.code} yet</b>Add a trustline before you buy. It tells Stellar that your account accepts {asset.code} from this issuer.{trustButton}</div>
      )}
      {account?.hasTrustline && !flow && <p className="muted small">Your account can hold {asset.code}.</p>}

      <div className="row">
        <label>Amount in {asset.code}<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <button className="primary" disabled={!!busy || open} onClick={() => start('deposit')}>{busy === 'deposit' ? 'Starting…' : `Buy ${asset.code}`}</button>
        <button disabled={!!busy || open} onClick={() => start('withdrawal')}>{busy === 'withdrawal' ? 'Starting…' : `Sell ${asset.code}`}</button>
      </div>

      {flow && (
        <>
          <div className="row mid">
            <b>{flow.kind === 'deposit' ? 'Purchase' : 'Sale'}</b>
            {tx && <span className={`badge ${tx.phase === 'completed' ? 'ok' : tx.phase === 'failed' ? 'err' : 'warn'}`}>{tx.phase === 'completed' ? 'Completed' : tx.phase === 'failed' ? 'Not completed' : 'In progress'}</span>}
            <span className="mono muted">{flow.id}</span>
          </div>
          {tx?.status === 'incomplete' && (
            <div className="notice"><b>Finish on the anchor’s page</b>It opens in a new tab. Come back here when you are done.
              <button className="primary" onClick={() => window.open(flow.url, '_blank', 'noopener,noreferrer')}>Open the anchor’s page</button></div>
          )}
          {needsTrust && <div className="notice warn"><b>Your account must accept {asset.code}</b>The anchor is ready to send it, but cannot until you add a trustline.{trustButton}</div>}
          {payable && (
            <div className="notice"><b>Ready for your payment</b>You see every detail before your wallet signs.
              <button className="primary" disabled={!!busy} onClick={pay}>{busy === 'pay' ? 'Working…' : 'Review payment'}</button></div>
          )}
          {paid && <div className="notice ok"><b>Payment confirmed in ledger {paid.ledger}</b><span className="mono">{paid.hash}</span></div>}
          {tx?.terminal && (tx.phase !== 'completed' || tx.message || out) && (
            <div className={`notice ${tx.phase === 'completed' ? 'ok' : 'err'}`}><b>{statusLabel(tx.status)}</b>{tx.message}
              {out && <> {tx.phase === 'completed' ? 'You received' : 'Amount'} {out.amount} {out.asset.kind === 'native' ? 'XLM' : out.asset.code}.</>}</div>
          )}
          <Timeline steps={steps} />
        </>
      )}

      {problem && <div className={`notice ${problem.severity === 'warn' ? 'warn' : 'err'}`} role="alert"><b>{problem.title}</b>{problem.detail}{problem.hash && <div className="mono">{problem.hash}</div>}</div>}
      {summary && <ApprovalDialog summary={summary} onDecision={answer} />}
    </div>
  );
}
