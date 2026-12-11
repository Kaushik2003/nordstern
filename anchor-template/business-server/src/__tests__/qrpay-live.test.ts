import fs from 'node:fs';
import { Keypair, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from './_harness.js';

// REAL sandbox integration (opt-in: QRPAY_LIVE=1): the real GaianProvider against sandbox.gaian.network and the real Stellar TESTNET Horizon, paying with
// the throwaway wallet prepared by scripts/gaian-g0/setup.mjs (git-ignored state file). Costs ~2.13 testnet USDC per run. Complements the deterministic
// mocked failure scenarios in qrpay-service.test.ts. Never touches mainnet: the module's own fence refuses it.
const root = new URL('../../../../', import.meta.url);
const stateFile = new URL('anchor-template/business-server/scripts/gaian-g0/gaian-g0-state.json', root);
function envFrom(): Record<string, string> { const e: Record<string, string> = {}; try { for (const l of fs.readFileSync(new URL('.env', root), 'utf8').split('\n')) { const i = l.indexOf('='); if (i > 0) e[l.slice(0, i).trim()] = l.slice(i + 1).trim(); } } catch { /* none */ } return { ...e, ...(process.env as Record<string, string>) }; }
const E = envFrom(); const enabled = process.env.QRPAY_LIVE === '1' && !!E.GAIAN_SANDBOX_API_KEY && fs.existsSync(stateFile);
const QR = '00020101021238600010A00000072701300006970407011697040000000000180208QRIBFTTA53037045802VN63047A5B';

describe.skipIf(!enabled)('LIVE: Gaian sandbox + Stellar testnet', () => {
  let tdb: TestDb; let pool: Pool; let S: typeof import('../qrpay/service.js'); let payer: Keypair; let st: { userId: string; wallet: string; secret: string };
  const CUST = 'live-cust';
  beforeAll(async () => {
    st = JSON.parse(fs.readFileSync(stateFile, 'utf8')); payer = Keypair.fromSecret(st.secret);
    process.env.QRPAY_PROVIDER = 'gaian'; process.env.GAIAN_SANDBOX_API_KEY = E.GAIAN_SANDBOX_API_KEY; process.env.GAIAN_SANDBOX_SECRET_KEY = E.GAIAN_SANDBOX_SECRET_KEY;
    tdb = await startTestDb(); pool = tdb.pool; S = await import('../qrpay/service.js'); S.configureQrPay(undefined);
    await pool.query(`INSERT INTO nordstern.qr_payers (customer_id, provider, provider_user_id, wallet_address, kyc_status) VALUES ($1,'gaian',$2,$3,'APPROVED')`, [CUST, st.userId, st.wallet]);
  }, 180_000);
  afterAll(async () => { await tdb?.stop(); });

  it('pays a real sandbox order end to end: validate -> sign -> submit -> ledger -> verify -> completed', async () => {
    const r = await S.startPayment({ customerId: CUST, payerAddress: st.wallet, qr: QR, fiatAmount: 50000, country: 'VN' });
    expect(r.state).toBe('awaiting_payment'); const view = S.viewOf(r); expect(view.xdrToSign).toBeTruthy(); expect(view.remainingSec).toBeGreaterThan(45);
    expect(r.order_expires_at!.getTime()).toBeGreaterThan(Date.now());                      // the provider's own expiry
    const tx = TransactionBuilder.fromXDR(view.xdrToSign!, Networks.TESTNET) as Transaction; tx.sign(payer);
    const after = await S.submitSigned(CUST, r.id, tx.toXDR()); expect(['submitted', 'submit_unknown']).toContain(after.state);
    let state = after.state; const t0 = Date.now();
    while (state !== 'completed' && Date.now() - t0 < 90_000) { await S.reconcileQrPayments(); state = (await pool.query('SELECT state FROM nordstern.qr_payments WHERE id=$1', [r.id])).rows[0].state; if (state === 'needs_review') break; await new Promise((res) => setTimeout(res, 3000)); }
    const f = (await pool.query('SELECT * FROM nordstern.qr_payments WHERE id=$1', [r.id])).rows[0]; expect(f.state, f.review_reason ?? f.last_error).toBe('completed'); expect(f.tx_hash).toMatch(/^[0-9a-f]{64}$/);
    const kinds = (await pool.query('SELECT kind FROM nordstern.qr_payment_events WHERE payment_id=$1 ORDER BY id', [r.id])).rows.map((x) => x.kind); expect(kinds).toEqual(expect.arrayContaining(['onchain_confirmed', 'verified', 'completed']));
  }, 150_000);

  it('recovers an order whose creation response was "lost": found by rounded expiry + amount and adopted, never re-placed', async () => {
    await new Promise((res) => setTimeout(res, 62_000));                                      // provider velocity window
    const { GaianProvider } = await import('../qrpay/gaian/client.js'); const p = new GaianProvider({ apiKey: E.GAIAN_SANDBOX_API_KEY!, secret: E.GAIAN_SANDBOX_SECRET_KEY! });
    const claimedAt = new Date(Date.now() - 1000);
    const q = await p.quote({ userId: st.userId, qr: QR, fiatAmount: 50000, country: 'VN', fromAddress: st.wallet });
    const order = await p.placeOrder(q.quoteId);                                              // the "lost response": we pretend not to have seen `order`
    const id = (await pool.query(`INSERT INTO nordstern.qr_payments (customer_id, provider, provider_user_id, payer_address, state, country, qr_hash, fiat_amount, fiat_currency, quote_id, quote_expires_at, claimed_at)
      VALUES ($1,'gaian',$2,$3,'order_unknown','VN','h',50000,'VND',$4,$5,$6) RETURNING id`, [CUST, st.userId, st.wallet, q.quoteId, new Date(q.expiresAt), claimedAt])).rows[0].id;
    const r = await S.recoverOrder(id); expect(r!.state).toBe('failed_unpaid'); expect(r!.last_error).toBe('order_recovered_not_payable'); expect(r!.provider_order_id).toBe(order.orderId);
  }, 150_000);
});
