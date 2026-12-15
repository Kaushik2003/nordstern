import { Keypair, Transaction, FeeBumpTransaction, TransactionBuilder } from '@stellar/stellar-sdk';

// ─── Transaction validation for provider-built payment XDRs (G2) ─────────────────────────────────────────────────────────
// The provider builds the unsigned transaction and the customer's wallet is asked to sign it, so it is HOSTILE INPUT. Every rule below
// must hold before the customer sees "sign", again for the signed XDR before we submit it, and again (against the ledger) before we ask
// the provider to verify. All amounts are compared as exact 7-decimal integers (no floats).

export type TxValidationCode =
  | 'unparseable' | 'network' | 'fee_bump' | 'source' | 'operations' | 'asset' | 'destination' | 'destination_not_pinned' | 'amount' | 'amount_cap'
  | 'memo' | 'timebounds' | 'fee' | 'expired' | 'insufficient_time' | 'unsigned_expected' | 'signature' | 'hash';
export class TxValidationError extends Error { constructor(public code: TxValidationCode, message: string) { super(message); this.name = 'TxValidationError'; } }

export interface OrderTerms { depositAddress: string; memo: string; settlementAmount: string; expiresAt: string }
export interface ValidationContext {
  networkPassphrase: string; usdcIssuer: string; payer: string; nowMs: number;
  /** Required remaining time before the provider's expiresAt / the tx's maxTime. */
  minRemainingSec: number; maxFeeStroops: number; maxPaymentUsdc: number; depositAllowlist?: string[]; usdcCode?: string;
}
export interface ValidatedPayment { hash: string; source: string; destination: string; amountStroops: bigint; memo: string; maxTime: number; remainingSec: number; fee: number }

const bad = (c: TxValidationCode, m: string): never => { throw new TxValidationError(c, m); };

/** "2.1313699" -> 21313699n. Strict: digits with up to 7 decimals only. */
export function toStroops(a: string): bigint {
  const m = /^(\d{1,15})(?:\.(\d{1,7}))?$/.exec(String(a).trim());
  if (!m) return bad('amount', `not a valid 7-decimal amount: ${String(a).slice(0, 24)}`);
  return BigInt(m[1]!) * 10_000_000n + BigInt((m[2] ?? '').padEnd(7, '0'));
}

function parse(xdrB64: string, ctx: ValidationContext): Transaction {
  let t: Transaction | FeeBumpTransaction;
  try { t = TransactionBuilder.fromXDR(xdrB64, ctx.networkPassphrase); } catch { return bad('unparseable', 'not a valid transaction envelope'); }
  if (!(t instanceof Transaction)) return bad('fee_bump', 'fee-bump transactions are not accepted');
  return t;
}

