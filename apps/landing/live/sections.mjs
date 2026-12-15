// The recorded-evidence sections of the landing page. Every value comes from the run of 12 December 2026:
// docs/submission/EVIDENCE.md, its screenshots, and the same transactions read back from Horizon.
const tx = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`
const contract = (id) => `https://stellar.expert/explorer/testnet/contract/${id}`
const source = (path) => `https://github.com/manovHacksaw/nordstern/blob/main/${path}`
const QR = 'e76cf0cc35720c24e2d0d2ec7b54a97f17a4960483bbb8ad4569f7d086012083'
const code = (s) => `<code>${s}</code>`

// One payment, three records. `null` means that record does not carry the field.
const fields = [
  ['Amount sent', '2.1313699 USDC', '2.1313699 USDC', '2.1313699 USDC'],
  ['Recipient gets', '50,000 VND', null, '50,000 VND'],
  ['Reference', code('B07EA896'), null, code('B07EA896')],
  ['Memo', code('014ce386af79'), code('014ce386af79'), null],
  ['Transaction', code('e76cf0cc…012083'), `<a href="${tx(QR)}">${code('e76cf0cc…012083')} ↗</a>`, code('e76cf0cc…012083')],
  ['Time, IST', null, '15:04:41, ledger 6,208,886', '15:04'],
  ['Status', 'Delivered', 'Successful', 'Completed'],
]
const holders = ['Customer app', 'Stellar ledger', 'Operator console']

export const payment = `<div class="match">
<div class="chapterHead"><h2>A QR payment, matched in three places</h2><p>A test customer paid a Vietnamese QR code with USDC. The app, the ledger and the operator console each kept a record, and they agree.</p></div>
<table class="records"><thead><tr><td></td>${holders.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>
${fields.map(([name, ...v]) => `<tr><th scope="row">${name}</th>${v.map((x, i) => `<td data-in="${holders[i]}"${x ? '' : ' class="none"'}>${x ? `<span>${x}</span>` : '<span class="sr">Not recorded here</span>'}</td>`).join('')}</tr>`).join('\n')}
</tbody></table>
<div class="aside"><p>A second order, for 50,001 VND, was left until its quote expired. Approval switched off and the wallet was never asked to sign again.</p>
<p class="screens"><span>Recorded screens:</span> <button data-open="app2">Review</button> <button data-open="app3">Receipt</button> <button data-open="console-qr">Console</button> <button data-open="app4">Expired quote</button></p></div>
<p class="caption">12 December 2026, Stellar testnet and Gaian’s sandbox. No real money reached a recipient.</p>
</div>`

const LOW = 87.83, HIGH = 97.07, REF = 92.451575
const at = (pct) => (((REF * (1 + pct / 100) - LOW) / (HIGH - LOW)) * 100).toFixed(2) + '%'

const events = [
  ['100 test tokens arrive', 'Treasury', 100, ''],
  ['Backup key added', 'Passkey', 100, 'aecade66848d'],
  ['30 tokens sent out', 'Passkey', 70, '499ec6937f02'],
  ['Passkey deleted', 'Nobody', 70, ''],
  ['70 tokens recovered', 'Backup key', 0, '6b932759b02e'],
]
const WALLET = 'CBSBZLGYXXVDTTOOOA2HL2HWC2GMC36DQ4IRKX6IHB5N6JOPFGDW2CA4'

export const safes = `<article id="guard"><h3>Price guard</h3>
<p>Before a new order starts, the anchor’s rate is compared with the on-chain price from Reflector. Drag the rate to see what the guard does.</p>
<div class="scale" style="--ref:${at(0)}"><output id="price" for="adjust"></output><input id="adjust" type="range" min="${LOW}" max="${HIGH}" step=".01" value="94.30" aria-label="Anchor rate in INR per USDC" aria-describedby="verdict">
<div class="ticks" aria-hidden="true">${[-4, -3, -2, -1, 0, 1, 2, 3, 4].map((n) => `<span${[0, 3, -3].includes(n) ? ` class="${n ? 'limit' : 'ref'}"` : ''} style="left:${at(n)}">${n === 0 ? '₹92.45 on-chain' : Math.abs(n) === 3 ? (n > 0 ? '+3%' : '−3%') : ''}</span>`).join('')}</div></div>
<p class="verdict" id="verdict" aria-live="polite"><b></b> <span></span></p>
<div class="options"><label><input type="checkbox" id="enforce" checked> Refuse orders past 3%</label><label><input type="checkbox" id="oldFeed"> Reflector price is stale</label></div>
<p class="caption">The guard never sets a price, and orders already started keep their terms. <button data-open="04">See the recorded checks</button></p>
</article>
<article id="recovery"><h3>Lost passkey recovery</h3>
<p>The wallet’s owner added a backup key while the passkey still worked. After the passkey was deleted, that key alone moved the remaining balance.</p>
<table class="moves"><thead><tr><th scope="col">Event</th><th scope="col">Signed by</th><th scope="col">Wallet</th><th scope="col">Sent out</th></tr></thead><tbody>
${events.map(([name, by, left, hash]) => `<tr${by === 'Nobody' ? ' class="lost"' : ''}><td><b>${name}</b>${hash ? `<code>${hash}…</code>` : ''}</td><td>${by}</td><td class="n">${left}</td><td class="n">${100 - left}</td></tr>`).join('\n')}
</tbody></table>
<p class="caption">Testnet, with a virtual passkey. The wallet contracts have not been audited. <a href="${contract(WALLET)}">View the wallet ↗</a> <button data-open="07">See the recorded checks</button></p>
</article>`

