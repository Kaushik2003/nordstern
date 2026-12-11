import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb, type TestDb } from './_harness.js';

// The REAL createOrder / wouldMintOrder against real Postgres; only Razorpay's HTTP API is stubbed.
// Invariants: a new order is never minted without a valid price (no ₹0 order), and an existing order is
// reused untouched whatever pricing is (or isn't) supplied.

let tdb: TestDb; let pool: Pool;
let createOrder: typeof import('../adapters/deposit/razorpay.js').createOrder;
let wouldMintOrder: typeof import('../adapters/deposit/razorpay.js').wouldMintOrder;
const rzp = vi.fn();

const base = { transactionId: 't1', usdcAmount: '10', account: 'GA', destination: 'GD' };
const priced = { inrAmount: '927.20', inrPerUsdc: '92.72', rateSource: 'cmc' };
const rows = async () => (await pool.query('SELECT * FROM nordstern.razorpay_payments')).rows;

beforeAll(async () => {
  process.env.RAZORPAY_KEY_ID = 'rzp_test_x'; process.env.RAZORPAY_KEY_SECRET = 'secret';
  tdb = await startTestDb(); pool = tdb.pool;
  ({ createOrder, wouldMintOrder } = await import('../adapters/deposit/razorpay.js'));
}, 180_000);
afterAll(async () => { await tdb?.stop(); });
beforeEach(async () => {
  await pool.query('DELETE FROM nordstern.razorpay_payments');
  rzp.mockReset(); rzp.mockResolvedValue({ ok: true, json: async () => ({ id: 'order_1' }), text: async () => '' });
  vi.stubGlobal('fetch', rzp);
});

describe('createOrder — never mints without a valid price', () => {
  it.each([
    ['no pricing at all', {}],
    ['zero amount', { inrAmount: '0.00', inrPerUsdc: '92.72' }],
    ['"0"', { inrAmount: '0', inrPerUsdc: '92.72' }],
    ['non-numeric', { inrAmount: 'abc', inrPerUsdc: '92.72' }],
    ['negative', { inrAmount: '-5.00', inrPerUsdc: '92.72' }],
    ['3 decimals', { inrAmount: '1.005', inrPerUsdc: '92.72' }],
    ['missing rate', { inrAmount: '927.20' }],
  ])('%s → throws, no Razorpay call, no row', async (_n, pricing) => {
    await expect(createOrder({ ...base, ...pricing })).rejects.toThrow(/priced quote is required/);
    expect(rzp).not.toHaveBeenCalled();
    expect(await rows()).toHaveLength(0);
  });

  it('a valid price mints exactly one order with the locked INR', async () => {
    const o = await createOrder({ ...base, ...priced });
    expect(o).toMatchObject({ orderId: 'order_1', amountPaise: 92720, inrAmount: '927.20', inrPerUsdc: '92.72' });
    expect(rzp).toHaveBeenCalledTimes(1);
    expect(await rows()).toMatchObject([{ amount_inr: '927.20', amount_paise: '92720' }]);
  });
});

describe('createOrder / wouldMintOrder — an existing order is reused untouched', () => {
  it('same amount, unpaid: reused WITHOUT pricing; the locked price is unchanged', async () => {
    await createOrder({ ...base, ...priced });
    expect(await wouldMintOrder(base)).toBe(false);
    const again = await createOrder(base);                                   // no pricing supplied
    expect(again).toMatchObject({ orderId: 'order_1', inrAmount: '927.20', inrPerUsdc: '92.72' });
    expect(rzp).toHaveBeenCalledTimes(1);
  });
  it('payment begun (status ≠ created): reused even if the amount differs', async () => {
    await createOrder({ ...base, ...priced });
    await pool.query("UPDATE nordstern.razorpay_payments SET status='paid'");
    expect(await wouldMintOrder({ ...base, usdcAmount: '99' })).toBe(false);
    expect((await createOrder({ ...base, usdcAmount: '99' })).inrAmount).toBe('927.20');
    expect(rzp).toHaveBeenCalledTimes(1);
  });
  it('unpaid + changed amount: would mint, and then REQUIRES a price', async () => {
    await createOrder({ ...base, ...priced });
    expect(await wouldMintOrder({ ...base, usdcAmount: '20' })).toBe(true);
    await expect(createOrder({ ...base, usdcAmount: '20' })).rejects.toThrow(/priced quote/);
    expect((await rows())[0].amount_inr).toBe('927.20');                      // lock untouched by the failed attempt
  });
  it('a first request would mint', async () => { expect(await wouldMintOrder(base)).toBe(true); });
});