/** The content rules, shared by the unsigned and signed checks. */
function checkContent(tx: Transaction, terms: OrderTerms, ctx: ValidationContext): ValidatedPayment {
  const expiresMs = Date.parse(terms.expiresAt); if (!Number.isFinite(expiresMs)) bad('expired', 'the provider gave no valid expiry');
  if (tx.source !== ctx.payer) bad('source', 'the transaction source is not the paying wallet');
  if (tx.operations.length !== 1) bad('operations', `expected exactly one operation, got ${tx.operations.length}`);
  const op = tx.operations[0]!;
  if (op.type !== 'payment') bad('operations', `operation is ${op.type}, not a payment`);
  const p = op as Extract<typeof op, { type: 'payment' }>;
  if (p.source && p.source !== ctx.payer) bad('source', 'the operation overrides the source account');
  if (p.asset.isNative() || p.asset.getCode() !== (ctx.usdcCode ?? 'USDC') || p.asset.getIssuer() !== ctx.usdcIssuer) bad('asset', 'the asset is not the pinned USDC issuer');
  if (p.destination !== terms.depositAddress) bad('destination', 'the destination is not the order deposit address');
  if (ctx.depositAllowlist?.length && !ctx.depositAllowlist.includes(p.destination)) bad('destination_not_pinned', 'the deposit address is not in the pinned allowlist');
  const amount = toStroops(p.amount), want = toStroops(terms.settlementAmount);
  if (amount !== want) bad('amount', 'the amount differs from the order settlement amount');
  if (amount <= 0n || amount > BigInt(Math.round(ctx.maxPaymentUsdc * 1e7))) bad('amount_cap', 'the amount is outside the configured payment cap');
  if (tx.memo.type !== 'text' || String(tx.memo.value ?? '') !== terms.memo) bad('memo', 'the memo is not the exact order memo (text)');
  const fee = Number(tx.fee); if (!Number.isFinite(fee) || fee > ctx.maxFeeStroops) bad('fee', 'the fee exceeds the configured cap');
  const tb = tx.timeBounds; const nowSec = Math.floor(ctx.nowMs / 1000);
  if (!tb || Number(tb.maxTime) === 0) bad('timebounds', 'the transaction has no maximum time');
  const maxTime = Number(tb!.maxTime), minTime = Number(tb!.minTime);
  if (minTime > nowSec) bad('timebounds', 'the transaction is not valid yet');
  if (maxTime > Math.ceil(expiresMs / 1000)) bad('timebounds', "the transaction's maxTime is later than the order's expiry");
  const remainingSec = Math.min(maxTime * 1000, expiresMs) / 1000 - ctx.nowMs / 1000;
  if (remainingSec <= 0) bad('expired', 'the order has expired');
  if (remainingSec < ctx.minRemainingSec) bad('insufficient_time', `only ${Math.floor(remainingSec)}s left (need ${ctx.minRemainingSec}s)`);
  return { hash: tx.hash().toString('hex'), source: tx.source, destination: p.destination, amountStroops: amount, memo: terms.memo, maxTime, remainingSec, fee };
}

/** The unsigned XDR the provider returned: everything above, and it must carry no signatures. */
export function validateUnsignedOrderTx(xdrB64: string, terms: OrderTerms, ctx: ValidationContext): ValidatedPayment {
  const tx = parse(xdrB64, ctx); if (tx.signatures.length !== 0) bad('unsigned_expected', 'the provider transaction already carries signatures');
  return checkContent(tx, terms, ctx);
}

/** The XDR the wallet returned, immediately before submission: same content, signed by the payer, and exactly the hash we expected. */
export function validateSignedTx(signedXdr: string, terms: OrderTerms, ctx: ValidationContext, expectedHash: string): ValidatedPayment {
  const tx = parse(signedXdr, ctx); const v = checkContent(tx, terms, ctx);
  if (v.hash !== expectedHash) bad('hash', 'the signed transaction is not the transaction that was offered for signing');
  const hash = tx.hash(); const kp = Keypair.fromPublicKey(ctx.payer);
  if (!tx.signatures.some((s) => { try { return kp.verify(hash, s.signature()); } catch { return false; } })) bad('signature', 'no valid signature by the paying wallet');
  return v;
}

// ─── Ledger confirmation (before the provider is ever asked to verify) ──────────────────────────────────────────────────
export interface HorizonLike {
  getTransaction(hash: string): Promise<{ successful: boolean; source_account: string; memo_type?: string; memo?: string; ledger: number; created_at: string } | null>;
  getOperations(hash: string): Promise<Array<{ type: string; asset_code?: string; asset_issuer?: string; asset_type?: string; to?: string; from?: string; amount?: string; source_account?: string }>>;
  submit(xdr: string): Promise<{ hash: string; ledger: number }>;
}
export type ChainCheck =
  | { kind: 'not_found' }
  | { kind: 'ok'; ledger: number; closedAt: string }
  | { kind: 'late'; ledger: number; closedAt: string }              // landed after the provider's expiry
  | { kind: 'failed_tx' }                                           // in a ledger but unsuccessful: no funds moved
  | { kind: 'mismatch'; why: string };                              // succeeded but is NOT the payment this order expects

