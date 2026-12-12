import crypto from 'node:crypto';
import { assertTestnetOnly, qrpayConfig } from '../config.js';
import { credentialScope, PgProviderBudget, type ProviderBudget } from '../budget.js';
import {
  ProviderAuthError, ProviderRateLimitedError, ProviderRejectedError, ProviderUnknownError,
  type MarketStatus, type ProviderOrder, type ProviderOrderStatus, type ProviderOrderSummary, type ProviderQuote, type QrInfo, type QrPayProvider, type SandboxKycProfile, type VerifyResult,
} from '../provider.js';

// ─── Gaian API v2 provider (SANDBOX / Stellar testnet only) ──────────────────────────────────────────────────────────────
// Signing, verified live against the sandbox (see docs/architecture/GaianG0Findings.md):
//   message = apiKey + METHOD + path + query + canonicalBody + timestamp ; signature = base64url(HMAC_SHA256(secret, message)) WITH padding
//   canonicalBody = top-level keys sorted, compact; an EMPTY OBJECT or no body signs and sends as '' (signing "{}" => 401)
//   X-Request-ID is mandatory in practice; the timestamp tolerance is < 60 s (keep the clock accurate); Gaian does not block replays.

export function canonicalBody(body: Record<string, unknown> | undefined | null): string {
  if (!body || Object.keys(body).length === 0) return '';
  return JSON.stringify(Object.fromEntries(Object.keys(body).sort().map((k) => [k, body[k]])));
}
export const b64urlPadded = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
export function signRequest(o: { apiKey: string; secret: string; method: string; path: string; query?: string; body?: Record<string, unknown>; timestamp: string }) {
  const canon = canonicalBody(o.body);
  const message = o.apiKey + o.method.toUpperCase() + o.path + (o.query ?? '') + canon + o.timestamp;
  return { signature: b64urlPadded(crypto.createHmac('sha256', o.secret).update(message).digest()), canon };
}

export interface GaianOptions { baseUrl?: string; apiKey: string; secret: string; fetchImpl?: typeof fetch; now?: () => number; timeoutMs?: number;
  /** Shared (Postgres) allowance for provider calls across every instance using this credential. Production wiring always supplies one. */
  budget?: ProviderBudget }

const str = (v: unknown, what: string): string => { if (typeof v !== 'string' || !v) throw new ProviderUnknownError(`unexpected provider response (${what})`); return v; };
const num = (v: unknown, what: string): number => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new ProviderUnknownError(`unexpected provider response (${what})`); return v; };

export class GaianProvider implements QrPayProvider {
  readonly name = 'gaian';
  private base: string; private fetchImpl: typeof fetch; private now: () => number; private timeoutMs: number;
  /** Observed (provider Date header − local clock), seconds: exposed so a drifting clock (the usual cause of 401s) is diagnosable. */
  lastClockSkewSec: number | null = null;

  constructor(private o: GaianOptions) {
    const cfg = qrpayConfig(); assertTestnetOnly({ ...cfg, provider: 'gaian', gaianBaseUrl: o.baseUrl ?? cfg.gaianBaseUrl });
    if (!o.apiKey || !o.secret) throw new Error('Gaian credentials are not configured');
    this.base = (o.baseUrl ?? cfg.gaianBaseUrl).replace(/\/$/, ''); this.fetchImpl = o.fetchImpl ?? fetch; this.now = o.now ?? (() => Date.now()); this.timeoutMs = o.timeoutMs ?? 15_000;
  }

  /** Every error message passes through here: nothing secret can leave this class. */
  private scrub(s: string): string { let out = s; for (const x of [this.o.apiKey, this.o.secret]) if (x && x.length >= 6) out = out.split(x).join('[redacted]'); return out.slice(0, 300); }

