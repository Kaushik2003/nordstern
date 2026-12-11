import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type PaymentRecord, stellarAsset } from '../../src/index.js';
import { keypairWallet, liveConfig, makeClient, record, testKeypair } from './_env.js';

const cfg = liveConfig();
const enabled = !!(cfg.e2eWithdrawalTx && cfg.allowPayment && cfg.secret);

/**
 * MOVES TESTNET FUNDS. Runs only when explicitly enabled, because it needs a human step first:
 *   1. `npm run live -- withdraw-start 10`   → open the printed URL and finish the anchor's KYC / payout form
 *   2. NORDSTERN_E2E_WITHDRAWAL_TX=<id> NORDSTERN_ALLOW_PAYMENT=1 NORDSTERN_TEST_SECRET=S... npm run test:integration
 * When not enabled this is reported as SKIPPED with the reason — it is not counted as verification.
 */
describe.skipIf(!enabled)('LIVE withdrawal payment (gated: needs NORDSTERN_E2E_WITHDRAWAL_TX + NORDSTERN_ALLOW_PAYMENT=1 + NORDSTERN_TEST_SECRET)', () => {
  it('pays the anchor exactly as instructed, persists the record first, and the anchor completes the withdrawal', async () => {
    const ns = makeClient(cfg);
    const kp = testKeypair(cfg);
    const anchor = await ns.anchors.get(cfg.anchorId);
    const a = anchor.assets.find((x) => x.issuer)!;
    const asset = stellarAsset(a.code, a.issuer!);
    const session = await ns.sessions.open({ anchorId: cfg.anchorId, wallet: keypairWallet(kp) });

    const before = await ns.transactions.get(session, cfg.e2eWithdrawalTx!, { asset });
    expect(before.status, 'finish the interactive step first (status must be pending_user_transfer_start)').toBe('pending_user_transfer_start');

    let rec: PaymentRecord | undefined;
    const receipt = await ns.withdrawals.pay(session, { id: before.id, asset }, {
      wallet: keypairWallet(kp),
      approve: (s) => { console.log('PAYING', JSON.stringify(s)); return true; },
      onBeforeSubmit: (r) => { rec = r; writeFileSync(`payment-${r.anchorTransactionId}.json`, JSON.stringify(r)); },
    });
    expect(rec?.hash).toBe(receipt.hash);

    const done = await ns.transactions.waitForTerminal(session, before.id, { asset, intervalMs: 3000, timeoutMs: 600_000 });
    record('withdrawalPayment', { receipt, finalStatus: done.status, stellarTransactionId: done.stellarTransactionId, amountOut: done.amountOut });
    expect(done.status).toBe('completed');
    expect(done.stellarTransactionId).toBe(receipt.hash);
  });
});
