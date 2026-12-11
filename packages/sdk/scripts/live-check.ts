#!/usr/bin/env -S npx tsx
/**
 * Manual live-testnet verification helper — the human steps of B6.
 *
 *   NORDSTERN_AGGREGATOR_URL=… NORDSTERN_ANCHOR_ID=… NORDSTERN_TEST_SECRET=S… npm run live -- <command>
 *
 *   anchors                      list anchors on the aggregator
 *   quote buy <INR> | sell <N>   compare indicative quotes
 *   auth                         SEP-10 against the anchor; prints the session (never the token)
 *   deposit-start [amount]       start a deposit; prints the interactive URL to open
 *   withdraw-start [amount]      start a withdrawal; prints the interactive URL to open
 *   status <txId> [--watch]      read (or watch) an anchor transaction
 *   trust                        add the asset trustline (asks to confirm)
 *   withdraw-pay <txId>          pay a withdrawal that reached pending_user_transfer_start (asks to confirm;
 *                                persists the record BEFORE sending; recovers any pending one first)
 *
 * The interactive step (KYC, payout details) is ALWAYS done by a human in the anchor's page.
 * Testnet only: the SDK client is created with network 'testnet'.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Keypair } from '@stellar/stellar-sdk';
import { type PaymentRecord, fiatAsset, money, stellarAsset } from '../src/index.js';
import { keypairWallet, liveConfig, makeClient } from '../tests/integration/_env.js';

const STORE = '.nordstern-live.json';
const load = (): { records: PaymentRecord[] } => (existsSync(STORE) ? JSON.parse(readFileSync(STORE, 'utf8')) : { records: [] });
const save = (d: { records: PaymentRecord[] }) => writeFileSync(STORE, JSON.stringify(d, null, 2));
const confirm = async (q: string) => { const rl = createInterface({ input: process.stdin, output: process.stdout }); const a = (await rl.question(`${q} [y/N] `)).trim().toLowerCase(); rl.close(); return a === 'y'; };

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const cfg = liveConfig();
  const ns = makeClient(cfg);
  const kp = cfg.secret ? Keypair.fromSecret(cfg.secret) : Keypair.random();
  if (!cfg.secret && !['anchors', 'quote'].includes(cmd ?? '')) console.log(`(no NORDSTERN_TEST_SECRET: using a throwaway key ${kp.publicKey()} — fund it & add a trustline yourself)`);
  const wallet = keypairWallet(kp);
  const anchor = await ns.anchors.get(cfg.anchorId);
  const a = anchor.assets.find((x) => x.issuer);
  if (!a) throw new Error('the anchor lists no asset with an issuer');
  const asset = stellarAsset(a.code, a.issuer!);
  const session = () => ns.sessions.open({ anchorId: cfg.anchorId, wallet });

  switch (cmd) {
    case 'anchors': console.table((await ns.anchors.list()).map((x) => ({ id: x.id, domain: x.homeDomain, network: x.network, available: x.available, assets: x.assets.map((y) => `${y.code}:${y.issuer?.slice(0, 6)}…`).join(','), rails: x.rails.join(',') }))); break;
    case 'quote': {
      const [side, amount] = args;
      const qs = side === 'sell'
        ? await ns.quotes.compare({ side: 'sell', send: money(asset, amount ?? cfg.sellAsset), fiat: fiatAsset('INR'), rail: cfg.rail })
        : await ns.quotes.compare({ side: 'buy', pay: money(fiatAsset('INR'), amount ?? cfg.buyInr), asset, rail: cfg.rail });
      console.table(qs.map((q) => ({ rank: q.rank, anchor: q.anchorId, pay: `${q.pay.amount}`, receive: `${q.receive.amount}`, fee: q.fee.amount, limits: `${q.limits.source}:${q.limits.min ?? '?'}..${q.limits.max ?? '?'}`, expires: q.expiresAt.toISOString() })));
      console.log('(indicative only: the anchor decides the final price)'); break;
    }
    case 'auth': { const s = await session(); console.log(JSON.stringify(s, null, 2)); break; }
    case 'deposit-start': case 'withdraw-start': {
      const s = await session();
      const t = cmd === 'deposit-start' ? await ns.deposits.start(s, { asset, amount: args[0] }) : await ns.withdrawals.start(s, { asset, amount: args[0] });
      console.log(`\n${t.kind} ${t.id} started on ${t.network}. Open this URL and complete the anchor's flow BY HAND (treat it as a secret):\n\n  ${t.url}\n`);
      console.log(`Then:  npm run live -- status ${t.id} --watch`); break;
    }
    case 'status': {
      const s = await session(); const id = args[0]; if (!id) throw new Error('status <txId>');
      if (args.includes('--watch')) { for await (const t of ns.transactions.watch(s, id, { asset, intervalMs: 3000 })) console.log(new Date().toISOString(), t.status, `(${t.phase})`, t.message ?? ''); }
      else console.log(JSON.stringify(await ns.transactions.get(s, id, { asset }), null, 2));
      break;
    }
    case 'trust': {
      const s = await session();
      const r = await ns.deposits.addTrustline(s, asset, { wallet, approve: async (sum) => { console.log(JSON.stringify(sum, null, 2)); return confirm('Add this trustline?'); } });
      console.log(r); break;
    }
    case 'withdraw-pay': {
      const s = await session(); const id = args[0]; if (!id) throw new Error('withdraw-pay <txId>');
      const store = load();
      for (const rec of store.records.filter((r) => r.anchorTransactionId === id)) {   // never pay again before settling an earlier attempt
        try { const r = await ns.withdrawals.recover(s, rec); console.log('An earlier payment is CONFIRMED:', r, '— not paying again.'); return; }
        catch (e) { if ((e as { code?: string }).code === 'payment_failed') { console.log('Earlier attempt definitively failed; continuing.'); store.records = store.records.filter((r) => r !== rec); save(store); } else throw e; }
      }
      const r = await ns.withdrawals.pay(s, { id, asset }, {
        wallet,
        approve: async (sum) => { console.log('\nPAYMENT SUMMARY\n', JSON.stringify(sum, null, 2)); return confirm('Send this payment?'); },
        onBeforeSubmit: (rec) => { const st = load(); st.records.push(rec); save(st); console.log(`(recorded ${rec.hash} in ${STORE} before sending)`); },
      });
      console.log('Paid:', r, `\nNow: npm run live -- status ${id} --watch`); break;
    }
    default: console.log('commands: anchors | quote buy|sell [amt] | auth | deposit-start [amt] | withdraw-start [amt] | status <id> [--watch] | trust | withdraw-pay <id>');
  }
}
main().catch((e) => { console.error(`\n${e?.name ?? 'Error'} [${e?.code ?? '-'}]: ${e?.message ?? e}`); if (e?.hash) console.error(`hash: ${e.hash}`); process.exit(1); });
