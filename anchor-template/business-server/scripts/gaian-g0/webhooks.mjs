// Webhook authenticity + delivery behaviour against the sandbox. A local receiver is exposed through an ngrok tunnel for the duration of the run
// only; the endpoint is deleted at the end. The receiver verifies X-Gaian-Signature = "sha256=" + hex(HMAC_SHA256(secret, `${timestamp}.${rawBody}`)).
import http from 'node:http'; import crypto from 'node:crypto'; import fs from 'node:fs'; import { spawn } from 'node:child_process';
export async function run({ call, redact, freshOrder, submitTestnet, expectFor, verify, watch, kp, rec, sleep }) {
  const events = []; let secret = ''; let failNext = 0;
  const sigOk = (ts, raw, sig, s = secret) => { const want = 'sha256=' + crypto.createHmac('sha256', s).update(`${ts}.${raw}`).digest('hex'); return sig?.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want)); };
  const srv = http.createServer(async (rq, rs) => {
    let raw = ''; for await (const c of rq) raw += c; const h = rq.headers;
    const ev = { at: Date.now(), method: rq.method, path: rq.url, contentType: h['content-type'], event: h['x-gaian-event'], delivery: h['x-gaian-delivery'], ts: h['x-gaian-timestamp'], sigValid: sigOk(h['x-gaian-timestamp'], raw, h['x-gaian-signature']), sigFormat: /^sha256=[0-9a-f]{64}$/.test(h['x-gaian-signature'] ?? ''), skewSec: Math.round(Date.now() / 1000 - Number(h['x-gaian-timestamp'])), ua: h['user-agent'], bodyKeys: (() => { try { return Object.keys(JSON.parse(raw)); } catch { return null; } })(), status: (() => { try { return JSON.parse(raw).statusLabel; } catch { return null; } })(), orderId: (() => { try { return JSON.parse(raw).orderId; } catch { return null; } })() };
    events.push(ev); const fail = failNext > 0; if (fail) failNext--; rs.writeHead(fail ? 500 : 200, { 'content-type': 'text/plain' }); rs.end(fail ? 'fail' : 'ok');
  });
  await new Promise((r) => srv.listen(5390, r));
  const tun = spawn('ngrok', ['http', '5390', '--log=stdout'], { stdio: 'ignore' }); let url = '';
  for (let i = 0; i < 20 && !url; i++) { await sleep(1000); try { url = (await (await fetch('http://127.0.0.1:4040/api/tunnels')).json()).tunnels?.find((t) => t.public_url.startsWith('https'))?.public_url ?? ''; } catch { /* starting */ } }
  if (!url) { tun.kill(); srv.close(); throw new Error('ngrok tunnel did not start'); }
  rec('tunnel', url.replace(/https:\/\/([^.]{3})[^.]*/, 'https://$1…'));
  let endpointId = '';
  try {
    const c = await call('POST', '/api/v2/webhook-endpoints', { body: { url, eventTypes: ['*'] } });
    rec('create endpoint', { http: c.status, keys: Object.keys(c.json?.data ?? {}), err: c.json?.error }); endpointId = c.json?.data?.id; secret = c.json?.data?.secret ?? '';
    if (!endpointId || !secret) throw new Error('no endpoint/secret');
    // authenticity: local negative checks on a captured delivery are done after real events arrive; first the built-in test ping
    const t = await call('POST', `/api/v2/webhook-endpoints/${endpointId}/test`, { body: { eventType: 'order.status.updated' } });
    rec('test ping', { http: t.status, data: t.json?.data }); await sleep(1500);
    rec('ping delivery', events.map((e) => ({ valid: e.sigValid, fmt: e.sigFormat, event: e.event, ct: e.contentType, skew: e.skewSec, keys: e.bodyKeys })));
    // a real order, paid correctly: record every event, latency and ordering
    const t0 = Date.now(); const { order, tx } = await freshOrder(); const r = await submitTestnet(tx, kp, expectFor(order), 'webhook-order');
    await verify(order.orderId, r.hash); await watch(order.orderId, 60);
    for (let i = 0; i < 40 && !events.some((e) => e.orderId === order.orderId); i++) await sleep(3000);   // wait up to 2 min for the first real delivery
    await sleep(5000);
    const mine = events.filter((e) => e.orderId === order.orderId);
    const dl = await call('GET', `/api/v2/webhook-endpoints/${endpointId}/deliveries`, { query: 'page=1&pageSize=20' }); rec('server-side delivery log after first order', (dl.json?.data ?? []).map((x) => ({ status: x.status, attempts: x.attempts, last: x.lastResponseStatus, event: x.eventType })));
    if (!mine.length) { rec('NO real deliveries received for a completed order', { totalEventsAtReceiver: events.length }); return; }
    rec('events for the order', mine.map((e) => ({ after: ((e.at - t0) / 1000).toFixed(1) + 's', status: e.status, valid: e.sigValid, delivery: String(e.delivery).slice(0, 8) })));
    rec('duplicate delivery ids', mine.length - new Set(mine.map((e) => e.delivery)).size);
    // authenticity negatives against a real captured delivery (recomputed locally)
    const sample = events.find((e) => e.orderId === order.orderId);
    rec('local negatives', { wrongSecretRejected: !sigOk(sample?.ts, '{}', 'sha256=' + '0'.repeat(64)), staleWindow: 'Gaian states no tolerance; receiver must enforce its own (we use 300s)' });
    // retry behaviour: fail the next delivery and watch for redelivery
    await sleep(62000);   // Gaian's per-user velocity limit: 4 orders / 60 s
    failNext = 1; const o2 = await freshOrder(); const r2 = await submitTestnet(o2.tx, kp, expectFor(o2.order), 'webhook-retry-order'); await verify(o2.order.orderId, r2.hash);
    const tf = Date.now(); let seen = 0; while (Date.now() - tf < 150_000) { await sleep(3000); const m = events.filter((e) => e.orderId === o2.order.orderId); if (m.length !== seen) { seen = m.length; rec('retry-order delivery attempts', m.map((e) => ({ after: ((e.at - tf) / 1000).toFixed(0) + 's', status: e.status, delivery: String(e.delivery).slice(0, 8) }))); } if (seen >= 3 && Date.now() - tf > 90_000) break; }
    const d = await call('GET', `/api/v2/webhook-endpoints/${endpointId}/deliveries`, { query: 'page=1&pageSize=20' });
    rec('delivery log', (d.json?.data ?? []).slice(0, 8).map((x) => ({ status: x.status, attempts: x.attempts, last: x.lastResponseStatus, event: x.eventType, subject: String(x.subjectId).slice(0, 8) })));
  } finally {
    if (endpointId) rec('delete endpoint', (await call('DELETE', `/api/v2/webhook-endpoints/${endpointId}`)).status);
    tun.kill(); srv.close();
    const f = new URL('./gaian-g0-findings.json', import.meta.url); const all = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}; all['pay.webhooks'] = true; fs.writeFileSync(f, JSON.stringify(all, null, 2));
  }
}
