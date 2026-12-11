import http from 'node:http'; import fs from 'node:fs'; import { createRequire } from 'node:module';
const req = createRequire('/tmp/sdk13/package.json'); const sdk = req('@stellar/stellar-sdk');
const AP = 'http://localhost:8080';
function split(b64) { const buf = Buffer.from(b64, 'base64'); const n = buf.readUInt32BE(0); const out = []; let off = 4;
  while (out.length < n) { let found = null; for (let L = off + 60; L <= buf.length; L += 4) { try { const e = sdk.xdr.SorobanAuthorizationEntry.fromXDR(buf.subarray(off, L)); if (Buffer.compare(Buffer.from(e.toXDR()), buf.subarray(off, L)) === 0) { found = [e, L]; break; } } catch {} } if (!found) throw new Error('split failed'); out.push({ e: found[0], raw: buf.subarray(off, found[1]) }); off = found[1]; }
  return out; }
http.createServer(async (rq, rs) => {
  const u = new URL(rq.url, 'http://x'); const send = (c, b, t = 'application/json') => { rs.writeHead(c, { 'content-type': t }); rs.end(typeof b === 'string' || Buffer.isBuffer(b) ? b : JSON.stringify(b)); };
  try {
    if (u.pathname === '/') return send(200, '<!doctype html><title>spike</title><script type="module" src="/bundle.js"></script>', 'text/html');
    if (u.pathname === '/recovery.html') return send(200, '<!doctype html><title>recovery</title><script type="module" src="/recovery.js"></script>', 'text/html');
    if (u.pathname === '/recovery.js') return send(200, fs.readFileSync('/tmp/p0/pk/web/recovery.bundle.js'), 'text/javascript');
    if (u.pathname === '/bundle.js') return send(200, fs.readFileSync('/tmp/p0/pk/web/bundle.js'), 'text/javascript');
    if (u.pathname === '/p/challenge') {
      const r = await fetch(`${AP}/sep45/auth?account=${u.searchParams.get('account')}&home_domain=localhost:8080`); const j = await r.json();
      if (!j.authorization_entries) return send(502, j);
      const parts = split(j.authorization_entries);
      const idx = parts.findIndex((p) => sdk.Address.fromScAddress(p.e.credentials().address().address()).toString() === u.searchParams.get('account'));
      return send(200, { entries: parts.map((p) => p.raw.toString('base64')), clientIndex: idx, raw: j });
    }
    if (u.pathname === '/p/token') {
      let body = ''; for await (const c of rq) body += c; const { entries } = JSON.parse(body);
      const raws = entries.map((b) => Buffer.from(b, 'base64')); const head = Buffer.alloc(4); head.writeUInt32BE(raws.length);
      const joined = Buffer.concat([head, ...raws]).toString('base64'); fs.writeFileSync('/tmp/p0/pk/signed.json', JSON.stringify({ joined }));
      const r = await fetch(`${AP}/sep45/auth`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ authorization_entries: joined }) });
      return send(200, { status: r.status, body: await r.json().catch(async () => ({ text: 'unparseable' })) });
    }
    send(404, { error: 'nf' });
  } catch (e) { send(500, { error: String(e.message || e) }); }
}).listen(5173, () => console.log('listening 5173'));
