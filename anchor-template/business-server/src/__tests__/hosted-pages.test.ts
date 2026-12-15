import { beforeAll, describe, expect, it } from 'vitest';

// The hosted pages are pure functions, so these run without a database or network.
// They pin what a customer must be told, and that nothing from a request becomes markup.
type Pages = typeof import('../hostedPages.js');
const TREASURY = 'GBTREASURYTESTONLY';
const EVIL = '</script><script>alert(1)</script>';
const quote = (expiresInMs: number) => ({
  transactionId: 'tx1', amountUsdc: '10', inrPerUsdc: '92.72', grossInr: '927.20', feeInr: '0.00', amountInr: '927.20',
  rateSource: 'cmc', memo: 'ABCD1234', lockedAt: new Date(Date.now() - 60_000), expiresAt: new Date(Date.now() + expiresInMs),
}) as unknown as Parameters<Pages['lockedPage']>[1];
let p: Pages;

beforeAll(async () => {
  Object.assign(process.env, { ASSET_CODE: 'USDC', ASSET_ISSUER_PUBLIC: 'GISSUER', TREASURY_PUBLIC: TREASURY });
  p = await import('../hostedPages.js');
});

describe('selling', () => {
  it('the estimate says it is indicative and gives no payment details', () => {
    const html = p.estimatePage('tx1', '10', { rate: '92.72', inr: '927.20', source: 'cmc' }, 15);
    for (const s of ['Indicative rate', 'not locked yet', '₹927.20', '15 minutes', 'withdraw/confirm']) expect(html).toContain(s);
    expect(html).not.toContain(TREASURY);
  });
  it('the locked quote shows exact amount, address, memo, rate, fees and expiry', () => {
    const q = quote(900_000); const html = p.lockedPage('tx1', q, false);
    for (const s of ['Send exactly 10 USDC', TREASURY, 'ABCD1234', '1 USDC = ₹92.72', 'Fees: ₹0.00', '₹927.20', q.expiresAt.toISOString()]) expect(html).toContain(s);
  });
  it('an expired quote says not to send and hides the address', () => {
    const html = p.lockedPage('tx1', quote(-1), true);
    expect(html).toContain('This quote has expired'); expect(html).toContain('Do not send'); expect(html).not.toContain(TREASURY);
  });
});

describe('every page', () => {
  it('escapes values that come from a request or a provider', () => {
    const price = { usdcAmount: EVIL, inrAmount: EVIL, inrPerUsdc: EVIL, rateSource: EVIL };
    const pages = [
      p.identityPage(EVIL, 'deposit'), p.amountPage(EVIL, 'deposit'), p.trustlinePage(EVIL), p.failurePage(EVIL), p.unpaidPage(EVIL),
      p.estimatePage(EVIL, EVIL, { rate: EVIL, inr: EVIL, source: EVIL }, 15), p.lockedPage(EVIL, quote(900_000), false), p.awaitingFundsPage(EVIL, quote(900_000)),
      p.checkoutPage(EVIL, { ...price, orderId: EVIL, keyId: EVIL, amountPaise: 1, name: EVIL }),
      p.sandboxPayPage(EVIL, price, { label: EVIL, lines: [EVIL], note: EVIL, intentUrl: EVIL }),
      p.boughtPage(EVIL, { hash: EVIL, ...price }), p.finishingPage(EVIL, EVIL),
      p.statusPage({ id: EVIL, withdrawal: false, status: EVIL, memo: EVIL, memoType: EVIL, destination: EVIL, hash: EVIL, message: EVIL, sends: EVIL, receives: EVIL }),
    ];
    for (const html of pages) expect(html).not.toContain('<script>alert(1)');
  });
  it('labels the network', () => expect(p.pausedPage()).toContain('Testnet'));
});
