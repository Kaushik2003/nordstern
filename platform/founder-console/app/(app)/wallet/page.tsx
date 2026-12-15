'use client';

import { useEffect, useRef, useState } from 'react';
import { Keypair, Networks, Transaction } from '@stellar/stellar-sdk';
import { Check } from 'lucide-react';
import { Badge, Button, cn, errorText, Field, Input, Mono, PageHeader, Section } from '@nordstern/shared-ui';
import { useMyAnchors } from '@/lib/session';

type Tone = 'info' | 'success' | 'error';
interface Entry { time: string; tone: Tone; text: string }
interface Anchor { asset: string; auth: string; transfer: string }

const isLocal = (host: string) => /localhost|127\.0\.0\.1|sslip\.io/.test(host);
const read = (toml: string, key: string) => new RegExp(`^\\s*${key}\\s*=\\s*"([^"]+)"`, 'm').exec(toml)?.[1];
async function ok(res: Response, what: string) { if (!res.ok) throw new Error(`${what}. The anchor answered ${res.status}: ${(await res.text()).slice(0, 200)}`); return res; }

function Step({ n, title, desc, done, children }: { n: number; title: string; desc: string; done?: boolean; children: React.ReactNode }) {
  return (
    <li className="px-0 py-5">
      <div className="flex gap-4">
        <span aria-hidden className={cn('w-5 shrink-0 text-[26px] font-semibold leading-none tracking-[-0.03em] tabular-nums', done ? 'text-subtle' : 'text-ink')}>{done ? <Check className="mt-1 size-5" /> : n}</span>
        <div className="min-w-0 flex-1"><h2 className="text-base font-semibold tracking-[-0.01em]">{title}</h2><p className="mt-0.5 text-sm leading-relaxed text-subtle">{desc}</p><div className="mt-4 space-y-4">{children}</div></div>
      </div>
    </li>
  );
}

