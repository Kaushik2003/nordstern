'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { type Anchor, type IssuedAsset, type Nordstern, type PaymentRecord, type Quote, type Session, type UnavailableAnchor, fiatAsset, money, stellarAsset } from '@nordstern/sdk';
import { getClient } from '@/lib/client';
import { config } from '@/lib/config';
import { describeError } from '@/lib/describe-error';
import { listRecords } from '@/lib/payments-store';
import { type Wallet, connectFreighter, createDevWallet } from '@/lib/wallets';
import { type PasskeyWallet, connectPasskeyWallet, createPasskeyWallet, passkeyEnabled } from '@/lib/passkey';
import { PasskeyPanel } from './PasskeyPanel';
import { RecoveryPanel } from './RecoveryPanel';
import { TransactPanel } from './TransactPanel';

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-6)}`;

export function Demo() {
  const [boot] = useState<{ client?: Nordstern; error?: string }>(() => { try { return { client: getClient() }; } catch (e) { return { error: (e as Error).message }; } });
  const client = boot.client;
  const [wallet, setWallet] = useState<Wallet>();
  const [passkey, setPasskey] = useState<PasskeyWallet>();
  const [anchors, setAnchors] = useState<Anchor[]>();
  const [anchorId, setAnchorId] = useState<string>();
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('1000');
  const [quotes, setQuotes] = useState<Quote[]>();
  const [unavailable, setUnavailable] = useState<UnavailableAnchor[]>([]);
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState<ReturnType<typeof describeError>>();
  const [busy, setBusy] = useState<string>();
  const [records, setRecords] = useState<PaymentRecord[]>([]);
  const refreshRecords = useCallback(() => setRecords(listRecords()), []);

  useEffect(() => { refreshRecords(); }, [refreshRecords]);
  useEffect(() => {
    if (!client) return;
    const ac = new AbortController();
    client.anchors.list({ signal: ac.signal }).then((a) => { setAnchors(a); setAnchorId((cur) => cur ?? a.find((x) => x.available)?.id); })
      .catch((e) => { if (!ac.signal.aborted) setError(describeError(e)); });
    return () => ac.abort();
  }, [client]);

  const anchor = anchors?.find((a) => a.id === anchorId);
  const asset: IssuedAsset | undefined = useMemo(() => { const a = anchor?.assets.find((x) => x.issuer); return a ? stellarAsset(a.code, a.issuer!) : undefined; }, [anchor]);
  useEffect(() => { setQuotes(undefined); setSession(undefined); }, [anchorId]);

  const run = async (label: string, fn: () => Promise<void>) => { setBusy(label); setError(undefined); try { await fn(); } catch (e) { setError(describeError(e)); } finally { setBusy(undefined); } };

  const connect = (kind: 'freighter' | 'dev') => run('wallet', async () => { setSession(undefined); setWallet(await (kind === 'freighter' ? connectFreighter() : createDevWallet())); });
  const compare = () => run('quote', async () => {
    if (!client || !asset) return;
    const r = await client.quotes.compareDetailed(side === 'buy'
      ? { side, pay: money(fiatAsset('INR'), amount), asset, rail: anchor?.rails[0] ?? 'UPI' }
      : { side, send: money(asset, amount), fiat: fiatAsset('INR'), rail: anchor?.rails[0] ?? 'UPI' });
    setQuotes(r.quotes); setUnavailable(r.unavailable);
  });
  const connectPasskey = (create: boolean) => run('wallet', async () => { setSession(undefined); setWallet(undefined); setPasskey(await (create ? createPasskeyWallet() : connectPasskeyWallet())); });
  const authenticate = () => run('auth', async () => { if (client && anchorId) { const w = passkey ?? wallet; if (w) setSession(await client.sessions.open({ anchorId, wallet: w.adapter })); } });

  if (!client) return <div className="notice err"><b>Not configured</b>{boot.error}</div>;
  return (
    <>
      <header className="top">
        <h1>Nordstern SDK example</h1><span className="badge">testnet</span>
        <span className="spacer" />
        {passkey ? <span className="row"><span className="badge ok">passkey wallet (testnet)</span><span className="mono" title={passkey.address}>{short(passkey.address)}</span></span> : wallet ? <span className="row"><span className="badge ok">{wallet.kind === 'dev' ? 'dev wallet' : 'Freighter'}</span><span className="mono" title={wallet.address}>{short(wallet.address)}</span></span> : (
          <span className="row">
            <button className="primary" disabled={busy === 'wallet'} onClick={() => connect('freighter')}>Connect Freighter</button>
            {config.devWallet && <button onClick={() => connect('dev')} title="Throwaway in-browser key. Dev only.">Use dev wallet</button>}
            {passkeyEnabled() && <><button onClick={() => connectPasskey(true)} disabled={busy === 'wallet'} title="Creates a passkey on this device and a smart wallet (testnet, gas sponsored).">Create passkey wallet</button><button onClick={() => connectPasskey(false)} disabled={busy === 'wallet'}>Use passkey</button></>}
          </span>
        )}
      </header>
      {wallet?.kind === 'dev' && <div className="banner"><b>Dev wallet:</b> a throwaway key held in this tab. It exists so the flow can be tried against the simulator without an extension. Never enable it in production.</div>}
      {error && <div className={`notice ${error.severity === 'warn' ? 'warn' : 'err'}`} role="alert" style={{ marginBottom: 14 }}><b>{error.title}</b>{error.detail}</div>}

      <section className="card" aria-labelledby="s1">
        <h2 id="s1"><span className="n">1</span> Discover anchors</h2>
        <p className="hint">Nordstern-provisioned anchors on testnet, from the aggregator. Network and anchor identity are verified by the SDK.</p>
        {!anchors ? <span className="muted">Loading…</span> : !anchors.length ? <span className="muted">No anchors registered.</span> : (
          <div className="list">
            {anchors.map((a) => (
              <button key={a.id} className="item" aria-pressed={a.id === anchorId} onClick={() => setAnchorId(a.id)}>
                <div className="grow"><b>{a.name}</b><div className="muted small">{a.homeDomain} · {a.assets.map((x) => x.code).join(', ')} · {a.rails.join(', ')}</div></div>
                <span className={`badge ${a.available ? 'ok' : 'err'}`}>{a.available ? 'available' : 'down'}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className={`card ${asset ? '' : 'disabled'}`} aria-labelledby="s2">
        <h2 id="s2"><span className="n">2</span> Compare quotes</h2>
        <p className="hint">Indicative prices, ranked by what you receive after fees. The anchor sets the final price in its own flow.</p>
        <div className="row">
          <div className="seg" role="group" aria-label="Direction">
            <button aria-pressed={side === 'buy'} onClick={() => { setSide('buy'); setAmount('1000'); setQuotes(undefined); }}>Buy {asset?.code}</button>
            <button aria-pressed={side === 'sell'} onClick={() => { setSide('sell'); setAmount('10'); setQuotes(undefined); }}>Sell {asset?.code}</button>
          </div>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label={side === 'buy' ? 'Amount in INR' : `Amount in ${asset?.code}`} />
          <span className="muted small">{side === 'buy' ? 'INR to pay' : `${asset?.code ?? ''} to sell`}</span>
          <button className="primary" disabled={busy === 'quote'} onClick={compare}>{busy === 'quote' ? 'Comparing…' : 'Compare'}</button>
        </div>
        {unavailable.length > 0 && <div className="notice warn"><b>Not quoted right now</b>{unavailable.map((u) => `${u.anchorName || u.anchorId}: ${u.reason === 'price_check_pause' ? 'paused for a price check' : 'rate unavailable'}`).join(' · ')}</div>}
        {quotes && (quotes.length === 0 ? <div className="notice warn">All quotes had already expired — compare again.</div> : (
          <table style={{ marginTop: 14 }}>
            <thead><tr><th>#</th><th>Anchor</th><th>{side === 'buy' ? 'You pay' : 'You send'}</th><th>You receive</th><th>Fee</th><th>Limits</th><th>Price check</th><th /></tr></thead>
            <tbody>
              {quotes.map((q) => (
                <tr key={q.id}>
                  <td>{q.rank}</td><td><b>{q.anchorName || q.anchorId}</b><div className="muted small">~{q.settlementEstimateMinutes} min</div></td>
                  <td>{q.pay.amount} {q.pay.asset.kind === 'native' ? 'XLM' : q.pay.asset.code}</td>
                  <td><b>{q.receive.amount} {q.receive.asset.kind === 'native' ? 'XLM' : q.receive.asset.code}</b></td>
                  <td>{q.fee.amount} {asset?.code}</td>
                  <td className="small">{q.limits.source === 'unknown' ? <span className="badge warn">unknown</span> : `${q.limits.min ?? '–'} – ${q.limits.max ?? '–'}`}</td>
                  <td className="small"><PriceCheck quote={q} /></td>
                  <td><button className={q.anchorId === anchorId ? '' : 'primary'} disabled={q.anchorId === anchorId} onClick={() => setAnchorId(q.anchorId)}>{q.anchorId === anchorId ? 'Selected' : 'Use'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </section>

      <section className={`card ${(wallet || passkey) && anchor ? '' : 'disabled'}`} aria-labelledby="s3">
        <h2 id="s3"><span className="n">3</span> Authenticate (SEP-10)</h2>
        <p className="hint">Your wallet signs a challenge the SDK has fully validated. The session token stays inside the SDK and only goes to this anchor.</p>
        <div className="row">
          <button className="primary" disabled={busy === 'auth' || !!session} onClick={authenticate}>{busy === 'auth' ? 'Waiting for wallet…' : session ? 'Authenticated ✓' : `Authenticate with ${anchor?.name ?? 'anchor'}`}</button>
          {session && <span className="muted small">until {session.expiresAt.toLocaleTimeString()}</span>}
        </div>
      </section>

      <section className={`card ${session && (wallet || passkey) && asset ? '' : 'disabled'}`} aria-labelledby="s4">
        <h2 id="s4"><span className="n">4</span> Deposit or withdraw</h2>
        <p className="hint">The anchor&apos;s page handles KYC and payment details. For withdrawals the SDK builds and verifies the payment itself; your wallet only signs.</p>
        {session && passkey && asset && <PasskeyPanel client={client} session={session} wallet={passkey} asset={asset} />}
        {session && wallet && !passkey && asset && <TransactPanel client={client} session={session} wallet={wallet} asset={asset} onRecordsChanged={refreshRecords} />}
      </section>

      <RecoveryPanel client={client} session={session} records={records} onChange={refreshRecords} />
    </>
  );
}


/**
 * Advisory badge for the anchor-reported price-oracle context. It is NOT the price you will get (that is "You receive");
 * it says how this anchor's own rate compared with an independent reference, and is clearly labelled when that reference
 * is mainnet data shown for a testnet anchor.
 */
function PriceCheck({ quote }: { quote: Quote }) {
  const { reference, guard } = quote.rate;
  if (!guard && !reference) return <span className="muted">–</span>;
  const tone = guard?.status === 'ok' ? 'ok' : guard?.status === 'warn' || guard?.status === 'block' ? 'warn' : '';
  const label = guard ? guard.status.replace('_', ' ') : 'reference only';
  const cross = reference && reference.referenceNetwork !== reference.anchorNetwork;
  return (
    <span title="Independent market reference reported by the anchor. Context only: it is not the price you will get.">
      <span className={`badge ${tone}`}>{label}</span>
      {guard?.deviationBps != null && <span className="muted"> {guard.deviationBps} bps</span>}
      {reference && <div className="muted small">ref ₹{reference.inrPerUsdc}{cross ? ` (${reference.referenceNetwork} data)` : ''} · {reference.ageSeconds}s old · context only</div>}
    </span>
  );
}
