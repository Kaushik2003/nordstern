import { SmartAccountKit, MemoryStorage } from 'smart-account-kit';
window.spike = async (cfg) => {
  const out = { steps: [] }; const step = (s, d) => { out.steps.push(s); console.log('[spike]', s, d ?? ''); };
  const kit = new SmartAccountKit({
    rpcUrl: cfg.rpcUrl, networkPassphrase: cfg.passphrase, accountWasmHash: cfg.wasmHash, webauthnVerifierAddress: cfg.verifier,
    ...(cfg.relayerUrl ? { relayerUrl: cfg.relayerUrl } : { deployerSecret: cfg.deployerSecret }), rpId: location.hostname, rpName: 'NordStern spike', allowedOrigins: [location.origin], indexerUrl: false,
    ...(MemoryStorage ? { storage: new MemoryStorage() } : {}),
  });
  step('kit constructed');
  const w = await kit.createWallet('NordStern spike', 'spike-user', { autoSubmit: true });
  out.contractId = w.contractId; out.credentialId = w.credentialId; step('wallet created (passkey registered + deployed)', w.contractId);
  // SEP-45: challenge from our proxy of the Anchor Platform
  const ch = await (await fetch(`/p/challenge?account=${w.contractId}`)).json(); out.entries = ch.entries.length; step('challenge', ch.entries.length + ' entries, client index ' + ch.clientIndex);
  const signed = [];
  for (let i = 0; i < ch.entries.length; i++) {
    if (i === ch.clientIndex) { const s = await kit.signAuthEntry(ch.entries[i], { contextRuleIds: cfg.contextRuleIds ?? [0] }); signed.push(s); step('client entry signed with passkey'); }
    else signed.push(ch.entries[i]);
  }
  const tok = await (await fetch('/p/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries: signed }) })).json();
  out.token = tok; return out;
};
