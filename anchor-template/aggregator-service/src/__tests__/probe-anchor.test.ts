import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Keypair, Networks, TransactionBuilder, WebAuth } from '@stellar/stellar-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { probeAnchor } from '../../scripts/probe-anchor.js';

// A minimal SEP-1/10/24 server built with stellar-sdk's own WebAuth server primitives, used to
// prove the probe passes a correct anchor and catches the browser-breaking misconfigurations.
async function sepServer(o: { dupCors?: boolean; noCors?: boolean; passphrase?: string } = {}) {
  const signer = Keypair.random();
  const pass = o.passphrase ?? Networks.TESTNET;
  let host = '';
  const server = http.createServer((req, res) => {
    const cors = () => {
      if (o.noCors) return;
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (o.dupCors) res.appendHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
    };
    cors();
    const url = new URL(req.url!, 'http://x');
    if (req.method === 'OPTIONS') { res.statusCode = 204; return void res.end(); }
    if (url.pathname === '/.well-known/stellar.toml') {
      return void res.end(`NETWORK_PASSPHRASE="${pass}"\nWEB_AUTH_ENDPOINT="http://${host}/auth"\nTRANSFER_SERVER_SEP0024="http://${host}/sep24"\nSIGNING_KEY="${signer.publicKey()}"\n`);
    }
    if (url.pathname === '/auth' && req.method === 'GET') {
      const xdr = WebAuth.buildChallengeTx(signer, url.searchParams.get('account')!, host, 300, pass, host);
      return void res.end(JSON.stringify({ transaction: xdr }));
    }
    if (url.pathname === '/auth' && req.method === 'POST') {
      let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
        try {
          const { transaction } = JSON.parse(b);
          const { clientAccountID } = WebAuth.readChallengeTx(transaction, signer.publicKey(), pass, host, host);
          WebAuth.verifyChallengeTxSigners(transaction, signer.publicKey(), pass, [clientAccountID], host, host);
          res.end(JSON.stringify({ token: 'jwt' }));
        } catch { res.statusCode = 400; res.end('{}'); }
      });
      return;
    }
    if (url.pathname === '/sep24/info') return void res.end(JSON.stringify({ deposit: { USDC: { enabled: true } }, withdraw: {} }));
    res.statusCode = 404; res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url: `http://${host}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

let open: Array<() => Promise<void>> = [];
afterEach(async () => { await Promise.all(open.map((c) => c())); open = []; });
const start = async (o?: Parameters<typeof sepServer>[0]) => { const s = await sepServer(o); open.push(s.close); return s; };
const failed = (cs: Awaited<ReturnType<typeof probeAnchor>>) => cs.filter((c) => !c.ok).map((c) => c.name);

describe('probe-anchor (B6 tool)', () => {
  it('passes a correct anchor, including a full SEP-10 round trip', async () => {
    const s = await start();
    const checks = await probeAnchor(s.url);
    expect(failed(checks)).toEqual([]);
    expect(checks.map((c) => c.name)).toContain('SEP-10 token issued for signed challenge');
  });
  it('catches the duplicate-ACAO header that browsers reject', async () => {
    const s = await start({ dupCors: true });
    expect(failed(await probeAnchor(s.url)).some((n) => /CORS/.test(n))).toBe(true);
  });
  it('catches missing CORS on stellar.toml', async () => {
    const s = await start({ noCors: true });
    expect(failed(await probeAnchor(s.url))).toContain('stellar.toml CORS (SEP-1 requires it)');
  });
  it('catches a cross-network anchor', async () => {
    const s = await start({ passphrase: Networks.PUBLIC });
    expect(failed(await probeAnchor(s.url, { network: 'testnet' }))).toContain('NETWORK_PASSPHRASE matches expected network');
  });
});