export async function confirmOnChain(hash: string, terms: OrderTerms, ctx: ValidationContext, horizon: HorizonLike): Promise<ChainCheck> {
  const t = await horizon.getTransaction(hash); if (!t) return { kind: 'not_found' };
  if (!t.successful) return { kind: 'failed_tx' };
  if (t.source_account !== ctx.payer) return { kind: 'mismatch', why: 'source differs' };
  if (t.memo_type !== 'text' || t.memo !== terms.memo) return { kind: 'mismatch', why: 'memo differs' };
  const ops = await horizon.getOperations(hash);
  if (ops.length !== 1) return { kind: 'mismatch', why: 'not exactly one operation' };
  const o = ops[0]!;
  if (o.type !== 'payment' || o.asset_type === 'native' || o.asset_code !== (ctx.usdcCode ?? 'USDC') || o.asset_issuer !== ctx.usdcIssuer) return { kind: 'mismatch', why: 'operation is not the pinned USDC payment' };
  if (o.to !== terms.depositAddress || (o.from ?? ctx.payer) !== ctx.payer) return { kind: 'mismatch', why: 'parties differ' };
  try { if (toStroops(o.amount ?? '') !== toStroops(terms.settlementAmount)) return { kind: 'mismatch', why: 'amount differs' }; } catch { return { kind: 'mismatch', why: 'amount unreadable' }; }
  if (Date.parse(t.created_at) > Date.parse(terms.expiresAt) + 1000) return { kind: 'late', ledger: t.ledger, closedAt: t.created_at };
  return { kind: 'ok', ledger: t.ledger, closedAt: t.created_at };
}

/** Real Horizon (testnet): the only network the module can be configured for. */
export function horizonHttp(baseUrl: string, fetchImpl: typeof fetch = fetch, timeoutMs = 15_000): HorizonLike {
  const get = async (path: string) => { const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), timeoutMs); try { return await fetchImpl(`${baseUrl.replace(/\/$/, '')}${path}`, { signal: ctl.signal }); } finally { clearTimeout(tm); } };
  return {
    async getTransaction(hash) { const r = await get(`/transactions/${hash}`); if (r.status === 404) return null; if (!r.ok) throw new Error(`horizon ${r.status}`); const j: any = await r.json(); return { successful: j.successful, source_account: j.source_account, memo_type: j.memo_type, memo: j.memo, ledger: j.ledger, created_at: j.created_at }; },
    async getOperations(hash) { const r = await get(`/transactions/${hash}/operations?limit=5`); if (!r.ok) throw new Error(`horizon ${r.status}`); const j: any = await r.json(); return j._embedded.records; },
    async submit(xdr) {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const r = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/transactions`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `tx=${encodeURIComponent(xdr)}`, signal: ctl.signal });
        const j: any = await r.json().catch(() => ({}));
        if (r.ok) return { hash: j.hash, ledger: j.ledger };
        if (r.status >= 500 || r.status === 408 || r.status === 504) throw Object.assign(new Error(`horizon ${r.status}`), { ambiguous: true });
        throw Object.assign(new Error(j?.extras?.result_codes ? JSON.stringify(j.extras.result_codes) : `horizon ${r.status}`), { definitive: true });
      } catch (e) { if ((e as any).definitive) throw e; throw Object.assign(new Error('submission outcome unknown'), { ambiguous: true }); } finally { clearTimeout(tm); }
    },
  };
}

/** Hash of a transaction envelope (signatures do not change it). */
export function hashOfXdr(xdrB64: string, networkPassphrase: string): string {
  const t = TransactionBuilder.fromXDR(xdrB64, networkPassphrase); if (!(t instanceof Transaction)) throw new TxValidationError('fee_bump', 'fee-bump transactions are not accepted');
  return t.hash().toString('hex');
}
