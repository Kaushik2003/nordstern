// ─── Hosted SEP-24 pages ─────────────────────────────────────────────────────────
// Markup only: every function takes plain values and returns HTML. Nothing here reads a
// database, moves money or decides anything; sep24.ts does that and picks the page.
// Pages open inside third-party wallet webviews, so they are self-contained: inline CSS and
// SVG, built-in fonts (fonts.ts), no remote assets (Razorpay Checkout on the payment page is the exception).

import { BANK, WALLET } from './drawings.js';
import { ANCHOR_DISPLAY_NAME, ANCHOR_LOGO_URL, ASSET_CODE, ASSET_ISSUER_PUBLIC, IS_MAINNET, TREASURY_PUBLIC } from './config.js';
import { FONT_FACES } from './fonts.js';
import type { WithdrawalQuote } from './withdrawalQuotes.js';

export const esc = (v: unknown) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
/** A value embedded in an inline script. Escaping "<" stops it from closing the script element. */
const js = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

const STYLE = `${FONT_FACES}
  :root{--paper:#f2f2f0;--canvas:#fff;--surface:#ebebe8;--line:#cfcfca;--line-strong:#8f8f89;--ink:#000000;--muted:#44443f;
    --action:#000000;--action-hover:#2b2b2b;--accent:#45278f;--accent-bg:#f4f1fd;--bad:#9a2a1c}
  *{box-sizing:border-box;margin:0;padding:0}
  html{color-scheme:light;-webkit-text-size-adjust:100%}
  h1,b,strong,header,button,.btn,input,.row dd,.tag,figcaption{font-family:Archivo,Arial,sans-serif}
  body{font:400 16px/1.5 Clear,Arial,sans-serif;background:var(--paper);color:var(--ink);min-height:100vh;-webkit-font-smoothing:antialiased;padding:18px 16px 32px;border-top:5px solid;border-image:linear-gradient(90deg,#000 50%,var(--accent) 50%) 1;}
  .shell{max-width:460px;margin:0 auto}
  header{display:flex;align-items:center;gap:10px;margin-bottom:20px;font-weight:600;font-size:17px;letter-spacing:-.01em}
  header img{width:32px;height:32px;border-radius:4px;object-fit:contain}
  .mark{display:grid;place-items:center;flex:none;width:34px;height:34px;border-radius:4px;background:var(--accent);color:#fff;font-size:16px;font-weight:600;line-height:1;letter-spacing:0}.stub{display:grid;grid-template-columns:1fr 1fr;gap:16px;padding:16px 20px;background:var(--accent-bg)}.stub p{font-size:15px;line-height:1.45;color:var(--muted)}.stub svg{display:block;width:60px;height:60px;margin:0 0 6px -4px}.stub b{display:block;color:var(--ink)}
  /* A state is a mark and a word, as in the apps: solid is done, half is waiting on someone, violet is moving. */
  .tag{display:inline-flex;align-items:center;gap:8px;font-size:14px;font-weight:500}
  .tag::before{content:"";width:8px;height:8px;border-radius:50%;border:1.5px solid var(--muted);flex:none}
  header .tag{margin-left:auto;color:var(--muted);letter-spacing:0}
  .tag.ok::before{background:var(--ink);border-color:var(--ink)}.tag.warn::before{border-color:var(--ink);background:linear-gradient(90deg,var(--ink) 50%,transparent 50%)}.tag.info::before{background:#6b46d1;border-color:#6b46d1}.tag.bad{color:var(--bad)}.tag.bad::before{background:var(--bad);border-color:var(--bad)}
  h1{font-size:32px;line-height:1.08;font-weight:600;letter-spacing:-.035em;text-wrap:balance}
  .lead{margin-top:8px;color:var(--muted)}
  .slip{margin-top:20px;background:var(--canvas);border:1px solid var(--line);border-radius:6px;overflow:hidden}
  .total{padding:18px 20px;background:var(--accent-bg)}.total+.total,.row+.total{border-top:1px solid var(--line)}
  .total span{display:block;font-size:14px;font-weight:600;color:var(--accent)}
  .total strong{display:block;font-size:34px;line-height:1.2;font-weight:600;letter-spacing:-.035em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
  .row{display:flex;justify-content:space-between;align-items:baseline;gap:18px;padding:13px 20px;border-top:1px solid var(--line);font-size:15px}
  .slip>.row:first-child{border-top:0}
  .row dt{color:var(--muted);flex-shrink:0}.row dd{text-align:right;font-weight:500;min-width:0;overflow-wrap:anywhere}
  .row dd small{display:block;font-size:13px;font-weight:400;color:var(--muted)}
  .copyrow{padding:14px 20px;border-top:1px solid var(--line)}.slip>.copyrow:first-child{border-top:0}
  .copyrow>p{font-size:14px;color:var(--muted);margin-bottom:4px}
  .copyrow>div{display:flex;align-items:center;gap:14px}
  code{font:500 14px/1.5 ui-monospace,"Cascadia Mono",Menlo,monospace;overflow-wrap:anywhere;user-select:all}
  .copyrow code{flex:1;min-width:0}
  button,.btn{font-size:16px;font-weight:600;line-height:1;display:flex;align-items:center;justify-content:center;width:100%;min-height:50px;padding:0 20px;border:1px solid transparent;border-radius:4px;background:var(--action);color:#fff;cursor:pointer;text-decoration:none;transition:background-color .15s}
  button:hover,.btn:hover{background:var(--action-hover)}
  button:disabled{opacity:.5;cursor:default}
  .alt{background:var(--canvas);color:var(--ink);border-color:var(--line-strong)}.alt:hover{background:var(--surface)}
  .copy{width:auto;min-height:40px;padding:0 14px;font-size:14px;flex-shrink:0}
  .actions{display:grid;gap:10px;margin-top:20px}
  .note{margin-top:14px;font-size:14px;line-height:1.55;color:var(--muted)}
  .alert{margin-top:16px;padding:13px 16px;border-radius:4px;font-size:15px;border:1px solid var(--ink);background:var(--canvas)}
  .alert.bad{border-color:var(--bad);color:var(--bad)}
  #note:empty{display:none}
  ol{margin:20px 0 0;border-top:1px solid var(--line);list-style:none;counter-reset:s}
  ol li{counter-increment:s;display:flex;gap:16px;padding:14px 0;border-bottom:1px solid var(--line);color:var(--muted);font-size:15px}
  ol li::before{content:counter(s);color:var(--accent);font-weight:600}
  ol b{display:block;color:var(--ink);font-weight:600;font-size:16px}
  label{display:block;font-size:14px;color:var(--muted)}
  .field{margin-top:20px;padding:14px 18px 10px;background:var(--canvas);border:1px solid var(--line-strong);border-radius:6px}
  .field:focus-within{outline:2px solid var(--accent);border-color:transparent}
  .field div{display:flex;align-items:baseline;gap:12px}.field b{font-weight:600}
  input[type=number]{flex:1;min-width:0;border:0;outline:0;background:none;color:inherit;font-size:40px;font-weight:600;line-height:1.35;letter-spacing:-.025em;font-variant-numeric:tabular-nums;-moz-appearance:textfield}
  input::-webkit-inner-spin-button,input::-webkit-outer-spin-button{-webkit-appearance:none}
  input::placeholder{color:#6b6b66}
  .presets{display:flex;gap:8px;margin-top:10px}.presets button{min-height:44px;font-size:15px;padding:0}
  .scan{margin:16px 0 0;padding:14px 20px 20px;border:1px solid var(--line);border-radius:6px;background:#fff;text-align:center}.scan img{display:block;width:min(240px,100%);height:auto;margin:0 auto}.scan figcaption{font-weight:600;margin-top:2px}
  iframe{width:100%;height:70vh;min-height:480px;margin-top:20px;border:1px solid var(--line);border-radius:6px;background:var(--canvas)}
  a{color:var(--accent);font-weight:600;text-underline-offset:3px}
  footer{margin-top:24px;font-size:13px;color:var(--muted)}
  .wait{width:30px;height:30px;margin-bottom:16px;border-radius:50%;border:3px solid var(--line);border-top-color:var(--accent);animation:spin 1s linear infinite}
  @keyframes spin{to{transform:rotate(360deg)}}
  :focus-visible{outline:2px solid var(--accent);outline-offset:2px}input:focus-visible{outline:0}
  @media(prefers-reduced-motion:reduce){*{transition:none!important}.wait{animation-duration:3s}}`;