  private async call(method: 'GET' | 'POST', path: string, o: { query?: string; body?: Record<string, unknown>; write?: boolean } = {}): Promise<any> {
    // Budget first: a refused call was NOT sent, so it is reported as rate-limited (definitively not executed), never as an unknown outcome.
    if (this.o.budget) { const wait = await this.o.budget.take(o.write ? 'write' : 'read'); if (wait > 0) throw new ProviderRateLimitedError(wait, 'provider call budget exhausted'); }
    const ts = String(Math.floor(this.now() / 1000));
    const { signature, canon } = signRequest({ apiKey: this.o.apiKey, secret: this.o.secret, method, path, query: o.query, body: o.body, timestamp: ts });
    const headers: Record<string, string> = { 'X-Gaian-Key': this.o.apiKey, 'X-Gaian-Signature': signature, 'X-Gaian-Timestamp': ts, 'X-Request-ID': crypto.randomUUID(), accept: 'application/json' };
    if (canon) headers['content-type'] = 'application/json';
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    let res: Response; let text: string;
    try { res = await this.fetchImpl(`${this.base}${path}${o.query ? `?${o.query}` : ''}`, { method, headers, body: canon || undefined, signal: ctl.signal }); text = await res.text(); }
    catch (e) { throw new ProviderUnknownError(this.scrub(`network error or timeout calling the provider: ${(e as Error).name}`)); }
    finally { clearTimeout(timer); }
    const date = res.headers.get('date'); if (date) this.lastClockSkewSec = Math.round((Date.parse(date) - this.now()) / 1000);
    let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
    const err = json?.error ?? json; const code: string | undefined = typeof err?.code === 'string' ? err.code : undefined; const msg = this.scrub(String(err?.message ?? json?.message ?? `HTTP ${res.status}`));
    if (res.status === 429) {
      const hdr = Number(res.headers.get('retry-after')); const m = /in (\d+) seconds?/i.exec(msg);
      throw new ProviderRateLimitedError(Number.isFinite(hdr) && hdr > 0 ? hdr : m ? Number(m[1]) : 60, msg);
    }
    if (res.status === 401) throw new ProviderAuthError(`${msg}${this.lastClockSkewSec !== null && Math.abs(this.lastClockSkewSec) > 20 ? ` (clock skew ${this.lastClockSkewSec}s)` : ''}`);
    if (res.status >= 500 || res.status === 408) throw new ProviderUnknownError(msg, res.status);
    if (res.status >= 400) throw new ProviderRejectedError(msg, code, res.status);
    if (json === null || typeof json !== 'object') throw new ProviderUnknownError('unparseable provider response', res.status);
    return json.data ?? json;
  }

