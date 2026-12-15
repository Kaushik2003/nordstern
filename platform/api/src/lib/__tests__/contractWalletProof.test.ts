import { describe, it, expect, vi } from 'vitest';
import { Address, Keypair, StrKey, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { buildContractChallenge, verifyContractChallenge, newContractNonce, isContractAddress } from '../walletProof.js';

const WALLET = StrKey.encodeContract(Buffer.alloc(32, 7)); const OTHER = StrKey.encodeContract(Buffer.alloc(32, 9));
const SRC = Keypair.random().publicKey(); const NONCE = '123456789'; const EXP = 6_200_000;
// A "signature" the network would verify: for these unit tests any non-void ScVal stands in (the NETWORK check is the simulate stub).
const sign = (b64: string, mutate?: (e: xdr.SorobanAuthorizationEntry) => void) => {
  const e = xdr.SorobanAuthorizationEntry.fromXDR(b64, 'base64'); e.credentials().address().signature(xdr.ScVal.scvVec([xdr.ScVal.scvMap([])])); mutate?.(e); return e.toXDR('base64');
};
const ok = () => vi.fn(async (_tx: string) => ({}));
const run = (signed: string, o: { addr?: string; nonce?: string; exp?: number; net?: 'testnet' | 'mainnet'; sim?: (tx: string) => Promise<{ error?: string } | undefined> } = {}) =>
  verifyContractChallenge(signed, o.addr ?? WALLET, o.nonce ?? NONCE, o.exp ?? EXP, o.net ?? 'testnet', { simulate: o.sim ?? ok(), simulationSource: SRC });
const challenge = () => buildContractChallenge(WALLET, NONCE, EXP, 'testnet');

describe('contract-wallet ownership proof', () => {
  it('accepts our exact entry once signed and accepted by the network', async () => {
    const sim = ok(); expect(await run(sign(challenge()), { sim })).toBe(true);
    expect(sim).toHaveBeenCalledOnce();
  });
  it('simulates the transfer(wallet, wallet, 0) of the native asset contract with the signed entry attached', async () => {
    let seen = ''; await run(sign(challenge()), { sim: async (t) => { seen = t; return {}; } });
    const env = xdr.TransactionEnvelope.fromXDR(seen, 'base64'); const op = env.v1().tx().operations()[0]!.body().invokeHostFunctionOp();
    const inv = op.hostFunction().invokeContract(); expect(inv.functionName().toString()).toBe('transfer');
    expect(inv.args()[0]!.toXDR('base64')).toBe(new Address(WALLET).toScVal().toXDR('base64')); expect(inv.args()[1]!.toXDR('base64')).toBe(new Address(WALLET).toScVal().toXDR('base64'));
    expect(op.auth()).toHaveLength(1);
  });
  it('rejects an UNSIGNED entry without even asking the network', async () => { const sim = ok(); expect(await run(challenge(), { sim })).toBe(false); expect(sim).not.toHaveBeenCalled(); });
  it('rejects when the network does not accept the signature (wrong passkey / tampered)', async () => {
    expect(await run(sign(challenge()), { sim: async () => ({ error: 'HostError: Error(Auth, InvalidAction)' }) })).toBe(false);
    expect(await run(sign(challenge()), { sim: async () => undefined })).toBe(false);
    expect(await run(sign(challenge()), { sim: async () => { throw new Error('rpc down'); } })).toBe(false);
  });
  it.each([
    ['another wallet\'s entry', (o: any) => { o.addr = OTHER; }],
    ['a different nonce (replay of another issuance)', (o: any) => { o.nonce = '999'; }],
    ['a different expiry', (o: any) => { o.exp = EXP + 1; }],
    ['mainnet (smart wallets are testnet-only)', (o: any) => { o.net = 'mainnet'; }],
    ['a non-contract address', (o: any) => { o.addr = Keypair.random().publicKey(); }],
  ])('rejects %s', async (_n, f) => { const o: any = {}; f(o); const sim = ok(); expect(await run(sign(challenge()), { ...o, sim })).toBe(false); expect(sim).not.toHaveBeenCalled(); });
  it('rejects an entry whose INVOCATION was swapped for something that moves money (amount, recipient, function, sub-invocation)', async () => {
    const swap = (mut: (inv: xdr.InvokeContractArgs) => void) => sign(challenge(), (e) => { mut(e.rootInvocation().function().contractFn()); });
    const sim = ok();
    expect(await run(swap((i) => { i.args([i.args()[0]!, new Address(OTHER).toScVal(), nativeToScVal(0n, { type: 'i128' })]); }), { sim })).toBe(false);
    expect(await run(swap((i) => { i.args([i.args()[0]!, i.args()[1]!, nativeToScVal(1n, { type: 'i128' })]); }), { sim })).toBe(false);
    expect(await run(swap((i) => { i.functionName('approve'); }), { sim })).toBe(false);
    expect(await run(sign(challenge(), (e) => { e.rootInvocation().subInvocations([xdr.SorobanAuthorizedInvocation.fromXDR(e.rootInvocation().toXDR())]); }), { sim })).toBe(false);
    expect(sim).not.toHaveBeenCalled();
  });
  it('rejects garbage', async () => { expect(await run('AAAA')).toBe(false); expect(await run('')).toBe(false); });
  it('nonces are positive int64s and differ', () => { const a = newContractNonce(), b = newContractNonce(); expect(a).not.toBe(b); expect(BigInt(a) > 0n && BigInt(a) < 2n ** 63n).toBe(true); });
  it('issuance refuses non-contract addresses', () => { expect(isContractAddress(WALLET)).toBe(true); expect(() => buildContractChallenge(Keypair.random().publicKey(), NONCE, EXP, 'testnet')).toThrow(); });
});
