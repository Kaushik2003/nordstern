import { Account, Asset, Keypair, Memo, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import { Nordstern, QRPAY_TESTNET_USDC_ISSUER, QrPayClient, TransactionStateError, WalletRejectedError, type QrPayment, type WalletAdapter } from '../src/index.js';

// The SDK re-validates the provider-built transaction BEFORE a wallet is asked to sign and the signed one BEFORE it is submitted;
// the USDC issuer is pinned in the client, never taken from the server.
const NOW = Date.parse('2026-12-12T10:00:00Z'); const payer = Keypair.random(); const deposit = Keypair.random().publicKey(); const TOKEN = 'ns-customer-token-SECRET-0123456789';
const ISS = QRPAY_TESTNET_USDC_ISSUER; const MEMO = 'abc123def456';
const unsignedXdr = (o: { dest?: string; amount?: string; memo?: string; issuer?: string; ops?: number; maxTime?: number } = {}) => {
  const b = new TransactionBuilder(new Account(payer.publicKey(), '5'), { fee: '100', networkPassphrase: Networks.TESTNET, timebounds: { minTime: 0, maxTime: o.maxTime ?? Math.floor((NOW + 170_000) / 1000) } });
  for (let i = 0; i < (o.ops ?? 1); i++) b.addOperation(Operation.payment({ destination: o.dest ?? deposit, asset: new Asset('USDC', o.issuer ?? ISS), amount: o.amount ?? '2.1313699' }));
  return b.addMemo(Memo.text(o.memo ?? MEMO)).build().toXDR();
};
const view = (o: Partial<QrPayment> & { xdr?: string } = {}): QrPayment => ({
  id: 'p1', state: 'awaiting_payment', message: 'Review', reference: 'P1', fiatAmount: '50000', fiatCurrency: 'VND', exchangeRate: '25805', usdcAmount: '2.1313699',
  destination: { beneficiary: 'B', bank: 'Bank', accountMasked: '••••0018', country: 'VN' }, fees: null, payBy: new Date(NOW + 170_000).toISOString(), remainingSec: 170, canPay: true,
  xdrToSign: o.xdr ?? unsignedXdr(), txHash: null, fundsAtRisk: false, terms: { depositAddress: deposit, memo: MEMO, usdcIssuer: ISS, network: 'testnet', expiresAt: new Date(NOW + 170_000).toISOString() }, ...o,
} as QrPayment);
const wallet = (o: { signWith?: Keypair; mutate?: (xdr: string) => string; reject?: boolean } = {}): WalletAdapter & { asked: number } => {
  const w = { asked: 0, getPublicKey: async () => payer.publicKey(), signTransaction: async (xdr: string) => { w.asked++; if (o.reject) throw new Error('User declined'); const t = TransactionBuilder.fromXDR(o.mutate ? o.mutate(xdr) : xdr, Networks.TESTNET); t.sign(o.signWith ?? payer); return t.toXDR(); } };
  return w as WalletAdapter & { asked: number };
};
function server(handler: (path: string, init: RequestInit) => unknown) {
  const calls: { path: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => { const path = new URL(url).pathname; calls.push({ path, init }); const r: any = handler(path, init); return new Response(JSON.stringify(r.body ?? r), { status: r.status ?? 200, headers: r.headers }); }) as unknown as typeof fetch;
  return { fetchImpl, calls, client: new QrPayClient({ baseUrl: 'https://acme.example.com/biz', token: TOKEN, fetch: fetchImpl, now: () => NOW, sleep: async () => {} }) };
}
const submitOk = (p: QrPayment) => ({ ...p, state: 'submitted', xdrToSign: null });

describe('approve: nothing is signed or submitted unless it is exactly what was offered', () => {
  it('validates, signs, re-validates the signed XDR and submits once (token only in the Authorization header)', async () => {
    const p = view(); const s = server(() => submitOk(p)); const w = wallet(); const r = await s.client.approve(p, w); expect(r.state).toBe('submitted'); expect(w.asked).toBe(1);
    const call = s.calls[0]!; expect(call.path).toBe('/biz/customer/pay/payments/p1/submit'); expect((call.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    const sent = JSON.parse(String(call.init.body)).signedXdr as string; expect((TransactionBuilder.fromXDR(sent, Networks.TESTNET) as any).signatures).toHaveLength(1); expect(String(call.init.body)).not.toContain(TOKEN);
  });
  it.each<[string, Parameters<typeof unsignedXdr>[0]]>([
    ['attacker destination', { dest: Keypair.random().publicKey() }], ['one stroop too much', { amount: '2.1313700' }], ['wrong memo', { memo: 'zzzzzzzzzzzz' }],
    ['the MAINNET USDC issuer', { issuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN' }], ['a second operation', { ops: 2 }], ['a maxTime past the order expiry', { maxTime: Math.floor((NOW + 900_000) / 1000) }],
  ])('refuses to ask the wallet to sign a hostile order (%s)', async (_n, o) => {
    const s = server(() => submitOk(view())); const w = wallet(); await expect(s.client.approve(view({ xdr: unsignedXdr(o) }), w)).rejects.toBeInstanceOf(TransactionStateError); expect(w.asked).toBe(0); expect(s.calls).toHaveLength(0);
  });
  it('the USDC issuer is PINNED in the client: a server that names another issuer (even consistently) is refused', async () => {
    const other = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN'; const p = view({ xdr: unsignedXdr({ issuer: other }) }); p.terms!.usdcIssuer = other;
    const s = server(() => submitOk(p)); const w = wallet(); await expect(s.client.approve(p, w)).rejects.toThrow(/pins/); expect(w.asked).toBe(0);
  });
  it('never asks when the window is too short or already over (and the amount in the view cannot differ from the transaction)', async () => {
    const s = server(() => submitOk(view())); const w = wallet();
    const soon = view(); soon.terms!.expiresAt = new Date(NOW + 20_000).toISOString(); soon.xdrToSign = unsignedXdr({ maxTime: Math.floor((NOW + 20_000) / 1000) });
    await expect(s.client.approve(soon, w)).rejects.toThrow(/left|expired/); const gone = view(); gone.terms!.expiresAt = new Date(NOW - 1000).toISOString(); await expect(s.client.approve(gone, w)).rejects.toThrow();
    await expect(s.client.approve(view({ usdcAmount: '1.0000000' }), w)).rejects.toThrow(/amount/); expect(w.asked).toBe(0);
    await expect(s.client.approve(view({ state: 'completed', xdrToSign: null }), w)).rejects.toBeInstanceOf(TransactionStateError);
  });
  it('re-validates the SIGNED transaction: a wallet that returns a different body, the wrong signer, or an unsigned tx never reaches the server', async () => {
    const p = view();
    for (const w of [wallet({ mutate: () => unsignedXdr({ amount: '2.1313698' }) }), wallet({ signWith: Keypair.random() }), wallet({ mutate: () => unsignedXdr({ dest: Keypair.random().publicKey() }) })]) {
      const s = server(() => submitOk(p)); await expect(s.client.approve(p, w)).rejects.toBeInstanceOf(TransactionStateError); expect(s.calls).toHaveLength(0);
    }
    const s2 = server(() => submitOk(p)); const unsigned = { getPublicKey: async () => payer.publicKey(), signTransaction: async (x: string) => x } as WalletAdapter; await expect(s2.client.approve(p, unsigned)).rejects.toThrow(/signature/); expect(s2.calls).toHaveLength(0);
  });
  it('wallet rejection is typed; contract (C…) wallets are refused; a server error on submit is surfaced and the write is NOT retried', async () => {
    const s = server(() => ({})); await expect(s.client.approve(view(), wallet({ reject: true }))).rejects.toBeInstanceOf(WalletRejectedError);
    await expect(s.client.approve(view(), { getPublicKey: async () => 'C' + 'A'.repeat(55), signTransaction: async (x: string) => x })).rejects.toThrow(/classic/);
    const e = server(() => ({ status: 503, body: { error: 'down', code: 'provider_unavailable' } })); await expect(e.client.approve(view(), wallet())).rejects.toMatchObject({ context: { status: 503, apiCode: 'provider_unavailable' } }); expect(e.calls).toHaveLength(1);
  });
});

describe('transport: typed errors, no secret leakage, safe retries', () => {
  it('maps the server code, Retry-After, and never puts the token in an error', async () => {
    const s = server(() => ({ status: 429, body: { error: 'Too many payments started in the last minute.', code: 'rate_limited', retryAfterSec: 12 }, headers: { 'retry-after': '12' } }));
    const c = new QrPayClient({ baseUrl: 'https://acme.example.com/biz', token: TOKEN, fetch: s.fetchImpl, maxRetries: 0 } as any); const e: any = await c.create({ qr: 'q', fiatAmount: 1, country: 'VN', payerAddress: payer.publicKey() }).catch((x) => x);
    expect(e.code).toBe('rate_limited'); expect(JSON.stringify(e.toJSON())).not.toContain(TOKEN); expect(String(e.stack)).not.toContain(TOKEN); expect(s.calls).toHaveLength(1);                  // creating an order is never auto-retried
  });
  it('refuses plain http (except localhost), credentials in the URL, and a missing token', () => {
    expect(() => new QrPayClient({ baseUrl: 'http://acme.example.com', token: 't' })).toThrow(); expect(() => new QrPayClient({ baseUrl: 'https://u:p@acme.example.com', token: 't' })).toThrow(); expect(() => new QrPayClient({ baseUrl: 'https://acme.example.com', token: '' })).toThrow();
    expect(() => new QrPayClient({ baseUrl: 'http://localhost:3000/biz', token: 't' })).not.toThrow();
  });
  it('is available from the Nordstern client with its options', () => { expect(new Nordstern({ aggregatorUrl: 'https://agg.example.com' }).qrPay({ baseUrl: 'https://acme.example.com/biz', token: 't' })).toBeInstanceOf(QrPayClient); });
});

describe('track: polling is enough (no webhooks)', () => {
  it('refreshes until a terminal state, emitting each distinct state once; tolerates a transient refresh failure', async () => {
    const seq = ['submitted', 'onchain_confirmed', 'processing', 'processing', 'completed']; let i = 0; let failed = false;
    const s = server((path) => { if (path.endsWith('/refresh')) { if (i === 2 && !failed) { failed = true; return { status: 503, body: { error: 'x', code: 'provider_unavailable' } }; } return { ...view(), state: seq[Math.min(i++, seq.length - 1)] }; } return { ...view(), state: 'processing' }; });
    const seen: string[] = []; const fin = await new QrPayClient({ baseUrl: 'https://acme.example.com/biz', token: TOKEN, fetch: s.fetchImpl, maxRetries: 0, sleep: async () => {}, now: () => NOW } as any).track('p1', { onUpdate: (p) => seen.push(p.state), intervalMs: 500 });
    expect(fin.state).toBe('completed'); expect(seen).toEqual(['submitted', 'onchain_confirmed', 'processing', 'completed']);
  });
  it('needs_review is terminal and carries the funds-at-risk flag; timeout and abort are honoured', async () => {
    const s = server(() => ({ ...view(), state: 'needs_review', fundsAtRisk: true, message: 'may not be recoverable' })); const fin = await s.client.track('p1'); expect(fin).toMatchObject({ state: 'needs_review', fundsAtRisk: true });
    let t = NOW; const slow = server(() => ({ ...view(), state: 'processing' })); const c = new QrPayClient({ baseUrl: 'https://acme.example.com/biz', token: TOKEN, fetch: slow.fetchImpl, now: () => t, sleep: async () => { t += 1000; } });
    expect((await c.track('p1', { timeoutMs: 5000, intervalMs: 500 })).state).toBe('processing');
    const ac = new AbortController(); ac.abort(); await expect(s.client.track('p1', { signal: ac.signal })).rejects.toMatchObject({ code: 'aborted' });
  });
});
