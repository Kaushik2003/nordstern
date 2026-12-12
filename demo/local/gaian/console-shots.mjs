// Screenshots of the OPERATOR console against the running Gaian demo stack (run `KEEP=1 ./run.sh` or `./run.sh --serve <G...>` first).
// usage: node console-shots.mjs [outDir]       The console shows the demo anchor's real data; no secrets are on these pages.
import puppeteer from 'puppeteer-core'; import fs from 'node:fs';
const out = process.argv[2] ?? new URL('../.demo/screenshots', import.meta.url).pathname; fs.mkdirSync(out, { recursive: true });
const EDGE = `http://localhost:${process.env.EDGE_PORT ?? 9100}`, CONSOLE = process.env.CONSOLE_URL ?? 'http://localhost:3102';
const b = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 1360, height: 860, deviceScaleFactor: 1.5 });
const r = await fetch(`${EDGE}/__operator`, { redirect: 'manual' }); const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0].split('=');
await page.setCookie({ name: cookie[0], value: cookie.slice(1).join('='), url: CONSOLE });
for (const [name, path, wait] of [['console-qr-payments', '/qr-payments', 'QR'], ['console-pricing-price-oracle', '/pricing', 'Price'], ['console-overview', '/overview', ''], ['console-transactions', '/transactions', '']]) {
  await page.goto(`${CONSOLE}${path}`, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {}); await new Promise((r) => setTimeout(r, 2500));
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: true }); console.log('wrote', `${out}/${name}.png`, '|', (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 110));
}
await b.close();
