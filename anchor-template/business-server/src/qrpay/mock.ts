import crypto from 'node:crypto';
import { Account, Asset, Keypair, Memo, Operation, TransactionBuilder, BASE_FEE, Networks } from '@stellar/stellar-sdk';
import {
  ProviderRateLimitedError, ProviderRejectedError, ProviderUnknownError,
  type MarketStatus, type ProviderOrder, type ProviderOrderStatus, type ProviderOrderSummary, type ProviderQuote, type QrInfo, type QrPayProvider, type SandboxKycProfile, type VerifyResult,
} from './provider.js';
import { TESTNET_USDC_ISSUER } from './config.js';

/** Controls for deterministic failure scenarios. Every field is optional; the defaults behave like a healthy provider. */
export interface MockBehaviour {
  /** placeOrder: 'ok' | 'reject' (4xx, nothing created) | 'rate_limited' | 'timeout_created' (order IS created, response lost) | 'timeout_lost' (order NOT created, response lost) | 'http500_created' */
  placeOrder?: 'ok' | 'reject' | 'rate_limited' | 'timeout_created' | 'timeout_lost' | 'http500_created';
  /** verify: 'ok' | 'pending' (status 0 N times) | 'fail' (status 2) | 'timeout' | 'conflict' (409) */
  verify?: 'ok' | 'pending' | 'fail' | 'timeout' | 'conflict';
  pendingVerifies?: number;
  /** what a verified order does next */
  settle?: 'complete' | 'fail' | 'stay_processing' | 'expire';
  /** listOrders failure */
  listFails?: boolean;
  /** the provider list lags: an order is invisible in listOrders for this many seconds after creation */
  listLagSec?: number;
  /** the provider list is capped to this many items per request regardless of the requested page size (to exercise incomplete scans) */
  quoteTtlSec?: number;
  /** order expiry shorter than the quote (to exercise insufficient-time refusal) */
  orderTtlSec?: number;
  /** a MALICIOUS provider: tamper with the unsigned XDR it returns */
  tamper?: 'amount' | 'memo' | 'dest' | 'asset' | 'extra_op' | 'maxTime';
  depositAddress?: string;
  kycApproved?: boolean;
}

/**
 * A clearly-labelled MOCK provider that mirrors the behaviour observed live in the Gaian sandbox (G0): single-use quotes, order expiry == quote expiry,
 * a memo that is the last 12 hex chars of the order id, an unsigned one-payment XDR, 409 for a consumed quote without the order id, a list with no quote id
 * and expiresAt rounded to the second, terminal verify failures, and 429 at 4 orders / minute. NOT a payment system: used for development and for
 * deterministic failure tests alongside the real-sandbox integration tests.
 */
export class MockQrPayProvider implements QrPayProvider {
  readonly name = 'mock';
  b: MockBehaviour = {};
  now: () => number = () => Date.now();
  quotes = new Map<string, { id: string; userId: string; fiat: number; currency: string; settlement: string; expiresAt: number; from: string; used: boolean }>();
  orders = new Map<string, { id: string; userId: string; quoteId: string; fiat: number; currency: string; settlement: string; createdAt: number; expiresAt: number; status: number; label: string; hash?: string; memo: string; deposit: string; verifyCalls: number }>();
  calls: string[] = [];
  private users = new Set<string>(); private recent: number[] = [];
  readonly deposit = Keypair.random().publicKey();
  passphrase = Networks.TESTNET; issuer = TESTNET_USDC_ISSUER;

  private log(m: string) { this.calls.push(m); }
  async ensureUser() { const id = crypto.randomUUID(); this.users.add(id); this.log('ensureUser'); return { userId: id }; }
  async registerWallet(userId: string, address: string) { this.log(`registerWallet:${address.slice(0, 6)}`); if (!this.users.has(userId)) throw new ProviderRejectedError('User not found', 'NOT_FOUND', 404); }
  async submitKyc(_u: string, _p: SandboxKycProfile) { this.log('submitKyc'); return { status: this.b.kycApproved === false ? 'PROCESSING' : 'APPROVED' }; }
  async marketStatus(_u: string, _c: string): Promise<MarketStatus> { return this.b.kycApproved === false ? 'PENDING' : 'APPROVED'; }
  async parseQr(_qr: string, o: { country?: string }): Promise<QrInfo> { return { isValid: true, country: o.country ?? 'VN', beneficiaryName: 'MOCK BENEFICIARY', bankName: 'MOCK BANK', accountMasked: '••••0018', qrProvider: 'mock' }; }

  async quote(o: { userId: string; qr: string; fiatAmount: number; country: string; fromAddress: string }): Promise<ProviderQuote> {
    this.log('quote'); const id = crypto.randomUUID(); const expiresAt = this.now() + (this.b.quoteTtlSec ?? 180) * 1000;
    const settlement = (Math.round(o.fiatAmount / 25805 * 1e7) / 1e7).toFixed(7);
    this.quotes.set(id, { id, userId: o.userId, fiat: o.fiatAmount, currency: 'VND', settlement, expiresAt, from: o.fromAddress, used: false });
    return { quoteId: id, fiatAmount: o.fiatAmount, fiatCurrency: 'VND', settlementAmount: settlement, settlementCurrency: 'USDC', exchangeRate: '25805.0000', expiresAt: new Date(expiresAt).toISOString() };
  }

