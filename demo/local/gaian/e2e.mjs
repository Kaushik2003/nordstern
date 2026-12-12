// BROWSER -> business-server -> REAL Gaian sandbox -> REAL Stellar testnet, for "Pay abroad" in the customer app. TESTNET ONLY.
// Needs: the stack from README.md, a throwaway payer from prepare-wallet.mjs. The payer key stays in THIS process: the page only sees window.__NS_E2E_WALLET__.
import puppeteer from 'puppeteer-core'; import crypto from 'node:crypto'; import fs from 'node:fs'; import * as sdk from '@stellar/stellar-sdk';
const st = JSON.parse(fs.readFileSync(process.env.E2E_STATE ?? new URL('../.demo/qrpay-e2e-state.json', import.meta.url), 'utf8')); const kp = sdk.Keypair.fromSecret(st.secret); const PASS = 'Test SDF Network ; September 2015';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'); const h = b64({ alg: 'HS256', typ: 'JWT' }); const pl = b64({ sub: 'cust-e2e', typ: 'customer', exp: Math.floor(Date.now() / 1000) + 3600 });
const jwt = `${h}.${pl}.` + crypto.createHmac('sha256', process.env.PLATFORM_JWT_ACCESS_SECRET ?? 'e2e-platform-jwt-secret-0123456789abcdef0123456789').update(`${h}.${pl}`).digest('base64url');
const ORIGIN = `http://localhost:${process.env.EDGE_PORT ?? 9100}`;
const QR = '00020101021238600010A00000072701300006970407011697040000000000180208QRIBFTTA53037045802VN63047A5B';
const horizon = new sdk.Horizon.Server('https://horizon-testnet.stellar.org');
const usdc = async () => Number((await horizon.loadAccount(kp.publicKey())).balances.find((x) => x.asset_code === 'USDC')?.balance ?? 0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(ok ? '  PASS' : '  FAIL', n, x); };
let signed = 0;
const SHOTS = process.env.SCREENSHOT_DIR; if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let shotVp = false; const shot = async (name) => { if (!SHOTS) return; if (!shotVp) { await page.setViewport({ width: 1280, height: 1000 }); shotVp = true; } await sleep(2000); await page.screenshot({ path: `${SHOTS}/${name}.png` }).catch(() => {}); };   // optional: README/evidence screenshots (no secrets are on these pages)
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage(); await page.setCookie({ name: 'ns_customer', value: jwt, url: ORIGIN });
page.on('pageerror', (e) => console.log('  pageerror', String(e).slice(0, 200)));
// the harness-side signer: validates what it is asked to sign (testnet, USDC issuer, one payment) so even the test can't be tricked into signing anything else
await page.exposeFunction('__nsSign', async (xdr) => {
  const tx = sdk.TransactionBuilder.fromXDR(xdr, PASS); const op = tx.operations[0];
  if (tx.operations.length !== 1 || op.type !== 'payment' || op.asset.getIssuer() !== 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5' || Number(op.amount) > 5) throw new Error('harness refuses to sign');
  console.log(`   SIGN  NETWORK=testnet ISSUER=GBBD47IF… DEST=${op.destination.slice(0, 8)}… AMOUNT=${op.amount} USDC MEMO=${tx.memo.value}`); signed++; tx.sign(kp); return tx.toXDR();
});
await page.evaluateOnNewDocument((addr) => { window.__NS_E2E_WALLET__ = { address: addr, sign: (x) => window.__nsSign(x) }; }, st.wallet);
const text = () => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const click = async (sel, t, timeout = 30000) => { await page.waitForFunction((s, x) => [...document.querySelectorAll(s)].some((e) => e.textContent.includes(x) && !e.disabled), { timeout }, sel, t); await page.evaluate((s, x) => [...document.querySelectorAll(s)].find((e) => e.textContent.includes(x) && !e.disabled).click(), sel, t); };
const b0 = await usdc();

console.log('\n[1] setup: wallet + sandbox identity');
await page.goto(`${ORIGIN}/pay`); await page.waitForFunction(() => document.body.innerText.includes('Pay abroad'), { timeout: 30000 });
check('Pay abroad is available and labelled testnet', /testnet/i.test(await text()));
await click('button', 'Connect wallet'); await page.waitForSelector('[data-testid=payer]', { timeout: 20000 });
check('wallet connected (classic, linked)', (await page.$eval('[data-testid=payer]', (e) => e.textContent)).startsWith(st.wallet.slice(0, 6)));
await page.type('input[name=email]', `e2e+${Date.now()}@example.com`); await page.type('input[name=nationalId]', 'SBX' + Date.now().toString().slice(-8));
await click('button', 'Verify and continue'); await page.waitForFunction(() => document.body.innerText.includes('Scan the QR code'), { timeout: 40000 }); check('identity verified (sandbox direct KYC)', true);

console.log('\n[2] scan + amount');
await page.type('textarea[aria-label="QR text"]', QR); await click('button', 'Read QR code'); await page.waitForSelector('[data-testid=beneficiary]', { timeout: 30000 });
check('QR parsed: recipient shown', /TRAN MINH QUANG/.test(await page.$eval('[data-testid=beneficiary]', (e) => e.textContent)));
await shot('1-pay-abroad-qr-parsed');
await page.type('[data-testid=amount]', '50000');

console.log('\n[3] quote (retrying while the sandbox propagates the identity check)');
let reviewed = false;
for (let i = 0; i < 8 && !reviewed; i++) {
  await click('button', 'Get quote'); await Promise.race([page.waitForSelector('[data-testid=countdown]', { timeout: 40000 }).then(() => { reviewed = true; }), page.waitForSelector('[role=alert]', { timeout: 40000 }).then(async () => { console.log('   notice:', (await page.$eval('[role=alert]', (e) => e.textContent)).slice(0, 110)); await sleep(6000); })]);
}
check('review screen shown with a payment window', reviewed);
const rv = await text(); const usdcShown = (await page.$eval('[data-testid=usdc]', (e) => e.textContent)).trim();
check('exact USDC amount shown (7dp)', /^\d+\.\d{7} USDC$/.test(usdcShown), usdcShown); check('recipient, bank, fees, network and "may not be recoverable" warning shown', /TRAN MINH QUANG/.test(rv) && /Fees/.test(rv) && /Stellar testnet/.test(rv) && /may not be recoverable/.test(rv));
const cd = await page.$eval('[data-testid=countdown]', (e) => e.textContent); check('countdown running from the provider expiry', /^\d:\d\d$/.test(cd) && cd !== '0:00', cd);
await shot('2-review-exact-usdc-and-window');

console.log('\n[4] approve in wallet -> settlement');
await click('[data-testid=approve]', 'Approve in wallet'); await page.waitForSelector('[data-testid=status]', { timeout: 30000 }); check('wallet asked to sign exactly once', signed === 1);
await page.waitForFunction(() => document.querySelector('[data-testid=status]')?.getAttribute('data-state') === 'completed' || document.querySelector('[data-testid=status]')?.getAttribute('data-state') === 'needs_review', { timeout: 120000 });
const fin = await page.$eval('[data-testid=status]', (e) => e.getAttribute('data-state')); check('payment settled (completed) via polling, no webhooks', fin === 'completed', fin);
const b1 = await usdc(); check('testnet USDC left the payer wallet by exactly the quoted amount', Math.abs((b0 - b1) - Number(usdcShown.split(' ')[0])) < 1e-6, `${b0} -> ${b1}`);
const tx = (await text()).match(/Transaction ([0-9a-f]{64})/)?.[1]; check('transaction hash shown', !!tx, tx?.slice(0, 12)); if (tx) { const t = await horizon.transactions().transaction(tx).call(); check('transaction is on the TESTNET ledger and successful', t.successful); }
await shot('3-payment-completed');

console.log('\n[5] an expired quote can never be approved');
await click('button', 'Make another payment'); await page.waitForSelector('textarea[aria-label="QR text"]'); await page.type('textarea[aria-label="QR text"]', QR); await click('button', 'Read QR code'); await page.waitForSelector('[data-testid=amount]');
await page.type('[data-testid=amount]', '50001'); await sleep(62000);                      // stay under the provider's per-minute order limit
await click('button', 'Get quote'); await page.waitForSelector('[data-testid=countdown]', { timeout: 40000 });
console.log('   waiting for the window to run down below the signing threshold…');
await page.waitForFunction(() => { const a = document.querySelector('[data-testid=approve]'); return a && a.disabled; }, { timeout: 180000 });
const exp = await text(); check('approve is disabled and the screen says not to pay', /Do not pay|Quote expired/.test(exp) && (await page.$eval('[data-testid=approve]', (e) => e.disabled)), (exp.match(/Do not pay[^.]*\./) ?? [''])[0]);
await shot('4-expired-quote-cannot-be-approved');
check('no further signature was requested', signed === 1);
await browser.close(); console.log('SUMMARY', results.filter(Boolean).length + '/' + results.length); process.exit(results.every(Boolean) ? 0 : 1);
