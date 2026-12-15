import { Nordstern, fiatAsset, money, stellarAsset } from '../src/index.js';

export const ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
export const OTHER_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
export const USDC = stellarAsset('USDC', ISSUER);
export const INR = fiatAsset('INR');
export const NOW = Date.parse('2026-12-12T10:00:00Z');
export const AGG = 'https://agg.example.com';

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

export const wireAnchor = (o: Record<string, unknown> = {}) => ({
  id: 'acme', name: 'Acme Pay', homeDomain: 'acme.anchors.example.com', network: 'testnet', status: 'active', available: true,
  regions: ['India'], assets: [{ code: 'USDC', issuer: ISSUER }], rails: ['UPI'], settlementModel: 'instant',
  limits: { min: '1', max: '100000', source: 'registry' }, stellarTomlUrl: 'https://acme.anchors.example.com/.well-known/stellar.toml', ...o,
});

export const leg = (asset: Record<string, unknown>, amount: string) => ({ asset, amount });
export const fiatLeg = (amount: string) => leg({ kind: 'fiat', code: 'INR' }, amount);
export const usdcLeg = (amount: string, issuer: string | undefined = ISSUER) => leg({ kind: 'stellar', code: 'USDC', ...(issuer ? { issuer } : {}) }, amount);

/** A self-consistent BUY quote: pay 1000.00 INR @ rate with zero fee → receive floor(1000/rate, 7dp). */
export const buyQuote = (o: Record<string, unknown> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111', side: 'buy', anchorId: 'acme', anchorName: 'Acme Pay', binding: false,
  pay: fiatLeg('1000.00'), receive: usdcLeg('11.1111111'), fee: usdcLeg('0.0000000'),
  rate: { inrPerUnit: '90', source: 'anchor:test' }, limits: { min: '1', max: '100000', source: 'registry' },
  settlementEstimateMinutes: 5, expiresAt: new Date(NOW + 300_000).toISOString(), rank: 1, ...o,
});
/** A self-consistent SELL quote: send 10 USDC @ 90, zero fee → receive 900.00 INR. */
export const sellQuote = (o: Record<string, unknown> = {}) => ({
  id: '22222222-2222-4222-8222-222222222222', side: 'sell', anchorId: 'acme', anchorName: 'Acme Pay', binding: false,
  pay: usdcLeg('10.0000000'), receive: fiatLeg('900.00'), fee: usdcLeg('0.0000000'),
  rate: { inrPerUnit: '90', source: 'anchor:test' }, limits: { min: '1', max: '100000', source: 'registry' },
  settlementEstimateMinutes: 5, expiresAt: new Date(NOW + 300_000).toISOString(), rank: 1, ...o,
});

export type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;
export function mockClient(handler: Handler, opts: Record<string, unknown> = {}) {
  const calls: Array<{ url: URL; init: RequestInit }> = [];
  const fetchImpl = (async (u: string, init: RequestInit) => { const url = new URL(u); calls.push({ url, init }); return handler(url, init); }) as unknown as typeof fetch;
  const ns = new Nordstern({ aggregatorUrl: AGG, fetch: fetchImpl, now: () => NOW, maxRetries: 0, ...opts });
  return { ns, calls };
}

export const buyRequest = () => ({ side: 'buy' as const, pay: money(INR, '1000'), asset: USDC, rail: 'UPI' });
export const sellRequest = () => ({ side: 'sell' as const, send: money(USDC, '10'), fiat: INR, rail: 'UPI' });