// Each run lists the checks its script makes, in order.
const runs = [
  { name: 'Anchor protocol', cmd: 'probe-anchor.ts', file: 'anchor-template/aggregator-service/scripts/probe-anchor.ts', checks: [
    'stellar.toml is reachable', 'stellar.toml can be read from a browser', 'Network is testnet', 'Signing key is valid', 'Sign-in endpoint is on the anchor’s own host',
    'Transfer endpoint is on the anchor’s own host', 'SEP-10 accepts browser requests', 'SEP-24 accepts browser requests', 'SEP-10 challenge issued', 'Challenge has the right signer, domain and time limits',
    'Token issued for the signed challenge', 'SEP-24 lists ANCH for deposit', 'SEP-24 info can be read from a browser'] },
  { name: 'Deposit and withdrawal', cmd: 'flow.mjs', file: 'demo/local/flow.mjs', proof: ['Withdrawal payment', tx('ed0bbff955194749a5f1d65c4625d0263f46c558baa771e830670b2d1c9499d2')], note: 'Rupees were simulated.', checks: [
    'stellar.toml names the transfer server', 'Wallet signed in', 'Deposit started', 'Payment page opened', 'Deposit released', 'Deposit completed', 'Wallet received 100 ANCH',
    'Withdrawal started', 'No payment details shown before the rate is locked', 'Confirming locked the rate', 'Withdrawal completed', 'Payout equals the locked ₹900.00'] },
  { name: 'Deposit to a passkey wallet', cmd: 'contract-deposit.mjs', file: 'demo/local/contract-deposit.mjs', proof: ['Wallet contract', contract('CBNQYUJPQAZYRTFBBRBZAMBQXUDXJOJ5EMX4UI5XNMJASSIY3UJJYNOE')], note: 'Rupees were simulated.', checks: [
    'Token belongs to the smart wallet', 'Starting balance read', 'Deposit started for the contract address', 'Payment page opened', 'Deposit released', 'Deposit completed', 'Wallet received exactly 25 ANCH', 'A repeated release did not pay twice'] },
  { name: 'Lost passkey recovery', cmd: 'recovery.mjs', file: 'demo/local/passkey/recovery.mjs', proof: ['Wallet contract', contract(WALLET)], checks: [
    'Wallet deployed', 'Wallet holds 100', 'Backup key added for this token only', 'Passkey sent 30', 'Receiving account holds 30', 'Wallet holds 70', 'Recovery transfer landed without the passkey', 'Wallet is empty', 'Receiving account holds 100'] },
  { name: 'QR payment abroad', cmd: 'e2e.mjs', file: 'demo/local/gaian/e2e.mjs', proof: ['Payment', tx(QR)], note: 'Gaian’s sandbox sent no real money.', checks: [
    'Screen is labelled testnet', 'Wallet connected', 'Sandbox identity verified', 'QR code read, recipient shown', 'Review screen has a deadline', 'Exact USDC amount shown', 'Recipient, bank, fees and refund warning shown', 'Countdown follows the provider’s expiry',
    'Wallet asked to sign once', 'Payment completed', 'Wallet paid the exact quoted amount', 'Transaction hash shown', 'Transaction is on the testnet ledger', 'Expired quote cannot be approved', 'No second signature requested'] },
  { name: 'Withdrawal paid by the SDK', cmd: 'local-deposit-withdrawal.mts', file: 'packages/sdk/examples/local-deposit-withdrawal.mts', stopped: true, note: 'Anchor Platform 5.0.1 left out two fields the SDK needs before it will pay. The fix is to write them when the rate is locked.', checks: [
    `${code('amount_in')} missing`, `${code('withdraw_anchor_account')} missing`, 'SDK refused to sign', 'Nothing was sent'] },
]

export const results = `<section id="tested"><div class="chapterHead"><h2>Testnet results</h2><p>Run on 12 December 2026 against one local anchor on Anchor Platform 5.0.1. Pick a run to read its checks.</p></div>
<div class="log"><div class="runList" role="tablist" aria-label="Test runs" aria-orientation="vertical">${runs.map((r, i) => `<button role="tab" id="run${i}" aria-controls="checks${i}" aria-selected="${i === 1}" tabindex="${i === 1 ? 0 : -1}"${r.stopped ? ' class="stopped"' : ''}><span>${r.name}</span><b>${r.stopped ? 'Stopped' : r.checks.length + ' passed'}</b></button>`).join('')}</div>
<div class="sheets">${runs.map((r, i) => `<div role="tabpanel" id="checks${i}" aria-labelledby="run${i}" tabindex="0"${i === 1 ? '' : ' class="off"'}>
<ol${r.stopped ? ' class="stopped"' : ''}>${r.checks.map((c) => `<li>${c}</li>`).join('')}</ol>
<p>${r.note ? r.note + ' ' : ''}<a href="${source(r.file)}">${r.cmd} ↗</a>${r.proof ? ` <a href="${r.proof[1]}">${r.proof[0]} on Stellar Expert ↗</a>` : ''}</p></div>`).join('')}</div></div>
<p class="notyet"><b>Not tested yet:</b> Anchor Platform 5.0.2 (released 10 December), founder sign-up, admin approval, several anchors at once, and real rupees. <a href="${source('docs/submission/EVIDENCE.md')}">Read the full test log ↗</a></p></section>
`