  private build(q: { from: string; settlement: string; expiresAt: number }, memo: string, deposit: string): string {
    const t = this.b.tamper; const amount = t === 'amount' ? (Number(q.settlement) + 0.0000001).toFixed(7) : q.settlement;
    const b = new TransactionBuilder(new Account(q.from, '1000'), { fee: BASE_FEE, networkPassphrase: this.passphrase, timebounds: { minTime: 0, maxTime: Math.floor(q.expiresAt / 1000) + (t === 'maxTime' ? 3600 : 0) } })
      .addOperation(Operation.payment({ destination: t === 'dest' ? Keypair.random().publicKey() : deposit, asset: t === 'asset' ? Asset.native() : new Asset('USDC', this.issuer), amount }));
    if (t === 'extra_op') b.addOperation(Operation.payment({ destination: Keypair.random().publicKey(), asset: new Asset('USDC', this.issuer), amount: '1' }));
    return b.addMemo(Memo.text(t === 'memo' ? 'tampered0000' : memo)).build().toXDR();
  }

  async placeOrder(quoteId: string): Promise<ProviderOrder> {
    this.log('placeOrder');
    const q = this.quotes.get(quoteId); if (!q || q.expiresAt <= this.now()) throw new ProviderRejectedError('Quote not found', 'NOT_FOUND', 404);
    const mode = this.b.placeOrder ?? 'ok';
    this.recent = this.recent.filter((t) => this.now() - t < 60_000);
    if (mode === 'rate_limited' || this.recent.length >= 4) throw new ProviderRateLimitedError(12, 'Too many transactions: at most 4 per 60 seconds. Try again in 12 seconds.');
    if (mode === 'reject') throw new ProviderRejectedError('rejected', 'ERR_POLICY_REJECTED', 403);
    if (q.used) throw new ProviderRejectedError('order already submitted for this quote', 'CONFLICT', 409);
    if (mode === 'timeout_lost') throw new ProviderUnknownError('network error or timeout calling the provider');
    q.used = true; this.recent.push(this.now());
    const id = crypto.randomUUID(); const memo = id.replace(/-/g, '').slice(-12); const deposit = this.b.depositAddress ?? this.deposit;
    this.orders.set(id, { id, userId: q.userId, quoteId, fiat: q.fiat, currency: q.currency, settlement: q.settlement, createdAt: this.now(), expiresAt: this.b.orderTtlSec ? this.now() + this.b.orderTtlSec * 1000 : q.expiresAt, status: 1, label: 'awaiting_deposit', memo, deposit, verifyCalls: 0 });
    if (mode === 'timeout_created') throw new ProviderUnknownError('network error or timeout calling the provider');
    if (mode === 'http500_created') throw new ProviderUnknownError('Internal server error', 500);
    return { orderId: id, status: 1, statusLabel: 'awaiting_deposit', depositAddress: deposit, memo, settlementAmount: q.settlement, expiresAt: new Date(this.orders.get(id)!.expiresAt).toISOString(), encodedTransaction: this.build({ ...q, expiresAt: this.orders.get(id)!.expiresAt }, memo, deposit), tokenAddress: `USDC:${this.issuer}` };
  }

  async getOrder(orderId: string): Promise<ProviderOrderStatus> {
    this.log('getOrder'); const o = this.orders.get(orderId); if (!o) throw new ProviderRejectedError('not found', 'NOT_FOUND', 404);
    if (o.status === 4 && this.b.settle !== 'stay_processing') { o.status = this.b.settle === 'fail' ? 20 : this.b.settle === 'expire' ? 22 : 10; o.label = ({ 10: 'completed', 20: 'failed', 22: 'expired' } as Record<number, string>)[o.status]!; }
    return { orderId, status: o.status, statusLabel: o.label, transactionHash: o.hash, depositAddress: o.deposit, fiatAmount: o.fiat, fiatCurrency: o.currency, settlementAmount: o.settlement };
  }

  async listOrders(userId: string, o2: { page?: number; pageSize?: number } = {}): Promise<ProviderOrderSummary[]> {
    this.log('listOrders'); if (this.b.listFails) throw new ProviderUnknownError('list unavailable', 503);
    const page = o2.page ?? 1, size = o2.pageSize ?? 20; const lag = (this.b.listLagSec ?? 0) * 1000;
    return [...this.orders.values()].filter((o) => o.userId === userId && this.now() - o.createdAt >= lag).sort((a, b) => b.createdAt - a.createdAt).map((o) => ({
      orderId: o.id, statusLabel: o.label, fiatAmount: o.fiat.toFixed(6), fiatCurrency: o.currency, cryptoAmount: o.settlement,
      expiresAt: new Date(Math.round(o.expiresAt / 1000) * 1000).toISOString().replace('.000Z', 'Z'), createdAt: new Date(Math.floor(o.createdAt / 1000) * 1000).toISOString().replace('.000Z', 'Z'),
    })).slice((page - 1) * size, page * size);
  }

  /** Test hook: pretend the chain payment `hash` was made for order `orderId` (what verify would look for). */
  async verify(orderId: string, hash: string): Promise<VerifyResult> {
    this.log('verify'); const o = this.orders.get(orderId); if (!o) throw new ProviderRejectedError('not found', 'NOT_FOUND', 404);
    o.verifyCalls++;
    if (this.b.verify === 'timeout') throw new ProviderUnknownError('network error or timeout calling the provider');
    if (o.status >= 2) throw new ProviderRejectedError('order already verified', 'CONFLICT', 409);
    if (this.b.verify === 'conflict') throw new ProviderRejectedError('conflict', 'CONFLICT', 409);
    if (this.b.verify === 'pending' && o.verifyCalls <= (this.b.pendingVerifies ?? 1)) return { status: 0, statusLabel: 'pending', message: 'tx not found' };
    if (this.b.verify === 'fail') { o.status = 20; o.label = 'failed'; return { status: 2, statusLabel: 'failed', message: 'memo does not match expected order memo' }; }
    o.status = 4; o.label = 'processing'; o.hash = hash; return { status: 1, statusLabel: 'verified', message: 'verified and dispatched' };
  }
}
