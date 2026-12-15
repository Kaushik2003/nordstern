import { PayoutNotSentError, PayoutOutcomeUnknownError, PayoutProvider, PayoutResult } from './PayoutProvider.js';

// ─── Cashfree Payouts (V2, sandbox) ────────────────────────────────────────────
// Real INR disbursal behind the PayoutProvider seam. Selected via
// PAYOUT_PROVIDER=cashfree; gated on CASHFREE_APP_ID + CASHFREE_SECRET (without
// them this throws and the operator stays on mock). Follows the repo's Cashfree
// skills (frontend/.claude/skills/cashfree-skills/payouts).
//
// Payouts are ASYNC: POST /transfers returns RECEIVED, final status arrives on the
// TRANSFER_SUCCESS/FAILED webhook (see webhooks.ts, HMAC-SHA256 verified). So
// disburse() returns 'pending' on success; the withdrawal is completed by the
// webhook after backend re-verification. transfer_id = our tx id makes retries
// idempotent (Cashfree dedups by transfer_id — never blind-retry on 5xx).
//
// Go-live (do NOT call production-ready until done): swap CASHFREE_BASE_URL to
// https://api.cashfree.com/payout + PROD_ keys, complete KYC, whitelist prod
// webhook IPs, enable IP-whitelist/RSA 2FA, backend re-verify status, remove test
// VPAs. See frontend/.claude/skills/cashfree-skills/pg/go-live.

const BASE   = process.env.CASHFREE_BASE_URL ?? 'https://sandbox.cashfree.com/payout';
const APP_ID = process.env.CASHFREE_APP_ID ?? '';
const SECRET = process.env.CASHFREE_SECRET ?? '';
const API_VERSION = process.env.CASHFREE_API_VERSION ?? '2024-01-01';
const TEST_VPA = process.env.CASHFREE_TEST_VPA ?? 'success@upi'; // sandbox

function headers() {
  return {
    'x-client-id': APP_ID,
    'x-client-secret': SECRET,
    'x-api-version': API_VERSION,
    'Content-Type': 'application/json',
  };
}

const TIMEOUT_MS = Number(process.env.CASHFREE_TIMEOUT_MS ?? 15_000);

// Map a Cashfree transfer body to our result. SUCCESS is final; FAILED/REJECTED/REVERSED are definitive; every other
// status (RECEIVED/PENDING/QUEUED/APPROVAL_PENDING…) is still in flight.
function mapTransfer(body: any, key: string): PayoutResult {
  const status = body?.data?.status ?? body?.status ?? 'RECEIVED';
  const reference = body?.data?.cf_transfer_id ?? key;
  if (status === 'SUCCESS') return { status: 'completed', reference };
  if (['FAILED', 'REJECTED', 'REVERSED'].includes(status)) return { status: 'failed', message: status };
  return { status: 'pending', reference };
}

export class CashfreePayoutProvider implements PayoutProvider {
  private creds() {
    if (!APP_ID || !SECRET) throw new PayoutNotSentError('CASHFREE_APP_ID / CASHFREE_SECRET not configured — cannot use PAYOUT_PROVIDER=cashfree');
  }

  /** What Cashfree holds for this transfer_id. 'not_found' means it never saw the request. */
  async status(key: string): Promise<PayoutResult | { status: 'not_found' }> {
    this.creds();
    const res = await fetch(`${BASE}/transfers?transfer_id=${encodeURIComponent(key)}`, { headers: headers(), signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body: any = await res.json().catch(() => ({}));
    if (res.status === 404 || /not.?found/i.test(String(body?.code ?? body?.type ?? ''))) return { status: 'not_found' };
    if (!res.ok) throw new Error(`cashfree status ${res.status}`);   // can't tell: caller leaves the payout unresolved
    return mapTransfer(body, key);
  }

  async disburse({ transactionId, idempotencyKey, inrAmount, destination }: {
    transactionId: string; idempotencyKey: string; inrAmount: string; usdcAmount: string; destination?: string;
  }): Promise<PayoutResult> {
    this.creds();

    const beneficiaryId = `bene_${transactionId.slice(0, 12)}`;
    const vpa = destination && destination.includes('@') ? destination : TEST_VPA;

    // 1. Upsert beneficiary (idempotent by beneficiary_id). Failure here is harmless: the transfer surfaces real errors.
    await fetch(`${BASE}/beneficiary`, {
      method: 'POST',
      headers: headers(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({
        beneficiary_id: beneficiaryId,
        beneficiary_name: 'NordStern Withdrawal',
        beneficiary_instrument_details: { vpa },
        beneficiary_contact_details: { beneficiary_email: 'ops@nordstern.example', beneficiary_phone: '9999999999' },
      }),
    }).catch(() => { /* likely already exists */ });

    // 2. Initiate the transfer. transfer_id = idempotency key: Cashfree refuses a second transfer with the same id.
    let res: Response;
    try {
      res = await fetch(`${BASE}/transfers`, {
        method: 'POST',
        headers: headers(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        body: JSON.stringify({
          transfer_id: idempotencyKey,
          transfer_amount: Number(inrAmount),
          transfer_currency: 'INR',
          transfer_mode: 'upi',
          beneficiary_details: { beneficiary_id: beneficiaryId },
          transfer_remarks: 'NordStern USDC off-ramp',
        }),
      });
    } catch (e) {
      // Timeout / reset / DNS: the request may well have been executed. NEVER report this as a failure.
      throw new PayoutOutcomeUnknownError(`cashfree transfer request did not complete: ${(e as Error).message}`);
    }
    const body: any = await res.json().catch(() => ({}));

    // 409 / "already exists": the first attempt DID reach Cashfree. Report what it actually holds.
    if (res.status === 409 || /already.?exist/i.test(String(body?.code ?? body?.message ?? ''))) {
      const existing = await this.status(idempotencyKey).catch((e) => { throw new PayoutOutcomeUnknownError(`transfer exists but status lookup failed: ${(e as Error).message}`); });
      if (existing.status === 'not_found') throw new PayoutOutcomeUnknownError('cashfree reported a duplicate transfer_id but has no record of it');
      return existing;
    }
    // 5xx (or an unreadable response): outcome unknown, resolve via status().
    if (res.status >= 500) throw new PayoutOutcomeUnknownError(`cashfree ${res.status}`);
    // Other 4xx: Cashfree refused the request outright (validation/auth/limits): nothing was sent.
    if (!res.ok) return { status: 'failed', message: body?.message ?? `cashfree ${res.status}` };
    return mapTransfer(body, idempotencyKey);
  }
}