  async ensureUser() { const d = await this.call('POST', '/api/v2/users', { write: true }); return { userId: str(d.userId, 'userId') }; }
  async registerWallet(userId: string, address: string) {
    try { await this.call('POST', `/api/v2/users/${encodeURIComponent(userId)}/wallets`, { body: { address, chain: 'stellar' }, write: true }); }
    catch (e) { if (e instanceof ProviderRejectedError && e.httpStatus === 409) throw new ProviderRejectedError('wallet address already registered with the provider', 'WALLET_TAKEN', 409); throw e; }
  }
  async submitKyc(userId: string, p: SandboxKycProfile) {
    const d = await this.call('POST', `/api/v2/users/${encodeURIComponent(userId)}/kyc`, { body: { ...p }, write: true });
    return { status: str(d.kycStatus, 'kycStatus') };
  }
  async marketStatus(userId: string, country: string): Promise<MarketStatus> {
    const d = await this.call('GET', `/api/v2/users/${encodeURIComponent(userId)}/markets`);
    const s = d?.markets?.[country]?.status; return (['APPROVED', 'PENDING', 'NOT_STARTED', 'REJECTED'].includes(s) ? s : 'NOT_STARTED') as MarketStatus;
  }
  async parseQr(qr: string, o: { country?: string; userId?: string }): Promise<QrInfo> {
    const d = await this.call('POST', '/api/v2/parseQr', { body: { qrString: qr, ...(o.country ? { country: o.country } : {}), ...(o.userId ? { userId: o.userId } : {}) } });
    return { isValid: d.isValid === true, country: str(d.country, 'country'), qrProvider: d.qrProvider, beneficiaryName: d.beneficiaryName, bankName: d.bankName, accountMasked: typeof d.accountNumber === 'string' && d.accountNumber.length >= 4 ? `••••${d.accountNumber.slice(-4)}` : undefined, amount: typeof d.amount === 'number' ? d.amount : undefined, currency: d.currency };
  }
  async quote(o: { userId: string; qr: string; fiatAmount: number; country: string; fromAddress: string }): Promise<ProviderQuote> {
    const d = await this.call('POST', '/api/v2/quote', { body: { qrString: o.qr, amount: o.fiatAmount, chainId: 148, settlementCurrency: 'USDC', country: o.country, fromAddress: o.fromAddress, userId: o.userId } });
    return { quoteId: str(d.quoteId, 'quoteId'), fiatAmount: num(d.fiatAmount, 'fiatAmount'), fiatCurrency: str(d.fiatCurrency, 'fiatCurrency'), settlementAmount: str(d.settlementAmount, 'settlementAmount'), settlementCurrency: 'USDC', exchangeRate: String(d.exchangeRate ?? ''), protocolFeeUsd: d.protocolFeeUsd, minimumFeeUsd: d.minimumFeeUsd, tenantFeeUsd: d.tenantFeeUsd, expiresAt: str(d.expiresAt, 'expiresAt') };
  }
  async placeOrder(quoteId: string): Promise<ProviderOrder> {
    const d = await this.call('POST', '/api/v2/orders', { body: { quoteId, sourceAsset: 'USDC' }, write: true });
    return { orderId: str(d.orderId, 'orderId'), status: num(d.status, 'status'), statusLabel: String(d.statusLabel ?? ''), depositAddress: str(d.depositAddress, 'depositAddress'), memo: str(d.memo, 'memo'), settlementAmount: str(d.settlementAmount, 'settlementAmount'), expiresAt: str(d.expiresAt, 'expiresAt'), encodedTransaction: str(d.encodedTransaction, 'encodedTransaction'), tokenAddress: d.tokenAddress };
  }
  async getOrder(orderId: string): Promise<ProviderOrderStatus> {
    const d = await this.call('GET', `/api/v2/orders/${encodeURIComponent(orderId)}`);
    return { orderId: str(d.orderId, 'orderId'), status: num(d.status, 'status'), statusLabel: String(d.statusLabel ?? ''), transactionHash: d.transactionHash, depositAddress: d.depositAddress, fiatAmount: typeof d.fiatAmount === 'number' ? d.fiatAmount : undefined, fiatCurrency: d.fiatCurrency, settlementAmount: d.settlementAmount, createdAt: d.createdAt, updatedAt: d.updatedAt };
  }
  async listOrders(userId: string, o: { page?: number; pageSize?: number } = {}): Promise<ProviderOrderSummary[]> {
    const d = await this.call('GET', `/api/v2/users/${encodeURIComponent(userId)}/orders`, { query: `page=${o.page ?? 1}&page_size=${o.pageSize ?? 20}` });
    const list = Array.isArray(d) ? d : [];
    return list.map((x: any) => ({ orderId: str(x.orderId, 'orderId'), statusLabel: String(x.status ?? ''), fiatAmount: String(x.fiatAmount ?? ''), fiatCurrency: String(x.fiatCurrency ?? ''), cryptoAmount: x.cryptoAmount, expiresAt: str(x.expiresAt, 'expiresAt'), createdAt: str(x.createdAt, 'createdAt') }));
  }
  async verify(orderId: string, transactionHash: string): Promise<VerifyResult> {
    try {
      const d = await this.call('POST', `/api/v2/orders/${encodeURIComponent(orderId)}/verify`, { body: { transactionHash }, write: true });
      const s = num(d.status, 'status'); if (s !== 0 && s !== 1 && s !== 2) throw new ProviderUnknownError('unexpected verify status');
      return { status: s, statusLabel: String(d.statusLabel ?? ''), message: d.message, reasonCode: d.reasonCode };
    } catch (e) { throw e; }
  }
}

export function gaianFromEnv(env = process.env): GaianProvider {
  const apiKey = env.GAIAN_SANDBOX_API_KEY || env.GAIAN_API_KEY || '', secret = env.GAIAN_SANDBOX_SECRET_KEY || env.GAIAN_API_SECRET || env.GAIAN_SECRET_KEY || '';
  return new GaianProvider({ apiKey, secret, budget: new PgProviderBudget(credentialScope('gaian', apiKey)) });
}
