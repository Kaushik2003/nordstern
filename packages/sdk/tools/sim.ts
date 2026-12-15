/**
 * ╔══════════════════════════════════════════════════════════════════════════════╗
 * ║  NORDSTERN DEV SIMULATOR — NOT A REAL ANCHOR, NOT A REAL NETWORK.             ║
 * ║  A loopback HTTP server that speaks just enough of the aggregator /v1 API,    ║
 * ║  SEP-1/10/24 and Horizon for the SDK, the integration suite and the example   ║
 * ║  app to run over REAL sockets (CORS, redirects, timeouts) without a deployed  ║
 * ║  stack. It proves SDK <-> HTTP plumbing ONLY. It does NOT verify B6: the      ║
 * ║  behaviour of a real provisioned anchor / Anchor Platform / Horizon.          ║
 * ╚══════════════════════════════════════════════════════════════════════════════╝
 * Two "anchors" live on one port, told apart by Host (127.0.0.1 vs localhost).
 */
import { pathToFileURL } from 'node:url';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import BigNumber from 'bignumber.js';
import { Keypair, Networks, StrKey, Transaction, TransactionBuilder, WebAuth } from '@stellar/stellar-sdk';

const PASS = Networks.TESTNET;
const seedKey = (label: string) => Keypair.fromRawEd25519Seed(createHash('sha256').update(`nordstern-sim:${label}`).digest());
export const SIM_ISSUER = seedKey('issuer').publicKey();
const UUID_RE = /^[0-9a-f-]{36}$/i;

interface SimAnchor { id: string; name: string; host: string; rate: string; feePct: string; signer: Keypair; vault: Keypair }
interface Line { balance: BigNumber }
interface Acct { seq: bigint; native: BigNumber; usdc?: Line }
interface Tx { id: string; kind: 'deposit' | 'withdrawal'; anchor: SimAnchor; account: string; status: string; amount?: string; memo: string; startedAt: string; updatedAt: string; polls: number; stellarTx?: string; completedAt?: string }

export interface Sim {
  origin: string; port: number;
  aggregatorUrl: string; horizonUrl: string; controlUrl: string;
  anchorIds: string[];
  accounts: Map<string, Acct>;
  close(): Promise<void>;
}

