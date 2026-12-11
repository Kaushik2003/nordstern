import { Buffer } from 'buffer';
window.Buffer = window.Buffer ?? Buffer;
import { SmartAccountKit, MemoryStorage } from 'smart-account-kit';
import { createEd25519Signer, createCallContractContext } from 'smart-account-kit';
let kit;
window.demo = {
  async create(cfg) {
    kit = new SmartAccountKit({ rpcUrl: cfg.rpcUrl, networkPassphrase: cfg.passphrase, accountWasmHash: cfg.wasmHash, webauthnVerifierAddress: cfg.verifier, ed25519VerifierAddress: cfg.ed25519Verifier,
      relayerUrl: cfg.relayerUrl, rpId: location.hostname, rpName: 'NordStern recovery demo', allowedOrigins: [location.origin], indexerUrl: false, storage: new MemoryStorage() });
    const w = await kit.createWallet('NordStern', 'recovery-demo', { autoSubmit: true });
    return { contractId: w.contractId };
  },
  // Register an offline backup key in its OWN, least-privilege context rule: it may act only on calls to `token`
  // (so it can move that asset out, but cannot add signers, upgrade or reconfigure the wallet). Putting it in the default rule
  // instead would make the wallet require BOTH signers for everything (rules with several signers need all of them).
  // Authorised by the PASSKEY; gas via the relayer.
  async addRecoveryKey(secret, token) {
    const { publicKey } = kit.externalSigners.addEd25519FromSecret(secret);
    const signer = createEd25519Signer(kit.ed25519VerifierAddress, Buffer.from(publicKey, 'hex'));
    const r = await kit.signAndSubmitAdmin(await kit.rules.add(createCallContractContext(token), 'Recovery: token', [signer], new Map()));
    return { ok: r.success, hash: r.hash, error: r.error?.message, publicKeyHex: publicKey, ruleCount: String(await (async () => { try { const c = await kit.rules.count(); return c?.result ?? c; } catch { return '?'; } })()) };
  },
  // Normal path: the passkey authorises a transfer out of the wallet.
  async transferOut(token, to, amount) { const r = await kit.transfer(token, to, amount); return { ok: r.success, hash: r.hash, error: r.error?.message }; },
};
