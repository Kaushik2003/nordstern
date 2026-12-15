import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BIZ_ROUTES, MORE_INFO_PATH, bizPathRule, routedToBusinessServer } from './sep24Routes.js';

// Regression: the business-server once claimed `Path(/sep24/transaction)` on the shared anchor host. That path is the SEP-24
// status API (JSON) that wallets and @nordstern/sdk poll, so tracking any transaction silently broke. Found by testing a
// provisioned anchor from a browser; the old local demo edge routed differently and hid it.

test('the SEP-24 protocol endpoints stay with the Anchor Platform', () => {
  for (const p of [
    '/sep24/info', '/sep24/transaction', '/sep24/transactions', '/sep24/transactions/deposit/interactive',
    '/sep24/transactions/withdraw/interactive', '/sep24/fee', '/sep24/transactions/4251c6be-a039-4737-a225-b583f329e06e',
  ]) assert.equal(routedToBusinessServer(p), false, `${p} must be served by the Anchor Platform`);
});

test('the business-server surfaces are routed to the business-server', () => {
  for (const p of ['/sep24/interactive', '/sep24/interactive/deposit', '/sep24/kyc/callback', '/sep24/razorpay/webhook', MORE_INFO_PATH])
    assert.equal(routedToBusinessServer(p), true, `${p} must be served by the business-server`);
});

test('the more-info page is not the SEP-24 status path', () => {
  assert.notEqual(MORE_INFO_PATH, '/sep24/transaction');
  assert.ok(!MORE_INFO_PATH.startsWith('/sep24/transactions'));
});

test('the Traefik rule is built from the same routes the matcher uses', () => {
  const rule = bizPathRule();
  for (const r of BIZ_ROUTES) assert.ok(rule.includes(`${r.kind === 'exact' ? 'Path' : 'PathPrefix'}(\`${r.path}\`)`), `rule is missing ${r.path}`);
  assert.ok(!rule.includes('/sep24/transaction`'), 'the rule must not mention the SEP-24 status path');
});
