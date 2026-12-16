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
const code = (a: Quote['pay']['asset']) => (a.kind === 'native' ? 'XLM' : a.code);

/** One numbered step. Until it is ready it is a disabled fieldset and says what it is waiting for. */
function Step({ n, title, hint, waiting, done, children }: { n: number; title: string; hint: string; waiting?: string; done?: boolean; children: React.ReactNode }) {
  return (
    <fieldset className={`step ${waiting ? 'waiting' : ''} ${done ? 'done' : ''}`} disabled={!!waiting} aria-labelledby={`s${n}`}>
      <h2 id={`s${n}`}><span className="n" aria-hidden>{n}</span>{title}</h2>
      <p className="hint">{waiting ?? hint}</p>
      {!waiting && children}
    </fieldset>
  );
}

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
      .catch((e) => { if (!ac.signal.aborted) { setAnchors([]); setError(describeError(e)); } });
    return () => ac.abort();
  }, [client]);

  const anchor = anchors?.find((a) => a.id === anchorId);
  const asset: IssuedAsset | undefined = useMemo(() => { const a = anchor?.assets.find((x) => x.issuer); return a ? stellarAsset(a.code, a.issuer!) : undefined; }, [anchor]);
  useEffect(() => { setQuotes(undefined); setUnavailable([]); setSession(undefined); }, [anchorId]);

  const run = async (label: string, fn: () => Promise<void>) => { setBusy(label); setError(undefined); try { await fn(); } catch (e) { setError(describeError(e)); } finally { setBusy(undefined); } };

  const connect = (kind: 'freighter' | 'dev') => run('wallet', async () => { setSession(undefined); setWallet(await (kind === 'freighter' ? connectFreighter() : createDevWallet())); });
  const connectPasskey = (create: boolean) => run('wallet', async () => { setSession(undefined); setWallet(undefined); setPasskey(await (create ? createPasskeyWallet() : connectPasskeyWallet())); });
  const compare = () => run('quote', async () => {
    if (!client || !asset) return;
    const r = await client.quotes.compareDetailed(side === 'buy'
      ? { side, pay: money(fiatAsset('INR'), amount), asset, rail: anchor?.rails[0] ?? 'UPI' }
      : { side, send: money(asset, amount), fiat: fiatAsset('INR'), rail: anchor?.rails[0] ?? 'UPI' });
    setQuotes(r.quotes); setUnavailable(r.unavailable);
  });
  const active = passkey ?? wallet;
  const authenticate = () => run('auth', async () => { if (client && anchorId && active) setSession(await client.sessions.open({ anchorId, wallet: active.adapter })); });
  const pick = (s: 'buy' | 'sell') => { setSide(s); setAmount(s === 'buy' ? '1000' : '10'); setQuotes(undefined); setUnavailable([]); };

  if (!client) return <div className="notice err" role="alert"><b>This example is not configured</b>{boot.error}</div>;
  return (
    <>
      <header className="hero">
        <div>
          <h1>Buy or sell USDC through any NordStern anchor</h1>
          <p className="lede">Find an anchor, compare prices, then buy or sell from your own wallet. Nothing here uses real money.</p>
        </div>
        <img src="/art/scene-server.svg" alt="" className="hero-art" />
      </header>
      {error && <div className={`notice page-notice ${error.severity === 'warn' ? 'warn' : 'err'}`} role="alert"><b>{error.title}</b>{error.detail}</div>}

      <Step n={1} title="Choose an anchor" hint="An anchor swaps rupees for an asset on Stellar, and back. This list comes from the NordStern aggregator." done={!!anchor}>
        {!anchors ? <p className="muted" role="status">Loading anchors…</p> : !anchors.length ? <p className="muted">No anchors to show. Check that the aggregator is running.</p> : (
          <div className="list">
            {anchors.map((a) => (
              <button key={a.id} className="item" aria-pressed={a.id === anchorId} onClick={() => setAnchorId(a.id)}>
                <span className="grow"><b>{a.name}</b><span className="muted small">{a.homeDomain}. Offers {a.assets.map((x) => x.code).join(', ')} by {a.rails.join(', ')}.</span></span>
                <span className={`badge ${a.available ? 'ok' : 'err'}`}>{a.available ? 'Available' : 'Not available'}</span>
              </button>
            ))}
          </div>
        )}
      </Step>

      <Step n={2} title="Compare prices" hint="Ranked by what you receive after fees. These are estimates, and the anchor sets the final price on its own page." waiting={asset ? undefined : 'Choose an anchor first.'}>
        <div className="row">
          <div className="seg" role="group" aria-label="Buy or sell">
            <button aria-pressed={side === 'buy'} onClick={() => pick('buy')}>Buy {asset?.code}</button>
            <button aria-pressed={side === 'sell'} onClick={() => pick('sell')}>Sell {asset?.code}</button>
          </div>
          <label>{side === 'buy' ? 'You pay, in INR' : `You sell, in ${asset?.code}`}<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <button className="primary" disabled={busy === 'quote'} onClick={compare}>{busy === 'quote' ? 'Comparing…' : 'Compare prices'}</button>
        </div>
        {quotes && (quotes.length === 0 ? <div className="notice warn" style={{ marginTop: 16 }}>These prices have expired. Compare again.</div> : (
          <div className="scroll" tabIndex={0} role="region" aria-label="Prices">
            <table>
              <thead><tr><th>Anchor</th><th>{side === 'buy' ? 'You pay' : 'You send'}</th><th>You receive</th><th>Fee</th><th>Limits</th><th>Against the market</th><th><span className="muted">Choice</span></th></tr></thead>
              <tbody>
                {quotes.map((q) => (
                  <tr key={q.id}>
                    <td><b>{q.anchorName || q.anchorId}</b><div className="muted small">About {q.settlementEstimateMinutes} min</div></td>
                    <td>{q.pay.amount} {code(q.pay.asset)}</td>
                    <td><b>{q.receive.amount} {code(q.receive.asset)}</b></td>
                    <td>{q.fee.amount} {asset?.code}</td>
                    <td>{q.limits.source === 'unknown' ? <span className="muted">Not published</span> : `${q.limits.min ?? '0'} to ${q.limits.max ?? 'no limit'}`}</td>
                    <td><PriceCheck quote={q} /></td>
                    <td>{q.anchorId === anchorId ? <span className="badge">Chosen</span> : <button onClick={() => setAnchorId(q.anchorId)}>Choose</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {unavailable.length > 0 && <div className="notice warn" style={{ marginTop: 16 }}><b>Not quoting right now</b>{unavailable.map((u) => `${u.anchorName || u.anchorId}: ${u.reason === 'price_check_pause' ? 'paused while it checks its price' : 'no rate available'}`).join('. ')}.</div>}
      </Step>

      <Step n={3} title="Connect your wallet and sign in" hint="Your wallet signs a message to prove you own the account. Signing in does not move any money." waiting={anchor ? undefined : 'Choose an anchor first.'} done={!!session}>
        <div className="stack">
          {active ? (
            <p><b>{passkey ? 'Passkey wallet' : wallet?.kind === 'dev' ? 'Throwaway wallet' : 'Freighter'}</b> <span className="mono muted" title={active.address}>{short(active.address)}</span>{session && <span className="muted small">. Signed in to {anchor?.name} until {session.expiresAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.</span>}</p>
          ) : (
            <div className="row">
              <button className="primary" disabled={busy === 'wallet'} onClick={() => connect('freighter')}>Connect Freighter</button>
              {passkeyEnabled() && <><button onClick={() => connectPasskey(true)} disabled={busy === 'wallet'}>Create a passkey wallet</button><button onClick={() => connectPasskey(false)} disabled={busy === 'wallet'}>Use my passkey</button></>}
              {config.devWallet && <button onClick={() => connect('dev')}>Use a throwaway wallet</button>}
            </div>
          )}
          {wallet?.kind === 'dev' && <div className="notice warn">The throwaway wallet keeps its key in this tab, so you can try the simulator without an extension. Never turn it on in production.</div>}
          {active && !session && <div className="row"><button className="primary" disabled={busy === 'auth'} onClick={authenticate}>{busy === 'auth' ? 'Waiting for your wallet…' : `Sign in to ${anchor?.name}`}</button></div>}
        </div>
      </Step>

      <Step n={4} title="Buy or sell" hint="You give your identity and bank details on the anchor’s page, never here." waiting={session && active && asset ? undefined : 'Sign in first.'}>
        {session && passkey && asset && <PasskeyPanel client={client} session={session} wallet={passkey} asset={asset} />}
        {session && wallet && !passkey && asset && <TransactPanel client={client} session={session} wallet={wallet} asset={asset} onRecordsChanged={refreshRecords} />}
      </Step>

      <RecoveryPanel client={client} session={session} records={records} onChange={refreshRecords} />
    </>
  );
}

/**
 * How this anchor's own rate compared with an independent reference, as the anchor reported it. It is NOT the
 * price you will get (that is "You receive"), and it says so when the reference is mainnet data for a testnet anchor.
 */
function PriceCheck({ quote }: { quote: Quote }) {
  const { reference, guard } = quote.rate;
  if (!guard && !reference) return <span className="muted">Not reported</span>;
  const cross = reference && reference.referenceNetwork !== reference.anchorNetwork;
  return (
    <>
      {guard && <span className={`badge ${guard.status === 'ok' ? 'ok' : guard.status === 'warn' || guard.status === 'block' ? 'warn' : ''}`}>{guard.status === 'ok' ? 'In line' : guard.status === 'warn' || guard.status === 'block' ? 'Far from market' : 'Not checked'}</span>}
      {guard?.deviationBps != null && <span className="muted small"> {(guard.deviationBps / 100).toFixed(2)}% apart</span>}
      {reference && <div className="muted small">Market ₹{reference.inrPerUsdc}, {reference.ageSeconds}s ago{cross ? `, from ${reference.referenceNetwork}` : ''}</div>}
    </>
  );
}