/** One script for every page: copy buttons announce their result, and fall back to manual selection. */
const COPY_SCRIPT = `document.querySelectorAll('[data-copy]').forEach(function(b){b.addEventListener('click',function(){
  function say(t){var o=b.dataset.l||(b.dataset.l=b.textContent);b.textContent=t;setTimeout(function(){b.textContent=o},2200)}
  try{navigator.clipboard.writeText(b.dataset.copy).then(function(){say('Copied')},function(){say('Select and copy')})}catch(e){say('Select and copy')}})});`;

const page = (title: string, body: string) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><style>${STYLE}</style></head><body><div class="shell">
<header>${ANCHOR_LOGO_URL ? `<img src="${esc(ANCHOR_LOGO_URL)}" alt="">` : `<span class="mark" aria-hidden="true">${esc(Array.from(ANCHOR_DISPLAY_NAME.trim())[0]?.toUpperCase() ?? '')}</span>`}${esc(ANCHOR_DISPLAY_NAME)}<span class="tag${IS_MAINNET ? ' ok' : ''}">${IS_MAINNET ? 'Mainnet' : 'Testnet'}</span></header>
<main>${body}</main>
<footer>${IS_MAINNET ? '' : 'Test network. Assets have no value. '}Runs on NordStern and the Stellar network.</footer>
</div><script>${COPY_SCRIPT}</script></body></html>`;

const total = (label: string, value: string) => `<div class="total"><span>${label}</span><strong>${value}</strong></div>`;
const row = (label: string, value: string) => `<dl class="row"><dt>${label}</dt><dd>${value}</dd></dl>`;
const copyRow = (label: string, value: string) => `<div class="copyrow"><p>${label}</p><div><code>${esc(value)}</code><button type="button" class="alt copy" data-copy="${esc(value)}" aria-label="Copy ${label.toLowerCase()}">Copy</button></div></div>`;
const slip = (...parts: string[]) => `<div class="slip">${parts.filter(Boolean).join('')}</div>`;
/** The two sides of a transfer, each with its state in words. */
const stub = (bank: string, stellar: string) => `<div class="stub"><p>${BANK}<b>Bank side</b>${bank}</p><p>${WALLET}<b>Stellar side</b>${stellar}</p></div>`;
const idField = (id: string) => `<input type="hidden" name="transaction_id" value="${esc(id)}">`;
const flowUrl = (id: string) => `/sep24/interactive?transaction_id=${encodeURIComponent(id)}`;
const notifyWallet = (message: Record<string, unknown>) => `<script>try{window.parent.postMessage(${js(message)},'*')}catch(e){}</script>`;
const time = (d: Date) => `<time datetime="${esc(d.toISOString())}" title="${esc(d.toISOString())}">${esc(d.toISOString().slice(0, 16).replace('T', ' '))} UTC</time>`;

/** Any page that only has something to say: paused, out of limits, unavailable, failed. */
export function messagePage(o: { title: string; body: string; tone?: 'warn' | 'bad'; tag?: string; reference?: string; action?: { label: string; href: string } }): string {
  return page(o.title, `
    ${o.tag ? `<p style="margin-bottom:12px"><span class="tag ${o.tone ?? 'warn'}">${esc(o.tag)}</span></p>` : ''}
    <h1>${esc(o.title)}</h1><p class="lead">${esc(o.body)}</p>
    ${o.reference ? slip(copyRow('Reference', o.reference)) : ''}
    ${o.action ? `<div class="actions"><a class="btn" href="${esc(o.action.href)}">${esc(o.action.label)}</a></div>` : ''}`);
}

export const pausedPage = () => messagePage({ title: 'Transfers are paused', tag: 'Paused', body: `${ANCHOR_DISPLAY_NAME} has paused transfers for now. Try again later. If you already paid or sent funds, do not do it again.` });
export const limitPage = (id: string, amount: number, min: number, max: number) => messagePage({
  title: `Choose an amount between ${min} and ${max} ${ASSET_CODE}`, tag: 'Outside the limits',
  body: `This transfer is for ${amount} ${ASSET_CODE}, which ${ANCHOR_DISPLAY_NAME} does not accept. Start a new transfer from your wallet with an amount inside the limits.`, reference: id,
});
export const pricingPage = (detail = 'We cannot get a rate right now. Nothing has been locked or sent. Try again in a few minutes.', title = 'Pricing is temporarily unavailable') => messagePage({ title, body: detail });
export const verifyFirstPage = (id: string) => messagePage({ title: 'Verify your identity first', body: 'We need to confirm who you are before this transfer can go ahead.', action: { label: 'Verify identity', href: flowUrl(id) } });
export const amountNeededPage = (id: string, title = 'Enter an amount') => messagePage({ title, body: `Enter an amount above zero to continue.`, action: { label: 'Enter an amount', href: flowUrl(id) } });
/** Deliberately generic: the details go to the log, never to the customer. */
export const failurePage = (id?: string) => messagePage({
  title: 'We could not finish this', tone: 'bad', tag: 'Error',
  body: `Something went wrong on our side. If you already paid or sent funds, do not do it again. Contact ${ANCHOR_DISPLAY_NAME} with the reference below.`.replace(id ? '' : ' with the reference below', ''), reference: id,
});

// ── Identity ────────────────────────────────────────────────────────────────────
// Create the session on click, embed it, poll our status endpoint (the webhook is the source
// of truth) and reload once verified.
export function identityPage(id: string, kind: string): string {
  return page('Verify your identity', `
    <div id="consent">
      <h1>Verify your identity</h1>
      <p class="lead">${esc(ANCHOR_DISPLAY_NAME)} has to confirm who you are before you ${kind === 'withdrawal' ? `sell ${ASSET_CODE}` : `buy ${ASSET_CODE}`}.</p>
      <ol><li><span><b>Photograph your ID</b>Use a valid government ID.</span></li><li><span><b>Take a selfie</b>It confirms that the ID is yours.</span></li></ol>
      <p class="note">DIDIT runs the check. We store the result, not your documents. Your camera is used only for this check.</p>
      <div class="actions"><button id="start" type="button">Start the check</button></div>
    </div>
    <div id="frame"></div><p class="note" role="status" id="note"></p>
    <script>(function(){
      var id=${js(encodeURIComponent(id))},start=document.getElementById('start'),frame=document.getElementById('frame'),poll;
      function say(t){document.getElementById('note').textContent=t}
      start.addEventListener('click',function(){
        start.disabled=true;say('Opening the check…');
        fetch('/sep24/kyc/session?transaction_id='+id,{method:'POST'}).then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})}).then(function(r){
          if(!r.ok||!r.j.url){say(r.j.error||'We could not start the check. Try again.');start.disabled=false;return}
          document.getElementById('consent').style.display='none';
          var f=document.createElement('iframe');f.src=r.j.url;f.title='Identity check';f.setAttribute('allow','camera; microphone; fullscreen; autoplay; encrypted-media');frame.appendChild(f);
          // Some webviews block the camera in an embedded page; a new tab always works, and the poll still notices.
          var p=document.createElement('p'),a=document.createElement('a');p.className='note';a.href=r.j.url;a.target='_blank';a.rel='noopener';a.textContent='Camera not working? Open the check in a new tab';p.appendChild(a);frame.appendChild(p);
          say('This page continues when the check is done.');poll=setInterval(check,3000);
        }).catch(function(){say('We could not connect. Check your connection and try again.');start.disabled=false});
      });
      function check(){fetch('/sep24/kyc/status?transaction_id='+id).then(function(r){return r.json()}).then(function(j){
        if(j.status==='ACCEPTED'){clearInterval(poll);say('Verified. Continuing…');setTimeout(function(){location.reload()},800)}
        else if(j.status==='REJECTED'){clearInterval(poll);say('The check did not pass. Reload this page to try again.')}
      }).catch(function(){})}
    })()</script>`);
}

// ── Amount ──────────────────────────────────────────────────────────────────────
export function amountPage(id: string, kind: string, limits?: { min: number; max: number } | null): string {
  const verb = kind === 'withdrawal' ? 'sell' : 'buy';
  const presets = [10, 50, 100].filter((p) => !limits || (p >= limits.min && p <= limits.max));
  return page(`${verb === 'buy' ? 'Buy' : 'Sell'} ${ASSET_CODE}`, `
    <h1>How much ${ASSET_CODE} do you want to ${verb}?</h1>
    <form method="POST" action="/sep24/interactive/amount">${idField(id)}
      <div class="field"><label for="amt">Amount</label><div><input id="amt" type="number" name="amount" inputmode="decimal" step="0.01" min="${limits ? esc(limits.min) : '0.01'}"${limits ? ` max="${esc(limits.max)}"` : ''} required placeholder="0.00" autofocus autocomplete="off"><b>${ASSET_CODE}</b></div></div>
      ${limits ? `<p class="note">Minimum ${esc(limits.min)}, maximum ${esc(limits.max)} ${ASSET_CODE}</p>` : ''}
      ${presets.length ? `<div class="presets">${presets.map((p) => `<button type="button" class="alt" data-v="${p}">${p}</button>`).join('')}</div>` : ''}
      <div class="actions"><button type="submit">See the price</button></div>
    </form>
    <script>document.querySelectorAll('[data-v]').forEach(function(b){b.onclick=function(){var a=document.getElementById('amt');a.value=b.dataset.v;a.focus()}})</script>`);
}

// ── Buy ─────────────────────────────────────────────────────────────────────────
export function trustlinePage(destination: string): string {
  return page(`Enable ${ASSET_CODE}`, `
    <h1>Enable ${ASSET_CODE} in your wallet first</h1>
    <p class="lead">A Stellar wallet has to accept an asset before it can receive it. This is called adding a trustline. Nothing has been charged.</p>
    <ol>
      <li><span><b>Copy the issuer address</b>Other assets can use the name ${ASSET_CODE}. This address identifies the right one.</span></li>
      <li><span><b>Add the asset in your wallet</b>Search by the issuer, compare the full address, then add ${ASSET_CODE}.</span></li>
      <li><span><b>Come back here</b>Check again to continue with the payment.</span></li>
    </ol>
    ${slip(copyRow(`Official ${ASSET_CODE} issuer`, ASSET_ISSUER_PUBLIC), copyRow('Your wallet', destination))}
    <div class="actions"><button type="button" onclick="this.disabled=true;this.textContent='Checking…';location.reload()">Check again</button></div>`);
}

type Price = { usdcAmount: string; inrAmount: string; inrPerUsdc: string; rateSource: string };
const buySlip = (p: Price, extra = '') => slip(total('You pay', `₹${esc(p.inrAmount)}`), total('You receive', `${esc(p.usdcAmount)} ${ASSET_CODE}`),
  row('Rate', `1 ${ASSET_CODE} = ₹${esc(p.inrPerUsdc)}<small>Source: ${esc(p.rateSource)}</small>`), extra);

/** Razorpay: open Checkout, verify on our server, then submit the hidden form that releases the funds. */
export function checkoutPage(id: string, order: Price & { orderId: string; keyId: string; amountPaise: number; name: string }): string {
  return page(`Buy ${ASSET_CODE}`, `
    <h1>Pay ₹${esc(order.inrAmount)} to buy ${ASSET_CODE}</h1>
    ${buySlip(order)}
    <p class="note">Pay by UPI, card or netbanking with Razorpay. We send ${ASSET_CODE} to your wallet after we confirm the payment.${IS_MAINNET ? '' : ' This is a test payment; no real money is charged.'}</p>
    <div class="actions"><button id="pay" type="button">Pay ₹${esc(order.inrAmount)}</button></div>
    <p class="note" role="status" id="note"></p>
    <form id="done" method="POST" action="/sep24/interactive/complete" hidden>${idField(id)}</form>
    <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
    <script>(function(){
      var pay=document.getElementById('pay');function say(t){document.getElementById('note').textContent=t}
      function verify(r){say('Confirming your payment…');fetch('/sep24/razorpay/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({transaction_id:${js(id)},razorpay_order_id:r.razorpay_order_id,razorpay_payment_id:r.razorpay_payment_id,razorpay_signature:r.razorpay_signature})})
        .then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})}).then(function(r){
          if(!r.ok||!r.j.ok){say('We could not confirm the payment yet. If you were charged, do not pay again. Contact '+${js(ANCHOR_DISPLAY_NAME)}+'.');return}
          say('Payment confirmed. Sending '+${js(`${order.usdcAmount} ${ASSET_CODE}`)}+'…');document.getElementById('done').submit()
        }).catch(function(){say('We lost the connection while confirming. If you were charged, do not pay again.')})}
      pay.addEventListener('click',function(){
        if(typeof Razorpay==='undefined'){say('The payment window did not load. Check your connection and reload.');return}
        pay.disabled=true;say('Opening the payment window…');
        var z=new Razorpay({key:${js(order.keyId)},order_id:${js(order.orderId)},amount:${js(order.amountPaise)},currency:'INR',name:${js(order.name)},description:${js(`Buy ${order.usdcAmount} ${ASSET_CODE}`)},theme:{color:'#000000'},handler:verify,
          modal:{ondismiss:function(){say('You closed the payment window. Nothing was charged.');pay.disabled=false}}});
        z.on('payment.failed',function(r){say('The payment failed. '+((r.error&&r.error.description)||'Try again.'));pay.disabled=false});z.open()});
    })()</script>`);
}

/** Sandbox collection (mock or unverified UPI): the confirm button stands in for the payment. */
export function sandboxPayPage(id: string, price: Price, instr: { label: string; lines: string[]; note: string; intentUrl?: string; qrDataUri?: string }): string {
  const rows = instr.lines.filter((l) => !l.startsWith('Amount: ')).map((l) => { const i = l.indexOf(': '); return i > 0 ? row(esc(l.slice(0, i)), esc(l.slice(i + 2))) : row('', esc(l)); }).join('');
  return page(`Buy ${ASSET_CODE}`, `
    <h1>Pay ₹${esc(price.inrAmount)} to buy ${ASSET_CODE}</h1>
    ${buySlip(price, rows)}
    ${instr.qrDataUri ? `<figure class="scan"><img src="${esc(instr.qrDataUri)}" width="240" height="240" alt="UPI QR code for ₹${esc(price.inrAmount)}"><figcaption>UPI code for ₹${esc(price.inrAmount)}</figcaption></figure>` : ''}
    <p class="alert">${esc(instr.note)}</p>
    <form class="actions" method="POST" action="/sep24/interactive/complete">${idField(id)}
      ${instr.intentUrl ? `<a class="btn alt" href="${esc(instr.intentUrl)}">Open UPI app</a>` : ''}
      <button type="submit">Confirm test payment</button></form>`);
}

export function boughtPage(id: string, o: { hash: string; usdcAmount: string; inrAmount: string; inrPerUsdc: string }): string {
  return page('Purchase complete', `
    <p style="margin-bottom:12px"><span class="tag ok">Completed</span></p>
    <h1>${esc(o.usdcAmount)} ${ASSET_CODE} is in your wallet</h1>
    ${slip(stub('Payment received', 'In your wallet'), total('You paid', `₹${esc(o.inrAmount)}`), row('Rate', `1 ${ASSET_CODE} = ₹${esc(o.inrPerUsdc)}`), copyRow('Stellar transaction', o.hash), copyRow('Reference', id))}
    <p class="note">${explorer(o.hash)}. You can close this page.</p>
    ${notifyWallet({ type: 'sep24_deposit_complete', txId: id, hash: o.hash })}`);
}
export const alreadyDonePage = () => messagePage({ title: 'This transfer is already complete', body: 'The funds were sent earlier, and nothing was sent twice. You can close this page.' });
export const unpaidPage = (id: string) => messagePage({ title: 'We have not received your payment', tag: 'Payment not confirmed', body: 'If you just paid, wait a moment and check again. Do not pay twice.', action: { label: 'Back to payment', href: flowUrl(id) } });
export const finishingPage = (id: string, detail: string) => page('Sending your funds', `
    <div class="wait"></div><h1>Your payment is in. We are sending your ${ASSET_CODE}</h1><p class="lead">${esc(detail)}</p>
    <p class="note">You can close this page. The transfer continues.</p>${notifyWallet({ type: 'sep24_deposit_pending', txId: id })}`);

// ── Sell ────────────────────────────────────────────────────────────────────────
export function estimatePage(id: string, usdcAmount: string, q: { rate: string; inr: string; source: string }, windowMin: number): string {
  return page(`Sell ${ASSET_CODE}`, `
    <h1>Sell ${esc(usdcAmount)} ${ASSET_CODE}</h1>
    ${slip(total('You send', `${esc(usdcAmount)} ${ASSET_CODE}`), total('You receive about', `₹${esc(q.inr)}`), row('Indicative rate', `1 ${ASSET_CODE} ≈ ₹${esc(q.rate)}<small>Source: ${esc(q.source)}, not locked yet</small>`))}
    <p class="note">Confirm to lock the rate for ${windowMin} minutes and see where to send. Do not send anything before then.</p>
    <form class="actions" method="POST" action="/sep24/interactive/withdraw/confirm">${idField(id)}<button type="submit">Lock the rate</button></form>`);
}

/** The agreed terms of a confirmed sale, or the expired notice. Reads only the immutable quote. */
export function lockedPage(id: string, q: WithdrawalQuote, expired: boolean): string {
  if (expired) return page('Quote expired', `
    <p style="margin-bottom:12px"><span class="tag bad">Expired</span></p><h1>This quote has expired</h1>
    <p class="alert bad"><b>Do not send ${ASSET_CODE} for this withdrawal.</b></p>
    <p class="lead">The rate was locked at ${time(q.lockedAt)} and expired at ${time(q.expiresAt)}. Start a new sale from your wallet to get a new rate.</p>
    ${slip(copyRow('Reference', id))}
    <p class="note">Already sent it? Contact ${esc(ANCHOR_DISPLAY_NAME)} with this reference. An operator reviews late payments; they are not repriced automatically.</p>`);
  const left = Math.max(0, Math.floor((q.expiresAt.getTime() - Date.now()) / 1000));
  return page(`Sell ${ASSET_CODE}`, `
    <h1>Send exactly ${esc(q.amountUsdc)} ${ASSET_CODE}</h1>
    <p class="lead">Send it from your wallet <span id="exp" data-left="${left}">within ${Math.ceil(left / 60)} min</span>, and include the memo.</p>
    ${slip(copyRow('Amount', q.amountUsdc), copyRow('Send to', TREASURY_PUBLIC), copyRow('Memo (text), required', q.memo))}
    ${slip(total('You receive', `₹${esc(q.amountInr)}`), row('Locked rate', `1 ${ASSET_CODE} = ₹${esc(q.inrPerUsdc)}<small>Fees: ₹${esc(q.feeInr)}</small>`), row('Expires', time(q.expiresAt)))}
    <p class="alert">A different amount, a missing memo or a late payment is held for manual review and is not paid automatically.</p>
    <form class="actions" method="POST" action="/sep24/interactive/complete">${idField(id)}<button type="submit">I have sent ${esc(q.amountUsdc)} ${ASSET_CODE}</button></form>
    <script>(function(){var e=document.getElementById('exp'),n=+e.dataset.left,t=setInterval(function(){n=Math.max(0,n-1);if(n)e.textContent='within '+Math.floor(n/60)+':'+('0'+n%60).slice(-2);else{clearInterval(t);location.replace(${js(flowUrl(id))})}},1000)})()</script>`);
}
export const confirmFirstPage = (id: string) => messagePage({ title: 'Lock the rate first', body: 'We can only pay out against a locked rate. Review the price and lock it before you send.', action: { label: 'Review the price', href: flowUrl(id) } });

export function awaitingFundsPage(id: string, q: WithdrawalQuote): string {
  return page('Waiting for your transfer', `
    <div class="wait"></div><h1>Waiting for your ${ASSET_CODE} to arrive</h1>
    <p class="lead">When it reaches us on the Stellar network we pay out at the locked rate${IS_MAINNET ? '' : ' (simulated on testnet)'}. You can close this page.</p>
    ${slip(total('You receive', `₹${esc(q.amountInr)}`), copyRow('Amount', `${q.amountUsdc} ${ASSET_CODE}`), copyRow('Send to', TREASURY_PUBLIC), copyRow('Memo (text)', q.memo), row('Rate locked until', time(q.expiresAt)), copyRow('Reference', id))}
    ${notifyWallet({ type: 'sep24_withdrawal_pending', txId: id, memo: q.memo })}`);
}

// ── Status (more_info_url) ──────────────────────────────────────────────────────
const explorer = (hash: string) => `<a href="https://stellar.expert/explorer/${IS_MAINNET ? 'public' : 'testnet'}/tx/${encodeURIComponent(hash)}" target="_blank" rel="noopener">View on Stellar Expert</a>`;
const STATUS: Record<string, [string, string]> = {
  incomplete: ['Not finished', 'warn'], pending_user_transfer_start: ['Waiting for your transfer', 'warn'], pending_user_transfer_complete: ['Ready to collect', 'info'],
  pending_external: ['With the bank', 'info'], pending_anchor: ['Processing', 'info'], pending_stellar: ['Sending on Stellar', 'info'], pending_trust: ['Asset not enabled in your wallet', 'warn'], pending_user: ['Action needed', 'warn'],
  completed: ['Completed', 'ok'], refunded: ['Refunded', ''], expired: ['Expired', 'bad'], error: ['Failed', 'bad'], no_market: ['No rate available', 'bad'], too_small: ['Amount too small', 'bad'], too_large: ['Amount too large', 'bad'],
};
export interface StatusView { id: string; withdrawal: boolean; status: string; sends?: string | null; receives?: string | null; memo?: string | null; memoType?: string | null; destination?: string | null; hash?: string | null; startedAt?: string | null; completedAt?: string | null; message?: string | null }

function statusStub(v: StatusView): string {
  const done = v.status === 'completed';
  // Finished without completing: the words above say why.
  if (!done && !v.status.startsWith('pending') && v.status !== 'incomplete') return '';
  const first = done || v.status === 'pending_stellar' ? 1 : v.status === 'pending_anchor' || v.status === 'pending_external' ? 0.5 : 0;
  const say = (n: number, yes: string, no: string) => (n === 1 ? yes : n ? 'Being checked' : no);
  const second = done ? 1 : 0;
  return v.withdrawal
    ? stub(say(second, IS_MAINNET ? 'Paid out' : 'Payout simulated', 'Not paid out yet'), say(first, 'Received', 'Not received yet'))
    : stub(say(first, 'Payment received', 'Not paid yet'), say(second, 'In your wallet', 'Not sent yet'));
}

export function statusPage(v: StatusView): string {
  const [label, tone] = STATUS[v.status] ?? [v.status.replace(/_/g, ' '), ''];
  const final = ['completed', 'refunded', 'expired', 'error', 'no_market', 'too_small', 'too_large'].includes(v.status);
  const date = (iso?: string | null) => { const d = iso ? new Date(iso) : null; return d && !Number.isNaN(d.getTime()) ? time(d) : ''; };
  return page(`${v.withdrawal ? 'Sale' : 'Purchase'} status`, `
    <p style="margin-bottom:12px"><span class="tag ${tone}">${esc(label)}</span></p>
    <h1>${v.withdrawal ? `${ASSET_CODE} sale` : `${ASSET_CODE} purchase`}</h1>
    ${v.message ? `<p class="alert">${esc(v.message)}</p>` : ''}
    ${slip(statusStub(v), v.sends ? total(v.withdrawal ? 'You send' : 'You pay', esc(v.sends)) : '', v.receives ? total('You receive', esc(v.receives)) : '',
      copyRow('Reference', v.id), v.memo ? copyRow(`Memo${v.memoType ? ` (${esc(v.memoType)})` : ''}`, v.memo) : '', v.destination ? copyRow(v.withdrawal ? 'Sent to' : 'Delivered to', v.destination) : '',
      v.hash ? copyRow('Stellar transaction', v.hash) : '', date(v.startedAt) ? row('Started', date(v.startedAt)) : '', date(v.completedAt) ? row('Completed', date(v.completedAt)) : '')}
    ${v.hash ? `<p class="note">${explorer(v.hash)}</p>` : ''}
    ${final ? '' : '<p class="note">This page updates on its own.</p><script>setTimeout(function(){location.reload()},8000)</script>'}`);
}