export async function startSim(o: { port?: number; log?: boolean; newAccountsTrustUsdc?: boolean } = {}): Promise<Sim> {
  const server = http.createServer();
  await new Promise<void>((r) => server.listen(o.port ?? 0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const mk = (id: string, name: string, host: string, rate: string, feePct: string): SimAnchor => ({ id, name, host: `${host}:${port}`, rate, feePct, signer: seedKey(`${id}:sign`), vault: seedKey(`${id}:vault`) });
  const anchors = [mk('sim-alpha', 'Sim Alpha (DEV SIMULATOR)', '127.0.0.1', '90', '0'), mk('sim-beta', 'Sim Beta (DEV SIMULATOR)', 'localhost', '91', '0.02')];
  const byHost = (h?: string) => anchors.find((a) => a.host === h);

  const accounts = new Map<string, Acct>();
  const txs = new Map<string, Tx>();
  const tokens = new Map<string, { account: string; host: string }>();
  const applied = new Map<string, { ledger: number }>();
  const quotes = new Map<string, any>();
  let ledger = 5000;
  /** Fault injection for recovery drills: `submit` drops the connection (optionally AFTER applying); `lookupFailures` makes hash lookups 503. */
  const faults: { submit?: 'drop' | 'drop_applied'; lookupFailures: number } = { lookupFailures: 0 };
  for (const a of anchors) accounts.set(a.vault.publicKey(), { seq: 1n, native: new BigNumber(100), usdc: { balance: new BigNumber('1000000') } });
  const acct = (addr: string): Acct => {
    let a = accounts.get(addr);
    if (!a) { a = { seq: 1_000_000n, native: new BigNumber(100), ...(o.newAccountsTrustUsdc ? { usdc: { balance: new BigNumber(0) } } : {}) }; accounts.set(addr, a); }   // Friendbot-like auto-funding
    return a;
  };
  const horizonAccount = (addr: string) => {
    const a = acct(addr);
    return {
      sequence: String(a.seq), subentry_count: a.usdc ? 1 : 0,
      balances: [
        ...(a.usdc ? [{ asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: SIM_ISSUER, balance: a.usdc.balance.toFixed(7), selling_liabilities: '0.0000000' }] : []),
        { asset_type: 'native', balance: a.native.toFixed(7), selling_liabilities: '0.0000000' },
      ],
    };
  };
  const now = () => Math.floor(Date.now() / 1000);
  const iso = () => new Date().toISOString();

  // ── helpers ──
  const send = (res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, { 'content-type': typeof body === 'string' ? (headers['content-type'] ?? 'text/plain') : 'application/json', ...headers });
    res.end(text);
  };
  const readBody = (req: http.IncomingMessage) => new Promise<string>((resolve) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => resolve(b)); });
  const apiError = (res: http.ServerResponse, status: number, code: string, message: string, details?: unknown) => send(res, status, { error: { code, message, ...(details ? { details } : {}) } });

  // ── quotes (same maths as the aggregator, decimal-exact) ──
  const quoteFor = (a: SimAnchor, side: 'buy' | 'sell', amount: BigNumber) => {
    const rate = new BigNumber(a.rate), pct = new BigNumber(a.feePct);
    if (side === 'buy') {
      const gross = amount.dividedBy(rate).decimalPlaces(7, BigNumber.ROUND_DOWN);
      const fee = gross.times(pct).decimalPlaces(7, BigNumber.ROUND_UP);
      return { fiat: amount, asset: gross.minus(fee), fee };
    }
    const fee = amount.times(pct).decimalPlaces(7, BigNumber.ROUND_UP);
    return { fiat: amount.minus(fee).times(rate).decimalPlaces(2, BigNumber.ROUND_DOWN), asset: amount, fee };
  };
  const usdcRef = { kind: 'stellar', code: 'USDC', issuer: SIM_ISSUER };
  const inrRef = { kind: 'fiat', code: 'INR' };

  const txJson = (t: Tx) => {
    const feeStr = '0.0000000';
    const base: Record<string, unknown> = {
      id: t.id, kind: t.kind, status: t.status, started_at: t.startedAt, updated_at: t.updatedAt, kyc_verified: t.status !== 'incomplete',
      more_info_url: `http://${t.anchor.host}/sep24/interactive?transaction_id=${t.id}&info=1`,
      ...(t.completedAt ? { completed_at: t.completedAt } : {}), ...(t.stellarTx ? { stellar_transaction_id: t.stellarTx } : {}),
    };
    const amt = t.amount ? new BigNumber(t.amount) : undefined;
    if (t.kind === 'withdrawal') {
      Object.assign(base, { from: t.account });
      if (amt && t.status !== 'incomplete') {
        const q = quoteFor(t.anchor, 'sell', amt);
        Object.assign(base, { amount_in: amt.toFixed(7), amount_in_asset: `stellar:USDC:${SIM_ISSUER}`, amount_out: q.fiat.toFixed(2), amount_out_asset: 'iso4217:INR', fee_details: { total: q.fee.toFixed(7), asset: `stellar:USDC:${SIM_ISSUER}` } });
        Object.assign(base, { withdraw_anchor_account: t.anchor.vault.publicKey(), withdraw_memo: t.memo, withdraw_memo_type: 'id' });
      }
    } else {
      Object.assign(base, { to: t.account });
      if (amt && t.status !== 'incomplete') {
        const q = quoteFor(t.anchor, 'buy', amt.times(t.anchor.rate));
        Object.assign(base, { amount_in: q.fiat.toFixed(2), amount_in_asset: 'iso4217:INR', amount_out: amt.toFixed(7), amount_out_asset: `stellar:USDC:${SIM_ISSUER}`, fee_details: { total: feeStr, asset: `stellar:USDC:${SIM_ISSUER}` } });
      }
    }
    return base;
  };
  const setStatus = (t: Tx, s: string) => { t.status = s; t.updatedAt = iso(); t.polls = 0; if (s === 'completed') t.completedAt = t.updatedAt; };
  /** Each poll nudges a transaction along, deterministically (no timers). */
  const advance = (t: Tx) => {
    t.polls++;
    const a = acct(t.account);
    if (t.kind === 'deposit') {
      if (t.status === 'pending_user_transfer_start' && t.polls >= 2) setStatus(t, 'pending_anchor');
      else if (t.status === 'pending_anchor' && t.polls >= 2) setStatus(t, a.usdc ? 'pending_stellar' : 'pending_trust');
      else if (t.status === 'pending_trust' && a.usdc) setStatus(t, 'pending_stellar');
      else if (t.status === 'pending_stellar' && t.polls >= 1) {
        a.usdc!.balance = a.usdc!.balance.plus(t.amount!); t.stellarTx = randomBytes(32).toString('hex'); setStatus(t, 'completed');
      }
    } else {
      if (t.status === 'pending_anchor' && t.polls >= 2) setStatus(t, 'pending_external');
      else if (t.status === 'pending_external' && t.polls >= 1) setStatus(t, 'completed');
    }
  };

  // ── SEP-10 / token auth ──
  const jwt = (claims: Record<string, unknown>) => `${Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${randomBytes(16).toString('base64url')}`;
  const authed = (req: http.IncomingMessage, host: string) => {
    const t = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1];
    const s = t ? tokens.get(t) : undefined;
    return s && s.host === host ? s : undefined;    // a token is only good at the anchor that issued it
  };

  // ── Horizon: apply a signed transaction ──
  const applyTx = (xdr: string): { ok: true; hash: string } | { ok: false; codes: { transaction: string; operations?: string[] } } => {
    let tx: Transaction;
    try { const p = TransactionBuilder.fromXDR(xdr, PASS); if (!(p instanceof Transaction)) throw new Error(); tx = p; } catch { return { ok: false, codes: { transaction: 'tx_malformed' } }; }
    const hash = tx.hash().toString('hex');
    if (applied.has(hash)) return { ok: false, codes: { transaction: 'tx_bad_seq' } };
    const src = acct(tx.source);
    if (!tx.signatures.some((s) => Keypair.fromPublicKey(tx.source).verify(tx.hash(), s.signature()))) return { ok: false, codes: { transaction: 'tx_bad_auth' } };
    if (BigInt(tx.sequence) !== src.seq + 1n) return { ok: false, codes: { transaction: 'tx_bad_seq' } };
    const maxTime = Number(tx.timeBounds?.maxTime ?? 0);
    if (maxTime !== 0 && maxTime < now()) return { ok: false, codes: { transaction: 'tx_too_late' } };
    const fee = new BigNumber(tx.fee).dividedBy(1e7);
    if (src.native.lt(fee)) return { ok: false, codes: { transaction: 'tx_insufficient_balance' } };
    // dry-run the ops on copies, then commit
    const trial = new Map<string, Acct>();
    const get = (a: string) => { let x = trial.get(a); if (!x) { const r = acct(a); x = { seq: r.seq, native: r.native, usdc: r.usdc ? { balance: r.usdc.balance } : undefined }; trial.set(a, x); } return x; };
    get(tx.source).native = get(tx.source).native.minus(fee);
    for (const op of tx.operations) {
      const opSrc = op.source ?? tx.source;
      if (op.type === 'changeTrust') {
        const line = op.line as any;
        if (line.getCode?.() !== 'USDC' || line.getIssuer?.() !== SIM_ISSUER) return { ok: false, codes: { transaction: 'tx_failed', operations: ['op_no_issuer'] } };
        const a = get(opSrc); a.usdc ??= { balance: new BigNumber(0) };
      } else if (op.type === 'payment') {
        const asset = op.asset;
        if (asset.isNative()) { get(opSrc).native = get(opSrc).native.minus(op.amount); get(op.destination).native = get(op.destination).native.plus(op.amount); continue; }
        if (asset.getCode() !== 'USDC' || asset.getIssuer() !== SIM_ISSUER) return { ok: false, codes: { transaction: 'tx_failed', operations: ['op_no_trust'] } };
        const from = get(opSrc), to = get(op.destination);
        if (!from.usdc || !to.usdc) return { ok: false, codes: { transaction: 'tx_failed', operations: ['op_no_trust'] } };
        if (from.usdc.balance.lt(op.amount)) return { ok: false, codes: { transaction: 'tx_failed', operations: ['op_underfunded'] } };
        from.usdc.balance = from.usdc.balance.minus(op.amount); to.usdc.balance = to.usdc.balance.plus(op.amount);
      } else return { ok: false, codes: { transaction: 'tx_failed', operations: ['op_not_supported'] } };
    }
    for (const [addr, v] of trial) { const real = acct(addr); real.native = v.native; real.usdc = v.usdc; }
    src.seq += 1n;
    applied.set(hash, { ledger: ++ledger });
    // An anchor "sees" a payment to its vault with the right memo.
    for (const op of tx.operations) {
      if (op.type !== 'payment') continue;
      const t = [...txs.values()].find((x) => x.kind === 'withdrawal' && x.status === 'pending_user_transfer_start' && x.anchor.vault.publicKey() === op.destination && x.account === tx.source && tx.memo.type === 'id' && String(tx.memo.value) === x.memo && new BigNumber(x.amount ?? -1).isEqualTo(op.amount));
      if (t) { t.stellarTx = hash; setStatus(t, 'pending_anchor'); }
    }
    return { ok: true, hash };
  };

  // ── the server ──
  server.on('request', async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'x'}`);
    const host = req.headers.host ?? '';
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, idempotency-key', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-max-age': '600' };
    const orig = res.writeHead.bind(res);
    (res as any).writeHead = (status: number, headers: Record<string, string> = {}) => orig(status, { ...cors, ...headers });
    if (o.log) console.log(`[sim] ${req.method} ${host}${url.pathname}`);
    try {
      if (req.method === 'OPTIONS') return send(res, 204, '');
      const p = url.pathname;

      // ---------------- aggregator (/agg/v1) ----------------
      if (p.startsWith('/agg/v1/')) {
        const v = p.slice('/agg/v1/'.length);
        const view = (a: SimAnchor) => ({
          id: a.id, name: a.name, homeDomain: a.host, network: 'testnet', status: 'active', available: true, regions: ['India'],
          assets: [{ code: 'USDC', issuer: SIM_ISSUER }], rails: ['UPI'], settlementModel: 'instant', limits: { min: '1', max: '100000', source: 'registry' },
          stellarTomlUrl: `http://${a.host}/.well-known/stellar.toml`,
        });
        if (v === 'anchors' && req.method === 'GET') {
          const asset = url.searchParams.get('asset'), rail = url.searchParams.get('rail');
          return send(res, 200, { network: 'testnet', anchors: anchors.filter((a) => (!asset || asset === 'USDC') && (!rail || rail === 'UPI')).map(view) });
        }
        const one = /^anchors\/([a-z0-9-]+)$/.exec(v);
        if (one && req.method === 'GET') { const a = anchors.find((x) => x.id === one[1]); return a ? send(res, 200, view(a)) : apiError(res, 404, 'anchor_not_found', 'Anchor not found'); }
        if (v === 'quotes' && req.method === 'POST') {
          const b = JSON.parse((await readBody(req)) || '{}');
          if (b.fiat !== 'INR') return apiError(res, 400, 'unsupported_currency', 'Only INR is supported');
          if (b.asset?.code !== 'USDC' || (b.asset.issuer && b.asset.issuer !== SIM_ISSUER)) return apiError(res, 404, 'no_eligible_anchor', 'No anchor supports that asset, rail or region');
          const amt = new BigNumber(b.amount);
          if (!amt.isFinite() || amt.lte(0)) return apiError(res, 400, 'invalid_request', 'bad amount');
          const out = anchors.map((a) => {
            const q = quoteFor(a, b.side, amt);
            if (q.asset.lte(0) || q.fiat.lte(0)) return undefined;
            const id = randomUUID();
            const fiat = { asset: inrRef, amount: q.fiat.toFixed(2) }, asset = { asset: usdcRef, amount: q.asset.toFixed(7) };
            const quote = { id, side: b.side, anchorId: a.id, anchorName: a.name, binding: false, pay: b.side === 'buy' ? fiat : asset, receive: b.side === 'buy' ? asset : fiat,
              fee: { asset: usdcRef, amount: q.fee.toFixed(7) }, rate: { inrPerUnit: a.rate, source: 'anchor:sim' }, limits: { min: '1', max: '100000', source: 'anchor' },
              settlementEstimateMinutes: 5, expiresAt: new Date(Date.now() + 300_000).toISOString(), rank: 0, score: 0 };
            quotes.set(id, quote); return quote;
          }).filter(Boolean) as any[];
          out.sort((x, y) => new BigNumber(y.receive.amount).comparedTo(x.receive.amount) ?? 0).forEach((q, i) => (q.rank = i + 1));
          return send(res, 200, { network: 'testnet', quotes: out });
        }
        const gq = /^quotes\/([0-9a-f-]{36})$/i.exec(v);
        if (gq && req.method === 'GET') { const q = quotes.get(gq[1]!); return q ? send(res, 200, { network: 'testnet', expired: false, ...q }) : apiError(res, 404, 'quote_not_found', 'Quote not found'); }
        return apiError(res, 404, 'not_found', 'Not found');
      }

      // ---------------- Horizon (/horizon) ----------------
      if (p === '/horizon' || p.startsWith('/horizon/')) {
        const h = p.slice('/horizon'.length) || '/';
        const miss = () => send(res, 404, { type: 'x', title: 'Resource Missing', status: 404 });
        if (h === '/' && req.method === 'GET') return send(res, 200, { network_passphrase: PASS, horizon_version: 'sim' });
        const am = /^\/accounts\/(G[A-Z2-7]{55})$/.exec(h);
        if (am && req.method === 'GET') return StrKey.isValidEd25519PublicKey(am[1]!) ? send(res, 200, horizonAccount(am[1]!)) : miss();
        const tm = /^\/transactions\/([0-9a-f]{64})$/.exec(h);
        if (tm && req.method === 'GET') {
          if (faults.lookupFailures > 0) { faults.lookupFailures--; return send(res, 503, { title: 'Service Unavailable', status: 503 }); }
          const t = applied.get(tm[1]!); return t ? send(res, 200, { hash: tm[1], successful: true, ledger: t.ledger }) : miss();
        }
        if (h === '/transactions' && req.method === 'POST') {
          const xdr = new URLSearchParams(await readBody(req)).get('tx') ?? '';
          if (faults.submit === 'drop') { req.socket.destroy(); return; }
          const r = applyTx(xdr);
          if (faults.submit === 'drop_applied') { req.socket.destroy(); return; }   // it landed, but the client never hears
          return r.ok ? send(res, 200, { hash: r.hash, successful: true, ledger: applied.get(r.hash)!.ledger }) : send(res, 400, { title: 'Transaction Failed', status: 400, extras: { result_codes: r.codes } });
        }
        return miss();
      }

      // ---------------- dev control ----------------
      if (p === '/sim/complete') {   // "the user finished KYC + details in the interactive page"
        const form = new URLSearchParams(req.method === 'POST' ? await readBody(req) : url.searchParams.toString());
        const t = txs.get(form.get('id') ?? '');
        if (!t) return send(res, 404, 'unknown transaction', { 'content-type': 'text/plain' });
        if (t.status === 'incomplete') {
          t.amount ||= new BigNumber(form.get('amount') || '10').toFixed(7);
          setStatus(t, 'pending_user_transfer_start');
        }
        return send(res, 200, `<!doctype html><meta charset=utf-8><body style="font:16px system-ui;padding:2rem"><h2>Done (simulated)</h2><p>You can close this window and return to the app.</p>`, { 'content-type': 'text/html' });
      }
      if (p === '/sim/fault') {
        const q = url.searchParams; faults.submit = (q.get('submit') as 'drop' | 'drop_applied' | null) ?? undefined; faults.lookupFailures = Number(q.get('lookupFailures') ?? 0);
        return send(res, 200, faults);
      }
      if (p === '/sim/state') return send(res, 200, { txs: [...txs.values()].map((t) => ({ id: t.id, kind: t.kind, status: t.status })), applied: applied.size });

      // ---------------- the anchor (by Host) ----------------
      const a = byHost(host);
      if (!a) return send(res, 404, 'unknown host', { 'content-type': 'text/plain' });
      if (p === '/.well-known/stellar.toml') {
        return send(res, 200, `NETWORK_PASSPHRASE="${PASS}"\nSIGNING_KEY="${a.signer.publicKey()}"\nWEB_AUTH_ENDPOINT="http://${a.host}/auth"\nTRANSFER_SERVER_SEP0024="http://${a.host}/sep24"\n\n[DOCUMENTATION]\nORG_NAME="${a.name}"\n`, { 'content-type': 'text/plain' });
      }
      if (p === '/auth' && req.method === 'GET') {
        const account = url.searchParams.get('account') ?? '';
        if (!StrKey.isValidEd25519PublicKey(account)) return send(res, 400, { error: 'invalid account' });
        if (url.searchParams.get('home_domain') !== a.host) return send(res, 400, { error: 'invalid home_domain' });
        return send(res, 200, { transaction: WebAuth.buildChallengeTx(a.signer, account, a.host, 300, PASS, a.host), network_passphrase: PASS });
      }
      if (p === '/auth' && req.method === 'POST') {
        const { transaction } = JSON.parse((await readBody(req)) || '{}');
        try {
          const { clientAccountID } = WebAuth.readChallengeTx(transaction, a.signer.publicKey(), PASS, a.host, a.host);
          WebAuth.verifyChallengeTxSigners(transaction, a.signer.publicKey(), PASS, [clientAccountID], a.host, a.host);
          const iat = now();
          const token = jwt({ iss: `http://${a.host}`, sub: clientAccountID, iat, exp: iat + 3600, jti: randomUUID() });
          tokens.set(token, { account: clientAccountID, host: a.host });
          return send(res, 200, { token });
        } catch (e) { return send(res, 400, { error: (e as Error).message }); }
      }
      if (p === '/sep24/info') return send(res, 200, { deposit: { USDC: { enabled: true } }, withdraw: { USDC: { enabled: true } }, fee: { enabled: false } });
      const start = /^\/sep24\/transactions\/(deposit|withdraw)\/interactive$/.exec(p);
      if (start && req.method === 'POST') {
        const who = authed(req, a.host); if (!who) return send(res, 403, { type: 'authentication_required' });
        const b = JSON.parse((await readBody(req)) || '{}');
        if (b.asset_code !== 'USDC' || (b.asset_issuer && b.asset_issuer !== SIM_ISSUER)) return send(res, 400, { error: 'asset not supported' });
        if (b.account !== who.account) return send(res, 403, { error: 'account does not match the token' });
        const id = `sim-${randomBytes(6).toString('hex')}`;
        txs.set(id, { id, kind: start[1] === 'deposit' ? 'deposit' : 'withdrawal', anchor: a, account: who.account, status: 'incomplete', amount: b.amount ? new BigNumber(b.amount).toFixed(7) : undefined,
          memo: String(BigInt('0x' + randomBytes(6).toString('hex'))), startedAt: iso(), updatedAt: iso(), polls: 0 });
        return send(res, 200, { type: 'interactive_customer_info_needed', url: `http://${a.host}/sep24/interactive?transaction_id=${id}`, id });
      }
      if (p === '/sep24/interactive' && req.method === 'GET') {
        const id = url.searchParams.get('transaction_id') ?? '';
        const t = txs.get(id);
        const page = (inner: string) => `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>${a.name}</title><body style="font:16px system-ui;max-width:28rem;margin:2rem auto;padding:0 1rem">
          <p style="background:#fff3cd;padding:.5rem .75rem;border-radius:.5rem;font-size:13px"><b>DEV SIMULATOR</b> — not a real anchor. No real KYC, no real money.</p>${inner}`;
        if (!t) return send(res, 404, page('<h3>Unknown transaction</h3>'), { 'content-type': 'text/html' });
        if (t.status !== 'incomplete') return send(res, 200, page(`<h3>${a.name}</h3><p>Status: <b>${t.status}</b></p>`), { 'content-type': 'text/html' });
        return send(res, 200, page(`<h3>${a.name}</h3><p>${t.kind === 'deposit' ? 'Deposit' : 'Withdrawal'} — identity &amp; payment details (simulated)</p>
          <form method=post action="/sim/complete"><input type=hidden name=id value="${t.id}">
          ${t.amount ? '' : '<label>Amount (USDC) <input name=amount value=10 style="font:inherit"></label><br><br>'}
          <button style="font:inherit;padding:.6rem 1rem">Submit KYC &amp; details (simulated)</button></form>`), { 'content-type': 'text/html' });
      }
      if (p === '/sep24/transaction' && req.method === 'GET') {
        const who = authed(req, a.host); if (!who) return send(res, 403, { type: 'authentication_required' });
        const t = txs.get(url.searchParams.get('id') ?? '');
        if (!t || t.account !== who.account || t.anchor !== a) return send(res, 404, { error: 'transaction not found' });
        advance(t);
        return send(res, 200, { transaction: txJson(t) });
      }
      return send(res, 404, { error: 'not found' });
    } catch (e) { send(res, 500, { error: (e as Error).message }); }
  });

  const origin = `http://127.0.0.1:${port}`;
  return {
    origin, port, aggregatorUrl: `${origin}/agg`, horizonUrl: `${origin}/horizon`, controlUrl: origin, anchorIds: anchors.map((x) => x.id), accounts,
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
  };
}

// CLI: `npm run dev:sim`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {   // pathToFileURL, so it also matches on Windows
  const port = Number(process.env.SIM_PORT ?? 8787);
  startSim({ port, log: process.env.SIM_LOG === '1' }).then((s) => {
    console.log(`\n  NORDSTERN DEV SIMULATOR (not a real anchor) listening on ${s.origin}\n`);
    console.log(`  aggregatorUrl : ${s.aggregatorUrl}\n  horizonUrl    : ${s.horizonUrl}\n  anchors       : ${s.anchorIds.join(', ')}  (hosts 127.0.0.1:${s.port} and localhost:${s.port})\n`);
  });
}
