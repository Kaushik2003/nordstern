// ─── Who serves which /sep24 path (one source of truth) ────────────────────────
// On a provisioned anchor the AP and the business-server share ONE host, so Traefik splits /sep24
// between them. The split must never take a path the SEP-24 protocol gives to the AP: wallets and
// @nordstern/sdk poll `GET /sep24/transaction?id=…` (JSON status) and `/sep24/transactions/...`.
// The human "more info" page therefore lives on its OWN path, which the AP's more_info_url points at.
//
// Used by config-gen.ts (the AP's more_info_url) and orchestrator.ts (the Traefik rule), and checked by
// sep24Routes.test.ts so the two can never drift or shadow a protocol endpoint again.

/** Where the AP's `more_info_url` points; served by the business-server. NOT `/sep24/transaction` (the SEP-24 status API). */
export const MORE_INFO_PATH = '/sep24/more-info';

export type BizRoute = { kind: 'prefix' | 'exact'; path: string };

/** The /sep24 surfaces that belong to the business-server (webview, KYC and PSP callbacks, the more-info page). */
export const BIZ_ROUTES: readonly BizRoute[] = [
  { kind: 'prefix', path: '/sep24/interactive' },
  { kind: 'prefix', path: '/sep24/kyc' },
  { kind: 'prefix', path: '/sep24/razorpay' },
  { kind: 'exact', path: MORE_INFO_PATH },
];

/** The Traefik rule fragment for BIZ_ROUTES. */
export const bizPathRule = (): string =>
  BIZ_ROUTES.map((r) => (r.kind === 'exact' ? `Path(\`${r.path}\`)` : `PathPrefix(\`${r.path}\`)`)).join(' || ');

/** Would Traefik send this path to the business-server (higher priority) instead of the AP? Mirrors bizPathRule(). */
export const routedToBusinessServer = (p: string): boolean =>
  BIZ_ROUTES.some((r) => (r.kind === 'exact' ? p === r.path : p === r.path || p.startsWith(r.path)));
