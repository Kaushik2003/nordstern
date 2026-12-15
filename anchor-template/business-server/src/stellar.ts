import BigNumber from 'bignumber.js';
import {
  Keypair, Horizon, TransactionBuilder, BASE_FEE, Operation, Asset, Memo, StrKey, Address, Contract, nativeToScVal, rpc,
} from '@stellar/stellar-sdk';
import {
  HORIZON_URL, SOROBAN_RPC_URL, TREASURY_PUBLIC, TREASURY_SECRET, ASSET_CODE, ASSET_ISSUER_PUBLIC, NET_PASS,
} from './config.js';

// ─── Stellar helpers ───────────────────────────────────────────────────────────
// The anchor holds a USDC float and TRANSFERS real USDC (it does not mint).
// Deposit = treasury → user; withdrawal detection/payout is Phase C.

const horizon = new Horizon.Server(HORIZON_URL);
const usdcAsset = () => new Asset(ASSET_CODE, ASSET_ISSUER_PUBLIC);

// Deterministic memo derived from the transaction id. On withdrawal the Platform
// stores it and the Observer matches the incoming USDC payment by it.
export function generateMemo(transactionId: string): string {
  return transactionId.replace(/-/g, '').slice(0, 8).toUpperCase();
}

// The anchor's USDC float. Returns the balance string, '0' if the trustline exists
// but is empty, or null if the treasury isn't set / has no USDC trustline.
export async function getTreasuryUsdcBalance(): Promise<string | null> {
  if (!TREASURY_PUBLIC) return null;
  const account = await horizon.loadAccount(TREASURY_PUBLIC);
  const bal = account.balances.find(
    (b: any) => b.asset_code === ASSET_CODE && b.asset_issuer === ASSET_ISSUER_PUBLIC,
  );
  return bal ? bal.balance : null;
}

// Treasury balances (XLM + USDC) for the operator dashboard.
export async function getTreasuryBalances(): Promise<{ xlm: string | null; usdc: string | null }> {
  if (!TREASURY_PUBLIC) return { xlm: null, usdc: null };
  const account = await horizon.loadAccount(TREASURY_PUBLIC);
  const xlm = account.balances.find((b: any) => b.asset_type === 'native')?.balance ?? null;
  const usdc = account.balances.find(
    (b: any) => b.asset_code === ASSET_CODE && b.asset_issuer === ASSET_ISSUER_PUBLIC,
  )?.balance ?? null;
  return { xlm, usdc };
}

// Reserve guardrail — refuse to release USDC the treasury float can't cover.
// This is what makes the anchor a liquidity provider rather than a minter.
export async function assertTreasuryReserve(amount: string): Promise<void> {
  const bal = await getTreasuryUsdcBalance();
  if (bal === null) throw new Error('treasury has no USDC trustline — run scripts/fund-treasury.mjs');
  if (Number(bal) < Number(amount)) {
    throw new Error(`insufficient USDC float: treasury holds ${bal}, deposit needs ${amount}`);
  }
}

// Does the recipient have a USDC trustline? A payment to an account without one
// fails; a real wallet establishes it before deposit. We surface a clear error.
/**
 * Is the asset's Stellar Asset Contract deployed? Contract accounts can only hold/receive a classic asset through its SAC,
 * so a deposit to a smart wallet is undeliverable until it exists. Checked BEFORE the customer pays fiat. A positive answer
 * is cached (a deployed contract never disappears except on a testnet reset); a negative or failed lookup is never cached
 * and a failed lookup counts as "not ready" (fail closed: never take fiat we cannot deliver against).
 */
let sacReadyUntil = 0;
export async function assetContractReady(deps: { server?: Pick<rpc.Server, 'getLedgerEntries'>; now?: () => number } = {}): Promise<boolean> {
  const now = (deps.now ?? Date.now)();
  if (now < sacReadyUntil) return true;
  try {
    const server = deps.server ?? new rpc.Server(SOROBAN_RPC_URL);
    const r = await server.getLedgerEntries(new Contract(usdcAsset().contractId(NET_PASS)).getFootprint());
    if (r.entries.length > 0) { sacReadyUntil = now + 10 * 60_000; return true; }
    return false;
  } catch { return false; }
}
export const _resetSacCache = () => { sacReadyUntil = 0; };

