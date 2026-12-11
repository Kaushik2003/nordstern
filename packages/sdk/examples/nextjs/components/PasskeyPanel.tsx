'use client';
import { useState } from 'react';
import type { IssuedAsset, Nordstern, Session } from '@nordstern/sdk';
import { describeError } from '@/lib/describe-error';
import { type PasskeyWallet, addRecoveryKey, transferOut } from '@/lib/passkey';

/**
 * What a passkey smart wallet can do here: DEPOSIT (the anchor sends the asset to the wallet; no trustline) and keep funds safe
 * (recovery key + transfer out). Withdrawals from smart wallets are not supported yet: use a classic wallet for those.
 */
export function PasskeyPanel({ client, session, wallet, asset }: { client: Nordstern | undefined; session: Session; wallet: PasskeyWallet; asset: IssuedAsset }) {
  const [amount, setAmount] = useState('25');
  const [url, setUrl] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [note, setNote] = useState<string>();
  const [err, setErr] = useState<ReturnType<typeof describeError>>();
  const [backup, setBackup] = useState<{ secret: string; address: string }>();
  const [to, setTo] = useState(''); const [out, setOut] = useState('1');
  const run = async (what: string, fn: () => Promise<void>) => { setBusy(what); setErr(undefined); setNote(undefined); try { await fn(); } catch (e) { setErr(describeError(e)); } finally { setBusy(undefined); } };

  const deposit = () => run('deposit', async () => {
    if (!client) return;
    const tx = await client.deposits.start(session, { asset, amount });
    setUrl(tx.url.toString());
  });
  const token = async () => { const { Asset, Networks } = await import('@stellar/stellar-sdk'); return new Asset(asset.code, asset.issuer).contractId(Networks.TESTNET); };

  return (
    <div className="stack">
      <div className="notice"><b>Passkey wallet</b>Authenticated with SEP-45. Deposits go straight to your smart wallet (no trustline step). Withdrawals from a smart wallet are not available yet.</div>
      {err && <div className={`notice ${err.severity === 'warn' ? 'warn' : 'err'}`} role="alert"><b>{err.title}</b>{err.detail}</div>}
      {note && <div className="notice ok" role="status">{note}</div>}

      <div className="row">
        <label>Amount ({asset.code}) <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" style={{ width: 90 }} /></label>
        <button className="primary" disabled={busy === 'deposit'} onClick={deposit}>{busy === 'deposit' ? 'Starting…' : 'Start deposit'}</button>
        {url && <a href={url} target="_blank" rel="noreferrer">Open the anchor&apos;s deposit page ↗</a>}
      </div>

      <details>
        <summary><b>Keep your funds safe</b> (recovery key and exit)</summary>
        <p className="hint">Your passkey is the only key. If you lose every device that has it, funds are stranded unless you set up a backup. Add an offline recovery key now, and you can always send assets out.</p>
        <div className="row">
          <button disabled={busy === 'rk'} onClick={() => run('rk', async () => { const k = await addRecoveryKey(wallet, await token()); setBackup(k); setNote('Recovery key added. Store the secret OFFLINE: anyone holding it can move this asset out of the wallet.'); })}>{busy === 'rk' ? 'Adding…' : 'Add recovery key'}</button>
        </div>
        {backup && <div className="notice warn"><b>Save this recovery secret offline. It is shown once.</b><span className="mono" style={{ wordBreak: 'break-all' }}>{backup.secret}</span></div>}
        <div className="row" style={{ marginTop: 10 }}>
          <label>Send to (classic G… address) <input value={to} onChange={(e) => setTo(e.target.value.trim())} style={{ width: 360 }} placeholder="G…" /></label>
          <label>Amount <input value={out} onChange={(e) => setOut(e.target.value)} inputMode="decimal" style={{ width: 80 }} /></label>
          <button disabled={busy === 'out' || !/^G[A-Z2-7]{55}$/.test(to)} onClick={() => run('out', async () => { const h = await transferOut(wallet, await token(), to, Number(out)); setNote(`Sent. Transaction ${h.slice(0, 12)}…`); })}>{busy === 'out' ? 'Signing…' : 'Transfer out'}</button>
        </div>
      </details>
    </div>
  );
}
