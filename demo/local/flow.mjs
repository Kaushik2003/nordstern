// SEP-1/10 + full SEP-24 deposit + full SEP-24 withdrawal against the local demo anchor (TESTNET; fiat/KYC/payout are SIMULATED mock rails).
// usage: demo/local/check.sh runs it (it needs demo/local/node_modules -> anchor-service/node_modules, created by up.sh).
import { Keypair, Networks, Horizon, TransactionBuilder, BASE_FEE, Operation, Asset, Memo } from '@stellar/stellar-sdk';
import { readFileSync } from 'node:fs';
const env = Object.fromEntries(readFileSync(new URL('./.demo/.env.testnet', import.meta.url),'utf8').split('\n').filter(l=>l.includes('=')&&!l.startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1).replace(/^"|"$/g,'')]}));
const AP='http://localhost:9000', BIZ='http://localhost:3000', PLAT='http://localhost:8085';
const hz=new Horizon.Server('https://horizon-testnet.stellar.org'); const asset=new Asset(env.ASSET_CODE, env.ASSET_ISSUER_PUBLIC);
const sleep=ms=>new Promise(r=>setTimeout(r,ms)); const log=(...a)=>console.log(...a);
const results=[]; const check=(name,ok,extra='')=>{results.push([name,ok]); log(ok?'  PASS':'  FAIL', name, extra);};

async function sep10(kp){
  const c=await (await fetch(`${AP}/auth?account=${kp.publicKey()}`)).json();
  const tx=TransactionBuilder.fromXDR(c.transaction, Networks.TESTNET); tx.sign(kp);
  const r=await fetch(`${AP}/auth`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({transaction:tx.toEnvelope().toXDR('base64')})});
  return (await r.json()).token;
}
const init=async(token,kind,account,amount)=>{
  const r=await fetch(`${AP}/sep24/transactions/${kind}/interactive`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({asset_code:env.ASSET_CODE,account,amount})});
  return {status:r.status, body:await r.json().catch(()=>({}))};
};
const getTx=async(token,id)=>(await (await fetch(`${AP}/sep24/transaction?id=${id}`,{headers:{authorization:`Bearer ${token}`}})).json()).transaction;
const wait=async(fn,ok,ms=150000)=>{const t=Date.now();let last;while(Date.now()-t<ms){last=await fn();if(ok(last))return last;await sleep(4000);}return last;};

const kp=Keypair.random(); log('user', kp.publicKey());
await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`); await sleep(5000);
let acc=await hz.loadAccount(kp.publicKey());
let t=new TransactionBuilder(acc,{fee:BASE_FEE,networkPassphrase:Networks.TESTNET}).addOperation(Operation.changeTrust({asset})).setTimeout(60).build(); t.sign(kp); await hz.submitTransaction(t);
const bal=async()=>Number((await hz.loadAccount(kp.publicKey())).balances.find(b=>b.asset_code===env.ASSET_CODE)?.balance??0);

log('\n[1] SEP-1 / SEP-10');
const toml=await (await fetch(`${AP}/.well-known/stellar.toml`)).text();
check('stellar.toml served with TRANSFER_SERVER_SEP0024', /TRANSFER_SERVER_SEP0024/.test(toml));
const token=await sep10(kp); check('SEP-10 JWT issued', !!token);

log('\n[2] SEP-24 deposit');
const dep=await init(token,'deposit',kp.publicKey(),'100');
check('deposit initiated (200, id, url)', dep.status===200 && !!dep.body.id && /interactive/.test(dep.body.url||''), `status ${dep.status}`);
const depId=dep.body.id;
const page=await fetch(`${BIZ}/sep24/interactive?transaction_id=${depId}`); const html=await page.text();
check('business-server interactive page renders for the AP transaction', page.status===200, `status ${page.status}`);
const done=await fetch(`${BIZ}/sep24/interactive/complete`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:`transaction_id=${depId}`}); 
check('deposit release accepted', done.status===200, `status ${done.status}`);
const dtx=await wait(()=>getTx(token,depId), x=>x?.status==='completed'||x?.status==='error', 120000);
check('AP deposit reaches completed', dtx?.status==='completed', `status ${dtx?.status}`);
const got=await bal(); check('user received ANCH on-chain', got>0, `balance ${got}`);

log('\n[3] SEP-24 withdrawal (rate lock + treasury ledger on real Horizon)');
const amt='10';
const wd=await init(token,'withdraw',kp.publicKey(),amt);
check('withdrawal initiated', wd.status===200 && !!wd.body.id, `status ${wd.status}`);
const wid=wd.body.id;
const ind=await (await fetch(`${BIZ}/sep24/interactive?transaction_id=${wid}`)).text();
check('indicative page: not locked, no payment details', /not locked yet/.test(ind) && !ind.includes(env.DISTRIBUTION_PUBLIC));
const conf=await (await fetch(`${BIZ}/sep24/interactive/withdraw/confirm`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:`transaction_id=${wid}`})).text();
check('confirm locks the rate and shows treasury + memo', conf.includes(env.DISTRIBUTION_PUBLIC) && /Memo/.test(conf) && /₹900\.00/.test(conf));
const memo=wid.replace(/-/g,'').slice(0,8).toUpperCase();
acc=await hz.loadAccount(kp.publicKey());
const pay=new TransactionBuilder(acc,{fee:BASE_FEE,networkPassphrase:Networks.TESTNET}).addOperation(Operation.payment({destination:env.DISTRIBUTION_PUBLIC,asset,amount:amt})).addMemo(Memo.text(memo)).setTimeout(60).build(); pay.sign(kp);
const sent=await hz.submitTransaction(pay); log('  sent payment', sent.hash);
const wtx=await wait(()=>getTx(token,wid), x=>x?.status==='completed'||x?.status==='error'||x?.status==='expired', 170000);
check('AP withdrawal reaches completed (observer/poller + ledger + locked payout)', wtx?.status==='completed', `status ${wtx?.status}`);
const ao=typeof wtx?.amount_out==='object'?wtx.amount_out?.amount:wtx?.amount_out; check('amount_out is the locked INR (900.00)', ao==='900.00'||ao==='900', JSON.stringify(wtx?.amount_out));

log('\nSUMMARY', results.filter(r=>r[1]).length+'/'+results.length+' passed');
process.exit(results.every(r=>r[1])?0:1);
