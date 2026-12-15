// @nordstern/sdk against the local TESTNET anchor: discovery, ranked quote comparison, validated SEP-10 session, SEP-24 deposit start.
// A throwaway testnet key is generated in memory; the SDK itself never handles secret keys (the wallet adapter signs).
// usage (from packages/sdk):  npx tsx examples/local-demo.mts            (needs demo/local/up.sh running)
import { Keypair, TransactionBuilder, type Transaction } from '@stellar/stellar-sdk';
import { Nordstern, money, fiatAsset, stellarAsset, type WalletAdapter } from '../src/index.ts';

const kp = Keypair.random();
const wallet: WalletAdapter = {
  getPublicKey: async () => kp.publicKey(),
  signTransaction: async (xdr, o) => { const tx = TransactionBuilder.fromXDR(xdr, o.networkPassphrase) as Transaction; tx.sign(kp); return tx.toXDR(); },
};
const ns = new Nordstern({ network: 'testnet', aggregatorUrl: process.env.NORDSTERN_AGGREGATOR_URL ?? 'http://localhost:3005', allowInsecureHttp: true, timeoutMs: 20_000 });

const anchors = await ns.anchors.list({ rail: 'UPI' });
console.log(`1. DISCOVER   ${anchors.length} anchor(s) on testnet:`);
for (const a of anchors) console.log(`   - ${a.id}  ${a.homeDomain}  assets: ${a.assets.map((x) => `${x.code}:${String(x.issuer).slice(0, 6)}…`).join(', ')}  rails: ${a.rails.join(',')}`);

const asset = anchors[0]!.assets[0]!;
const usd = stellarAsset(asset.code, asset.issuer as string);
const quotes = await ns.quotes.compare({ side: 'buy', pay: money(fiatAsset('INR'), '5000'), asset: usd, rail: 'UPI' });
console.log(`\n2. COMPARE    indicative quotes for INR 5000 (ranked by what you NET-receive; never binding):`);
for (const q of quotes) console.log(`   #${q.rank ?? '-'} ${q.anchorId}: receive ${q.receive.amount} ${asset.code}, fee ${q.fee.amount}, rate ${q.rate.inrPerUnit} INR (${q.rate.source}), guard: ${q.rate.guard?.status ?? 'n/a'}`);

const session = await ns.sessions.open({ anchorId: quotes[0]!.anchorId, wallet });
console.log(`\n3. SEP-10     session opened for ${kp.publicKey().slice(0, 8)}… (the challenge passed the SDK's full validation before the wallet signed)`);

const d = await ns.deposits.start(session, { asset: usd, amount: '100' });
console.log(`\n4. SEP-24     deposit started: id ${d.id}`);
console.log(`   interactive URL on the anchor's own host: ${new URL(d.url).origin} (validated; treat as a secret)`);
console.log('   the SDK never completes the interactive step or bypasses KYC.\n');
