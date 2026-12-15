// Decode Gaian's UNSIGNED order transaction (read-only; nothing here signs or submits) and report what it does and which network it is for.
import { TransactionBuilder, Networks } from '@stellar/stellar-sdk';

// Known Circle USDC issuers: the asset in the XDR reveals which Stellar network the sandbox uses.
export const USDC_ISSUERS = { 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN': 'mainnet', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5': 'testnet' };

export function analyseXdr(b64, expected) {
  const out = { parsedAs: [] };
  for (const [net, pass] of [['testnet', Networks.TESTNET], ['mainnet', Networks.PUBLIC]]) {
    try {
      const tx = TransactionBuilder.fromXDR(b64, pass); if (tx.innerTransaction) { out.feeBump = true; continue; }
      out.parsedAs.push(net);
      out.tx = { source: tx.source, sequence: tx.sequence, fee: tx.fee, memoType: tx.memo?.type, memo: tx.memo?.value ? String(tx.memo.value) : null, timeBounds: tx.timeBounds ?? null, signatures: tx.signatures.length,
        operations: tx.operations.map((o) => o.type === 'payment' ? { type: o.type, destination: o.destination, asset: o.asset.isNative() ? 'XLM' : `${o.asset.code}:${o.asset.issuer}`, amount: o.amount, opSource: o.source ?? null }
          : o.type === 'pathPaymentStrictReceive' ? { type: o.type, destination: o.destination, sendAsset: o.sendAsset.isNative() ? 'XLM' : `${o.sendAsset.code}:${o.sendAsset.issuer}`, sendMax: o.sendMax, destAsset: o.destAsset.isNative() ? 'XLM' : `${o.destAsset.code}:${o.destAsset.issuer}`, destAmount: o.destAmount, opSource: o.source ?? null }
          : { type: o.type }) };
    } catch { /* not valid on this network */ }
  }
  const issuers = (out.tx?.operations ?? []).flatMap((o) => [o.asset, o.destAsset, o.sendAsset]).filter(Boolean).map((a) => a.split(':')[1]).filter(Boolean);
  out.networkFromIssuer = issuers.map((i) => USDC_ISSUERS[i] ?? 'unknown-issuer');
  out.checks = expected ? {
    oneOperation: out.tx?.operations.length === 1,
    destinationIsDepositAddress: out.tx?.operations.every((o) => o.destination === expected.depositAddress),
    memoIsTextAndMatches: out.tx?.memoType === 'text' && out.tx?.memo === expected.memo,
    amountMatchesSettlement: out.tx?.operations.every((o) => (o.amount ?? o.destAmount) === expected.settlementAmount || Number(o.amount ?? o.destAmount) === Number(expected.settlementAmount)),
    timeBoundsPresent: !!out.tx?.timeBounds, maxTimeVsExpiresAt: out.tx?.timeBounds ? { maxTime: out.tx.timeBounds.maxTime, expiresAt: expected.expiresAt } : null,
    unsigned: out.tx?.signatures === 0,
  } : null;
  return out;
}
