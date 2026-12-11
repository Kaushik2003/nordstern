import { customersRepo } from '../repositories/customers.repo.js';
import { customerWalletsRepo } from '../repositories/customerWallets.repo.js';
import { customerWalletChallengesRepo } from '../repositories/customerWalletChallenges.repo.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { buildChallengeXdr, verifySignedChallenge, newNonce, CHALLENGE_TTL_MS, isContractAddress, buildContractChallenge, newContractNonce, verifyContractChallenge, type SimulateRpc } from '../lib/walletProof.js';

const isStellarAddress = (a: string) => /^G[A-Z2-7]{55}$/.test(a);

function shape(c: NonNullable<Awaited<ReturnType<typeof customersRepo.findById>>>) {
  return { id: c.id, email: c.email, fullName: c.fullName, kycStatus: c.kycStatus, preferences: c.preferences, createdAt: c.createdAt };
}

export interface ContractProofDeps { available: () => boolean; latestLedger: () => Promise<number>; proof: () => { simulate: SimulateRpc; simulationSource: string } }
// env is loaded lazily: importing this service (and its unit tests) must not require the whole process environment.
const loadEnv = async () => (await import('../config/env.js')).env;
async function rpc(method: string, params: unknown): Promise<any> {
  const env = await loadEnv();
  const r = await fetch(env.SOROBAN_RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return ((await r.json()) as { result?: unknown }).result;
}
const defaultContractDeps: ContractProofDeps = {
  available: () => { const e = process.env; return !!e.WALLET_PROOF_SIM_ACCOUNT && /^testnet$/i.test(e.STELLAR_NETWORK ?? 'TESTNET'); },
  latestLedger: async () => { const n = Number((await rpc('getLatestLedger', {}))?.sequence); if (!Number.isInteger(n) || n <= 0) throw badRequest('The network is unavailable. Try again.'); return n; },
  proof: () => ({ simulationSource: process.env.WALLET_PROOF_SIM_ACCOUNT!, simulate: async (txXdr) => { const r = await rpc('simulateTransaction', { transaction: txXdr }); return r === undefined ? undefined : { error: (r as { error?: string }).error }; } }),
};

export const customerService = {
  async me(id: string) {
    const c = await customersRepo.findById(id);
    if (!c) throw notFound('Customer not found');
    return shape(c);
  },

  async updateProfile(id: string, patch: { fullName?: string; preferences?: Record<string, unknown> }) {
    const c = await customersRepo.updateProfile(id, patch);
    return shape(c);
  },

  listWallets: (id: string) => customerWalletsRepo.listForCustomer(id),

  // ── Wallet ownership proof (Identity Phase 1) ───────────────────────────────
  // Linking is a two-step, cryptographically-proven flow. A wallet is a signing
  // CAPABILITY the customer proves control of — never an arbitrary address they type.

  // Step 1: issue a challenge. Rejects addresses already bound to ANOTHER identity so a
  // wallet belongs to at most one customer (globally-unique bond). Re-proving one's own
  // wallet is allowed (re-verification / relabel).
  async createWalletChallenge(customerId: string, address: string, network: 'testnet' | 'mainnet') {
    const addr = address.trim();
    if (!isStellarAddress(addr)) throw badRequest("That doesn't look like a valid wallet address");

    const owner = await customerWalletsRepo.findByAddressAnyCustomer(addr);
    if (owner && owner.customerId !== customerId) {
      throw conflict('That wallet is already linked to another account');
    }

    const nonce = newNonce();
    const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);
    await customerWalletChallengesRepo.create(customerId, addr, nonce, network, expiresAt);
    const challengeXdr = buildChallengeXdr(addr, nonce, network);
    return { address: addr, network, challengeXdr, expiresAt };
  },

  // Step 2: verify the signed challenge and record the proven bond. Fails closed on a bad,
  // stale, replayed, or wrong-signer signature. The proof record is the first concrete
  // instance of the future proven-capability (credentials) model.
  async verifyWalletChallenge(customerId: string, address: string, signedXdr: string, label: string | null) {
    const addr = address.trim();
    if (!isStellarAddress(addr)) throw badRequest("That doesn't look like a valid wallet address");

    const challenge = await customerWalletChallengesRepo.findActive(customerId, addr);
    if (!challenge) throw badRequest('No active verification for this wallet. Start again.');

    const ok = verifySignedChallenge(signedXdr, addr, challenge.nonce, challenge.network);
    if (!ok) throw badRequest('Could not verify wallet ownership. Please sign the exact request shown.');

    // Consume atomically — a challenge is single-use even under concurrent requests.
    const consumed = await customerWalletChallengesRepo.consume(challenge.id);
    if (!consumed) throw badRequest('This verification was already used. Start again.');

    // Re-check global uniqueness at write time (TOCTOU): another account may have proven it
    // between challenge issuance and now.
    const existing = await customerWalletsRepo.findByAddressAnyCustomer(addr);
    if (existing) {
      if (existing.customerId === customerId) return existing; // idempotent re-link of own wallet
      throw conflict('That wallet is already linked to another account');
    }

    return customerWalletsRepo.addProven(customerId, addr, label, challenge.network, {
      provenAt: new Date(),
      proofType: 'signed_challenge',
      proofNonce: challenge.nonce,
      proofSignature: signedXdr,
    });
  },

  // ── Smart-wallet (C...) ownership proof ─────────────────────────────────────────────────────────────────
  // The wallet must authorise a no-op Soroban call of its own and the NETWORK must accept that authorisation (passkey
  // verified by the wallet contract). Testnet only. The proof binds to (customer, address, nonce, expiry ledger) and is single-use.
  async createContractWalletChallenge(customerId: string, address: string, deps: ContractProofDeps = defaultContractDeps) {
    const addr = address.trim();
    if (!isContractAddress(addr)) throw badRequest("That doesn't look like a valid smart-wallet address");
    if (!deps.available()) throw badRequest('Smart-wallet linking is not available on this deployment');
    const owner = await customerWalletsRepo.findByAddressAnyCustomer(addr);
    if (owner && owner.customerId !== customerId) throw conflict('That wallet is already linked to another account');
    const latest = await deps.latestLedger();
    const expiryLedger = latest + 60;                          // ~5 min
    const nonce = newContractNonce();
    const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);
    await customerWalletChallengesRepo.create(customerId, addr, nonce, 'testnet', expiresAt, { expiryLedger });
    return { address: addr, network: 'testnet' as const, entryXdr: buildContractChallenge(addr, nonce, expiryLedger, 'testnet'), expiresAt };
  },

  async verifyContractWallet(customerId: string, address: string, signedEntryXdr: string, label: string | null, deps: ContractProofDeps = defaultContractDeps) {
    const addr = address.trim();
    if (!isContractAddress(addr)) throw badRequest("That doesn't look like a valid smart-wallet address");
    if (!deps.available()) throw badRequest('Smart-wallet linking is not available on this deployment');
    const challenge = await customerWalletChallengesRepo.findActive(customerId, addr);
    if (!challenge || challenge.kind !== 'contract' || challenge.expiryLedger == null) throw badRequest('No active verification for this wallet. Start again.');
    const ok = await verifyContractChallenge(signedEntryXdr, addr, challenge.nonce, challenge.expiryLedger, challenge.network, deps.proof());
    if (!ok) throw badRequest('Could not verify wallet ownership. Please approve the exact request shown.');
    const consumed = await customerWalletChallengesRepo.consume(challenge.id);
    if (!consumed) throw badRequest('This verification was already used. Start again.');
    const existing = await customerWalletsRepo.findByAddressAnyCustomer(addr);
    if (existing) {
      if (existing.customerId === customerId) return existing;
      throw conflict('That wallet is already linked to another account');
    }
    return customerWalletsRepo.addProven(customerId, addr, label, challenge.network, {
      provenAt: new Date(), proofType: 'contract_auth', proofNonce: challenge.nonce, proofSignature: signedEntryXdr,
    });
  },

  async removeWallet(id: string, walletId: string) {
    const ok = await customerWalletsRepo.remove(id, walletId);
    if (!ok) throw notFound('Wallet not found');
  },

  async kyc(id: string) {
    const c = await customersRepo.findById(id);
    if (!c) throw notFound('Customer not found');
    return { kycStatus: c.kycStatus, verifiedAt: c.diditVerifiedAt, sessionId: c.diditSessionId };
  },
};
