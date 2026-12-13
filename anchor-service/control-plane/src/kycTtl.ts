// How long an approved KYC stays valid on a provisioned anchor before the customer is asked to verify again.
// The business-server's own default is 300 s (a TESTING value). The provisioner used not to set it, so every
// provisioned anchor re-verified customers every 5 minutes. The control-plane now forwards an operator-chosen
// value; unset or invalid keeps the business-server's default (never a broken anchor).
export const MIN_KYC_TTL_SECONDS = 60;
export const MAX_KYC_TTL_SECONDS = 366 * 24 * 3600;

/** Env line(s) to inject into a business-server for KYC_REVERIFY_TTL_SECONDS, or [] to keep its default. */
export function kycReverifyEnv(raw: string | undefined): string[] {
  const v = (raw ?? '').trim();
  if (!/^\d+$/.test(v)) return [];
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < MIN_KYC_TTL_SECONDS || n > MAX_KYC_TTL_SECONDS) return [];
  return [`KYC_REVERIFY_TTL_SECONDS=${n}`];
}