export const isContractAccount = (account: string): boolean => StrKey.isValidContract(account);

export async function hasUsdcTrustline(account: string): Promise<boolean> {
  // A contract (C…) account holds the asset as a Stellar Asset Contract balance: there is no trustline to have or
  // to wait for, so it can always receive (the deposit is a SAC transfer, see sendUsdcToContract).
  if (isContractAccount(account)) return true;
  try {
    const acct = await horizon.loadAccount(account);
    return acct.balances.some(
      (b: any) => b.asset_code === ASSET_CODE && b.asset_issuer === ASSET_ISSUER_PUBLIC,
    );
  } catch {
    return false; // account not found / unfunded
  }
}

// Deposit on-ramp: transfer USDC from the treasury float to the user.
// The payment carries a deterministic text memo (derived from the SEP transaction
// id) so a landed-but-unrecorded transfer can later be found on-chain by
// `findTreasuryPayment` — this is what makes the release idempotent and
// crash-recoverable (see releases.ts). The memo is optional so older callers /
// tests still work, but the release path always passes it.
export async function sendUsdc(destination: string, amount: string, memo?: string, onBeforeSend?: (hash: string) => Promise<void>): Promise<string> {
  if (!TREASURY_SECRET) throw new Error('TREASURY_SECRET not set');
  if (isContractAccount(destination)) return sendUsdcToContract(destination, amount, memo, { ...(onBeforeSend ? { onBeforeSend } : {}) });
  const keypair = Keypair.fromSecret(TREASURY_SECRET);
  const account = await horizon.loadAccount(TREASURY_PUBLIC);
  const builder = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NET_PASS })
    .addOperation(Operation.payment({ destination, asset: usdcAsset(), amount }))
    .setTimeout(30);
  if (memo) builder.addMemo(Memo.text(memo));
  const tx = builder.build();
  tx.sign(keypair);
  const result = await horizon.submitTransaction(tx);
  return (result as any).hash;
}

// ── Deposit to a CONTRACT (C…) account (passkey smart wallet) ───────────────────────────────────────────
// A classic `payment` cannot target a C address: the treasury invokes the asset's Stellar Asset Contract
// `transfer(from, to, amount)` instead. SOROBAN TRANSACTIONS CANNOT CARRY A MEMO (verified live), so the memo-based
// crash recovery used for classic payments is impossible. Instead the signed transaction's HASH is deterministic and is
// persisted BEFORE it is sent (`onBeforeSend`); recovery asks the chain about that exact hash (findContractTransfer).
// The transaction has a hard 30 s deadline: once it passes it can never land, which is what makes "hash not on chain after
// the stale window → re-drive with a fresh transaction" safe. This function never resends: an unconfirmed submit throws
// and the release machinery decides, after asking the chain.
export interface SorobanLike {
  getAccount(a: string): Promise<any>;
  prepareTransaction(tx: any): Promise<any>;
  sendTransaction(tx: any): Promise<any>;
  getTransaction(hash: string): Promise<any>;
}
const CONFIRM_WAIT_MS = 45_000;
/** The transfer was submitted but its outcome could not be established here. It may well have landed: NEVER treat as failure. */
export class UnconfirmedTransferError extends Error {
  constructor(public readonly hash: string, detail: string) { super(`soroban transfer ${hash} unconfirmed: ${detail}`); this.name = 'UnconfirmedTransferError'; }
}

