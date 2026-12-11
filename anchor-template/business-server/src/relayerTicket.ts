import crypto from 'node:crypto';

// Short-lived ticket for the relayer gateway (infrastructure/relayer/gateway.mjs): proves "this is an authenticated customer of
// this anchor" so sponsored transactions are never available to anonymous callers. Same format as the gateway verifies:
//   v1.<base64url JSON{sub,aud:"relayer",iat,exp}>.<base64url HMAC-SHA256(secret, payload)>
const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');
export function signRelayerTicket(secret: string, sub: string, ttlSec = 600, now = Date.now()): { ticket: string; expiresAt: Date } {
  if (!secret) throw new Error('relayer ticket secret not configured');
  const iat = Math.floor(now / 1000), exp = iat + Math.min(ttlSec, 900);
  const payload = b64u(JSON.stringify({ sub, aud: 'relayer', iat, exp }));
  return { ticket: `v1.${payload}.${b64u(crypto.createHmac('sha256', secret).update(payload).digest())}`, expiresAt: new Date(exp * 1000) };
}