// Walks an anchor's public wallet protocol the way a customer's wallet would: find it, prove
// you own an account, then open a purchase or sale. Throwaway testnet keys only.
export default function TestWallet() {
  const { data } = useMyAnchors();
  const [domain, setDomain] = useState('');
  const [keys, setKeys] = useState({ pub: '', secret: '' });
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [funded, setFunded] = useState(false);
  const [jwt, setJwt] = useState('');
  const [flow, setFlow] = useState<{ url: string; id: string; status: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [log, setLog] = useState<Entry[]>([]);
  const poll = useRef<ReturnType<typeof setInterval>>(undefined);

  const say = (text: string, tone: Tone = 'info') => setLog((l) => [{ time: new Date().toLocaleTimeString('en-IN'), tone, text }, ...l]);
  const newKeys = () => { const k = Keypair.random(); setKeys({ pub: k.publicKey(), secret: k.secret() }); setFunded(false); setJwt(''); setFlow(null); };
  useEffect(() => { newKeys(); return () => clearInterval(poll.current); }, []);

  // Start on the founder's own running anchor when there is one.
  const own = data?.anchors.find((a) => a.status === 'active' && a.customerUrl)?.customerUrl;
  useEffect(() => { if (own) setDomain((d) => d || own.replace(/^https?:\/\//, '').replace(/\/.*$/, '')); }, [own]);

  async function run(name: string, fn: () => Promise<void>) {
    setBusy(name);
    try { await fn(); } catch (e) { say(errorText(e, 'That did not work.'), 'error'); } finally { setBusy(''); }
  }

  const find = () => run('find', async () => {
    setAnchor(null); setJwt(''); setFlow(null);
    const host = domain.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const url = `${isLocal(host) ? 'http' : 'https'}://${host}/.well-known/stellar.toml`;
    const toml = await (await ok(await fetch(url).catch(() => { throw new Error(`Could not reach ${url}. Check the address and that the anchor is running.`); }), 'Could not read the anchor’s file')).text();
    const auth = read(toml, 'WEB_AUTH_ENDPOINT'), transfer = read(toml, 'TRANSFER_SERVER_SEP0024');
    if (!auth || !transfer) throw new Error('The anchor’s file is missing its sign-in or transfer address.');
    const asset = read(toml, 'code') ?? 'USDC';
    setAnchor({ asset, auth, transfer });
    say(`Found the anchor. It issues ${asset}.`, 'success');
  });
  const fund = () => run('fund', async () => {
    const res = await fetch(`https://friendbot.stellar.org?addr=${keys.pub}`);
    if (!res.ok) throw new Error('Friendbot did not fund the account. It may already have test XLM.');
    setFunded(true); say('Added free test XLM to the account.', 'success');
  });
  const signIn = () => run('auth', async () => {
    const challenge = await (await ok(await fetch(`${anchor!.auth}?account=${keys.pub}`), 'Could not get a sign-in request')).json();
    const tx = new Transaction(challenge.transaction, Networks.TESTNET);
    tx.sign(Keypair.fromSecret(keys.secret));
    const res = await (await ok(await fetch(anchor!.auth, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ transaction: tx.toXDR() }) }), 'The anchor refused the signature')).json();
    setJwt(res.token); say('Signed in. The anchor accepted this wallet’s signature.', 'success');
  });
  const start = (kind: 'deposit' | 'withdraw') => run(kind, async () => {
    clearInterval(poll.current); setFlow(null);
    const headers = { Authorization: `Bearer ${jwt}` };
    const res = await (await ok(await fetch(`${anchor!.transfer}/transactions/${kind}/interactive`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ asset_code: anchor!.asset, account: keys.pub }) }), `Could not start the ${kind === 'deposit' ? 'purchase' : 'sale'}`)).json();
    setFlow({ url: res.url, id: res.id, status: 'incomplete' });
    say(`Started a ${kind === 'deposit' ? 'purchase' : 'sale'}. Continue in the anchor’s page.`, 'success');
    poll.current = setInterval(async () => {
      const r = await fetch(`${anchor!.transfer}/transactions/transaction?id=${res.id}`, { headers }).catch(() => null);
      if (!r?.ok) return;
      const { status } = (await r.json()).transaction;
      setFlow((f) => f && { ...f, status });
      if (status === 'completed' || status === 'error') { clearInterval(poll.current); say(status === 'completed' ? 'Completed.' : 'The anchor stopped this transaction with an error.', status === 'completed' ? 'success' : 'error'); }
    }, 4000);
  });

  return (
    <>
      <PageHeader title="Test wallet" desc="Try an anchor the way a customer’s wallet would. It uses a throwaway account on the Stellar test network." />
      <div className="grid grid-cols-1 items-start gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <Section flush>
          <ol className="divide-y divide-line">
            <Step n={1} title="Find the anchor" desc="Reads the public file every anchor serves at its address." done={!!anchor}>
              <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void find(); }}>
                <Field label="Anchor address" className="min-w-0 flex-1"><Input value={domain} onChange={(e) => { setDomain(e.target.value); setAnchor(null); setJwt(''); }} placeholder="yourname.nordstern.live" autoCapitalize="none" spellCheck={false} /></Field>
                <Button type="submit" variant={anchor ? 'outline' : 'default'} busy={busy === 'find'} disabled={!domain.trim() || !!busy}>Find</Button>
              </form>
            </Step>
            <Step n={2} title="Get a test account" desc="We made a new key pair in this browser. It is gone when you leave the page." done={funded}>
              <Mono className="block break-all rounded-md bg-surface px-3 py-2.5">{keys.pub || 'Creating…'}</Mono>
              <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => void fund()} busy={busy === 'fund'} disabled={!!busy || !keys.pub}>Add test XLM</Button><Button variant="ghost" onClick={newKeys} disabled={!!busy}>Make another</Button></div>
              <details className="text-sm"><summary className="w-fit text-brand-700 underline-offset-4 hover:underline">Use your own test keys</summary>
                <div className="mt-3 space-y-3">
                  <Field label="Public key"><Input className="font-mono text-[13px]" value={keys.pub} onChange={(e) => { setKeys({ ...keys, pub: e.target.value.trim() }); setJwt(''); }} /></Field>
                  <Field label="Secret key" hint="Testnet keys only. Never paste a key that holds real funds."><Input type="password" autoComplete="off" className="font-mono text-[13px]" value={keys.secret} onChange={(e) => { setKeys({ ...keys, secret: e.target.value.trim() }); setJwt(''); }} /></Field>
                </div>
              </details>
            </Step>
            <Step n={3} title="Sign in" desc="The wallet signs a message to prove it owns the account. Nothing is paid." done={!!jwt}>
              <Button variant={anchor && !jwt ? 'default' : 'outline'} onClick={() => void signIn()} busy={busy === 'auth'} disabled={!anchor || !!busy}>Sign in with this account</Button>
            </Step>
            <Step n={4} title="Buy or sell" desc="Opens the anchor’s own page, as it appears inside a wallet.">
              <div className="flex flex-wrap gap-2"><Button variant={jwt ? 'default' : 'outline'} onClick={() => void start('deposit')} busy={busy === 'deposit'} disabled={!jwt || !!busy}>Buy {anchor?.asset ?? 'USDC'}</Button><Button variant="outline" onClick={() => void start('withdraw')} busy={busy === 'withdraw'} disabled={!jwt || !!busy}>Sell {anchor?.asset ?? 'USDC'}</Button></div>
            </Step>
          </ol>
        </Section>

        <div className="space-y-12 lg:sticky lg:top-24">
          {flow && (
            <Section flush title="Anchor’s page" desc={<>Transaction <Mono>{flow.id}</Mono></>} action={<Badge tone={flow.status === 'completed' ? 'success' : flow.status === 'error' ? 'danger' : 'info'}>{flow.status.replace(/_/g, ' ')}</Badge>}>
              <iframe src={flow.url} title="Anchor’s page" className="h-[600px] w-full border-t border-line" />
            </Section>
          )}
          <Section title="What happened" flush>
            {log.length === 0 ? <p className="pb-5 text-sm text-subtle">Each request and its result will be listed here, newest first.</p> : (
              <ol aria-live="polite" className="max-h-80 divide-y divide-line overflow-y-auto border-t border-line">
                {log.map((l, i) => <li key={log.length - i} className="flex gap-4 px-0 py-2.5 text-sm"><time className="shrink-0 text-subtle tabular-nums">{l.time}</time><span className={cn('min-w-0 break-words', l.tone === 'success' && 'text-success', l.tone === 'error' && 'text-danger')}>{l.text}</span></li>)}
              </ol>
            )}
          </Section>
        </div>
      </div>
    </>
  );
}