// Default Soroban server. Submission/simulation use the SDK; CONFIRMATION polls the raw JSON-RPC `status` only: this
// package's @stellar/stellar-sdk (13.x) cannot decode current ledger-meta XDR ("Bad union switch: 4"), which made a
// transfer that had SUCCEEDED look like a failure. Reading just the status avoids the decoder (and an SDK upgrade).
function defaultSorobanServer(): SorobanLike {
  const sdk = new rpc.Server(SOROBAN_RPC_URL);
  return {
    getAccount: (a) => sdk.getAccount(a),
    prepareTransaction: (t) => sdk.prepareTransaction(t),
    sendTransaction: (t) => sdk.sendTransaction(t),
    getTransaction: async (hash) => {
      const res = await fetch(SOROBAN_RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: { hash } }) });
      const j = (await res.json()) as { result?: { status?: string }; error?: unknown };
      if (!j.result?.status) throw new Error(`getTransaction: ${JSON.stringify(j.error ?? j).slice(0, 120)}`);
      return { status: j.result.status };
    },
  };
}
export async function sendUsdcToContract(destination: string, amount: string, _memo?: string, deps: { server?: SorobanLike; now?: () => number; sleep?: (ms: number) => Promise<void>; onBeforeSend?: (hash: string) => Promise<void> } = {}): Promise<string> {
  if (!TREASURY_SECRET) throw new Error('TREASURY_SECRET not set');
  if (!isContractAccount(destination)) throw new Error('sendUsdcToContract: destination is not a contract address');
  const server: SorobanLike = deps.server ?? defaultSorobanServer();
  const now = deps.now ?? Date.now, sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const stroops = new BigNumber(amount).shiftedBy(7);
  if (!stroops.isInteger() || stroops.lte(0)) throw new Error(`invalid amount ${amount}`);
  const keypair = Keypair.fromSecret(TREASURY_SECRET);
  const sac = new Contract(usdcAsset().contractId(NET_PASS));
  const source = await server.getAccount(TREASURY_PUBLIC);
  const builder = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: NET_PASS })
    .addOperation(sac.call('transfer', new Address(TREASURY_PUBLIC).toScVal(), new Address(destination).toScVal(), nativeToScVal(BigInt(stroops.toFixed(0)), { type: 'i128' })))
    .setTimeout(30);
  const prepared = await server.prepareTransaction(builder.build());   // simulate: fails here (nothing sent) if the transfer would not succeed
  prepared.sign(keypair);
  await deps.onBeforeSend?.(prepared.hash().toString('hex'));          // durable BEFORE the network can see it
  const sent = await server.sendTransaction(prepared);
  if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') throw new Error(`soroban submit rejected (${sent.status}); nothing landed`);
  const hash: string = sent.hash;
  const deadline = now() + CONFIRM_WAIT_MS;
  for (;;) {
    let status: string | undefined;
    try { status = (await server.getTransaction(hash)).status; }
    catch (e) { throw new UnconfirmedTransferError(hash, `status lookup failed: ${(e as Error).message}`); }      // it WAS sent: never "failed"
    if (status === 'SUCCESS') return hash;
    if (status === 'FAILED') throw new Error(`soroban transfer failed on-chain (${hash})`);
    if (now() >= deadline) throw new UnconfirmedTransferError(hash, `not confirmed within ${CONFIRM_WAIT_MS / 1000}s; it may still land until its 30 s deadline passes (reconciliation checks the chain)`);
    await sleep(1500);
  }
}

/** Did the Soroban transfer with this exact hash land successfully, paying `amount` to `destination`? (null = not on chain) */
export async function findContractTransfer(hash: string, destination: string, amount: string, server: Pick<Horizon.Server, 'transactions'> = horizon): Promise<{ hash: string } | null> {
  let rec: any;
  try { rec = await server.transactions().transaction(hash).call(); }
  catch (e: any) { if (e?.response?.status === 404 || /not found/i.test(String(e?.message))) return null; throw e; }
  if (!rec?.successful) return null;
  const ops = await rec.operations();
  return ops.records.some((o: any) => opPaysDestination(o, destination, amount)) ? { hash } : null;
}

