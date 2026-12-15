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
      <p className="hint" style={{ margin: 0 }}>Purchases go straight to your passkey wallet, with no trustline to add. Passkey wallets cannot sell yet, so use Freighter for that.</p>
      {err && <div className={`notice ${err.severity === 'warn' ? 'warn' : 'err'}`} role="alert"><b>{err.title}</b>{err.detail}</div>}
      {note && <div className="notice ok" role="status">{note}</div>}

      <div className="row">
        <label>Amount in {asset.code}<input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" /></label>
        <button className="primary" disabled={busy === 'deposit'} onClick={deposit}>{busy === 'deposit' ? 'Starting…' : `Buy ${asset.code}`}</button>
      </div>
      {url && <p><a href={url} target="_blank" rel="noreferrer">Finish on the anchor&apos;s page</a> <span className="muted small">It opens in a new tab.</span></p>}

      <details>
        <summary>Back up this wallet or move funds out</summary>
        <div className="stack">
          <p className="hint" style={{ margin: 0 }}>Your passkey is the only key to this wallet. If you lose every device that has it, the funds are lost with it. A recovery key is your way back in.</p>
          <div className="row">
            <button disabled={busy === 'rk'} onClick={() => run('rk', async () => { const k = await addRecoveryKey(wallet, await token()); setBackup(k); setNote('Recovery key added.'); })}>{busy === 'rk' ? 'Adding…' : 'Add a recovery key'}</button>
          </div>
          {backup && <div className="notice warn"><b>Write this down and keep it offline. We show it once.</b>Anyone who has it can move {asset.code} out of this wallet.<div className="mono">{backup.secret}</div></div>}
          <div className="row">
            <label>Send to a Stellar address<input className="wide" value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="G…" /></label>
            <label>Amount in {asset.code}<input value={out} onChange={(e) => setOut(e.target.value)} inputMode="decimal" /></label>
            <button disabled={busy === 'out' || !/^G[A-Z2-7]{55}$/.test(to)} onClick={() => run('out', async () => { const h = await transferOut(wallet, await token(), to, Number(out)); setNote(`Sent. Transaction ${h.slice(0, 12)}…`); })}>{busy === 'out' ? 'Signing…' : 'Send'}</button>
          </div>
        </div>
      </details>
    </div>
  );
}
