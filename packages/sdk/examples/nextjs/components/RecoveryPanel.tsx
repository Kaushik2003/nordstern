'use client';
import { useState } from 'react';
import type { Nordstern, PaymentRecord, Session } from '@nordstern/sdk';
import { describeError } from '@/lib/describe-error';
import { removeRecord } from '@/lib/payments-store';

/**
 * Payments whose outcome we have not seen settle. They survive a reload because they were written BEFORE sending.
 * `recover()` re-checks each against the network; it never submits anything. Only a definite "did not happen"
 * result (or a confirmed one) clears a record.
 */
const label = (r: PaymentRecord) => `${r.amount} ${r.asset.split(':')[1]} to ${r.anchorId}, transaction ${r.anchorTransactionId}`;

export function RecoveryPanel({ client, session, records, onChange }: { client: Nordstern; session?: Session; records: PaymentRecord[]; onChange: () => void }) {
  const [busy, setBusy] = useState<string>();
  const [msg, setMsg] = useState<Record<string, { tone: 'ok' | 'warn' | 'err'; text: string }>>({});
  // Outcomes of records that were settled (and so removed from storage): kept on screen, otherwise the panel would unmount
  // together with its own "confirmed" message the moment the last record is cleared.
  const [settled, setSettled] = useState<Array<{ hash: string; label: string; tone: 'ok' | 'warn'; text: string }>>([]);
  if (!records.length && !settled.length) return null;

  async function check(rec: PaymentRecord) {
    if (!session) return;
    setBusy(rec.hash);
    try {
      const r = await client.withdrawals.recover(session, rec, { timeoutMs: 20_000 });
      setSettled((x) => [...x, { hash: rec.hash, label: label(rec), tone: 'ok', text: `The payment went through, in ledger ${r.ledger}. Do not pay again.` }]);
      removeRecord(rec.hash); onChange();
    } catch (e) {
      const d = describeError(e);
      const definitive = (e as { code?: string }).code === 'payment_failed';
      if (definitive) {
        setSettled((x) => [...x, { hash: rec.hash, label: label(rec), tone: 'ok', text: 'The payment did not happen and cannot happen later. It is safe to pay again.' }]);
        removeRecord(rec.hash); onChange();
      } else setMsg((m) => ({ ...m, [rec.hash]: { tone: 'warn', text: d.detail } }));
    } finally { setBusy(undefined); }
  }

  return (
    <section className="step" aria-labelledby="rec">
      <h2 id="rec">Payments to check</h2>
      <p className="hint">We do not know yet whether these went through. Sign in with the same wallet and anchor, then check each one before you pay again.</p>
      <div className="list">
        {settled.map((x) => (
          <div key={x.hash} className="item" style={{ alignItems: 'flex-start' }}>
            <div className="grow"><div><b>{x.label}</b></div><div className="mono muted">{x.hash}</div><div className={`notice ${x.tone}`}>{x.text}</div></div>
          </div>
        ))}
        {records.map((r) => {
          const usable = !!session && session.account === r.account && session.anchorId === r.anchorId;
          const m = msg[r.hash];
          return (
            <div key={r.hash} className="item" style={{ alignItems: 'flex-start' }}>
              <div className="grow">
                <div><b>{r.amount} {r.asset.split(':')[1]}</b> <span className="muted small">to {r.anchorId}, transaction {r.anchorTransactionId}</span></div>
                <div className="mono muted">{r.hash}</div>
                {m && <div className={`notice ${m.tone}`}>{m.text}</div>}
              </div>
              <button disabled={!usable || busy === r.hash} onClick={() => check(r)} title={usable ? '' : 'Sign in with the same wallet and anchor first'}>{busy === r.hash ? 'Checking…' : 'Check'}</button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