// Reconciliation lookup: has THIS deposit already been paid out on-chain?
// Answers "did the money leave?" without guessing — we scan the treasury's recent
// transactions for one whose text memo matches, then confirm it contains a payment
// of `amount` USDC to `destination`. Returns the settling tx hash, or null.
//
// Bounded to the most recent `SCAN_LIMIT` treasury transactions: reconciliation
// runs seconds-to-minutes after a submit (crash recovery), so the transaction is
// always in the recent window. A high-volume production treasury would page with a
// stored cursor instead — noted as a scaling follow-up.
/** Does this Horizon operation record show `amount` of OUR asset landing at `destination`? (classic payment OR Soroban SAC transfer) */
export function opPaysDestination(o: any, destination: string, amount: string): boolean {
  const ours = (r: any) => r.asset_code === ASSET_CODE && r.asset_issuer === ASSET_ISSUER_PUBLIC;
  const same = (x: unknown) => new BigNumber(String(x)).isEqualTo(amount);
  if (o?.type === 'payment') return o.to === destination && ours(o) && same(o.amount);
  // A SAC transfer to a contract account appears as asset_balance_changes on the invoke_host_function operation.
  if (o?.type === 'invoke_host_function' && Array.isArray(o.asset_balance_changes)) {
    return o.asset_balance_changes.some((c: any) => c?.type === 'transfer' && c.to === destination && ours(c) && same(c.amount));
  }
  return false;
}

const SCAN_LIMIT = 50;
export async function findTreasuryPayment(
  destination: string,
  amount: string,
  memo: string,
): Promise<{ hash: string } | null> {
  if (!TREASURY_PUBLIC) return null;
  const page = await horizon
    .transactions()
    .forAccount(TREASURY_PUBLIC)
    .order('desc')
    .limit(SCAN_LIMIT)
    .call();

  for (const rec of page.records) {
    if (!rec.successful || rec.memo_type !== 'text' || rec.memo !== memo) continue;
    // Memo matched — confirm the operation actually paid the expected amount/asset
    // to the expected destination (memo alone is not proof of the exact transfer).
    const ops = await rec.operations();
    const paid = ops.records.some((o: any) => opPaysDestination(o, destination, amount));
    if (paid) return { hash: rec.hash };
  }
  return null;
}

// OFF-ramp: every USDC payment that arrived AT the treasury carrying one of `memos` (text memo). Returns what is
// on chain, nothing more: amount (summed per Stellar transaction) and the ledger-close time of the transaction's
// INCLUSION, which is the authoritative moment of payment (not when we noticed it). Classification (exact / partial /
// over / late) is the caller's job — an exact-amount-only matcher silently ignored partial and over-payments.
//
// Bounded to the most recent WITHDRAWAL_SCAN_LIMIT treasury transactions (Horizon max 200). A very busy treasury
// would page with a stored cursor instead — noted as a scaling follow-up.
const WITHDRAWAL_SCAN_LIMIT = 200;
export interface TreasuryPayment { hash: string; memo: string; amount: string; paidAt: string }
export async function findTreasuryPaymentsByMemo(memos: string[]): Promise<TreasuryPayment[]> {
  if (!TREASURY_PUBLIC || memos.length === 0) return [];
  const wanted = new Set(memos);
  const page = await horizon.transactions().forAccount(TREASURY_PUBLIC).order('desc').limit(WITHDRAWAL_SCAN_LIMIT).call();
  const out: TreasuryPayment[] = [];
  for (const rec of page.records) {
    if (!rec.successful || rec.memo_type !== 'text' || !wanted.has(String(rec.memo))) continue;
    const ops = await rec.operations();
    let total = new BigNumber(0), any = false;
    for (const o of ops.records as any[]) {
      if (o.type === 'payment' && o.to === TREASURY_PUBLIC && o.asset_code === ASSET_CODE && o.asset_issuer === ASSET_ISSUER_PUBLIC) {
        total = total.plus(o.amount); any = true;
      }
    }
    if (any) out.push({ hash: rec.hash, memo: String(rec.memo), amount: total.toFixed(7), paidAt: new Date(rec.created_at).toISOString() });
  }
  return out;
}
