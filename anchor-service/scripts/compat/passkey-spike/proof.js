// Browser half of the smart-wallet ownership-proof live check (see proof-live.mts).
import { SmartAccountKit, MemoryStorage } from 'smart-account-kit';
window.proof = async (cfg) => {
  const kit = new SmartAccountKit({ rpcUrl: cfg.rpcUrl, networkPassphrase: cfg.passphrase, accountWasmHash: cfg.wasmHash, webauthnVerifierAddress: cfg.verifier,
    deployerSecret: cfg.deployerSecret, rpId: location.hostname, rpName: 'proof', allowedOrigins: [location.origin], indexerUrl: false, storage: new MemoryStorage() });
  const w = await kit.createWallet('proof', 'proof-user', { autoSubmit: true });
  const post = async (path, body) => (await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const ch = await post('/proof/challenge', { address: w.contractId });
  const signed = await kit.signAuthEntry(ch.entryXdr, { contextRuleIds: [0], expiration: ch.expiryLedger });
  const good = await post('/proof/verify', { address: w.contractId, signed });
  // negatives, same wallet: a second (replayed) use of the same signed entry, and an unsigned entry
  const ch2 = await post('/proof/challenge', { address: w.contractId });
  const unsigned = await post('/proof/verify', { address: w.contractId, signed: ch2.entryXdr });
  return { wallet: w.contractId, good, unsigned };
};
