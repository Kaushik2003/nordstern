// usage: demo/local/passkey/run.mjs first (writes the wallet + SEP-45 JWT), then `node contract-deposit.mjs` from demo/local.
// LIVE (testnet): passkey smart wallet -> SEP-45 JWT -> SEP-24 deposit -> treasury Soroban SAC transfer to the C account.
import { Horizon, rpc, Contract, Asset, Address, TransactionBuilder, Networks, BASE_FEE, Keypair, scValToNative } from '@stellar/stellar-sdk';
import { readFileSync } from 'node:fs';
const env = Object.fromEntries(readFileSync(new URL('./.demo/.env.testnet', import.meta.url),'utf8').split('\n').filter(l=>l.includes('=')&&!l.startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1).replace(/^"|"$/g,'')]}));
const res = JSON.parse(readFileSync(new URL('./.demo/passkey-result.json', import.meta.url),'utf8')); const C = res.contractId; const token = res.token.body.token;
const AP='http://localhost:9000', BIZ='http://localhost:3000'; const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const results=[]; const check=(n,ok,x='')=>{results.push(ok);console.log(ok?'  PASS':'  FAIL',n,x)};
const hz=new Horizon.Server('https://horizon-testnet.stellar.org'); const srv=new rpc.Server('https://soroban-testnet.stellar.org');
const asset=new Asset(env.ASSET_CODE, env.ASSET_ISSUER_PUBLIC); const sac=new Contract(asset.contractId(Networks.TESTNET));
const balance=async()=>{ const acc=await srv.getAccount(env.DISTRIBUTION_PUBLIC); const tx=new TransactionBuilder(acc,{fee:BASE_FEE,networkPassphrase:Networks.TESTNET}).addOperation(sac.call('balance',new Address(C).toScVal())).setTimeout(30).build(); const r=await srv.simulateTransaction(tx); return Number(scValToNative(r.result.retval))/1e7; };
// A classic asset's Stellar Asset Contract (SAC) must be deployed before it can be used by contract accounts. Circle's USDC already has one;
// our test asset ANCH does not, so deploy it once (idempotent; any funded key may do this).
{ const kp=Keypair.fromSecret(env.DISTRIBUTION_SECRET); const inst=new Contract(asset.contractId(Networks.TESTNET));
  const exists=await srv.getLedgerEntries(inst.getFootprint()).then(r=>r.entries.length>0).catch(()=>false);
  if(!exists){ const acc=await srv.getAccount(kp.publicKey()); let tx=new TransactionBuilder(acc,{fee:BASE_FEE,networkPassphrase:Networks.TESTNET}).addOperation((await import('@stellar/stellar-sdk')).Operation.createStellarAssetContract({asset})).setTimeout(60).build(); tx=await srv.prepareTransaction(tx); tx.sign(kp); const r=await srv.sendTransaction(tx); console.log('  deployed ANCH SAC', r.status); await sleep(8000); } else console.log('  ANCH SAC already deployed'); }
console.log('smart wallet', C);
check('JWT subject is the smart wallet', JSON.parse(Buffer.from(token.split('.')[1],'base64url')).sub===C);
const before=await balance(); check('wallet balance read via the SAC (no trustline concept)', before>=0, `balance ${before}`);
const init=await fetch(`${AP}/sep24/transactions/deposit/interactive`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({asset_code:env.ASSET_CODE,account:C,amount:'25'})});
const ij=await init.json(); check('SEP-24 deposit initiated for the C account via the SEP-45 token', init.status===200&&!!ij.id, `status ${init.status} ${init.status!==200?JSON.stringify(ij).slice(0,200):''}`);
const page=await fetch(`${BIZ}/sep24/interactive?transaction_id=${ij.id}`); const html=await page.text();
check('interactive page renders (no trustline gate for a contract account)', page.status===200 && !/trustline/i.test(html), `status ${page.status}`);
const done=await fetch(`${BIZ}/sep24/interactive/complete`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:`transaction_id=${ij.id}`});
check('release accepted', done.status===200, `status ${done.status}`);
let tx; for(let i=0;i<40;i++){ tx=(await (await fetch(`${AP}/sep24/transaction?id=${ij.id}`,{headers:{authorization:`Bearer ${token}`}})).json()).transaction; if(['completed','error'].includes(tx?.status))break; await sleep(4000);} 
check('AP deposit reaches completed', tx?.status==='completed', `status ${tx?.status}`);
const after=await balance(); check('smart wallet received exactly 25 ANCH (SAC balance)', after===before+25, `balance ${before} -> ${after}`);
const hash=tx?.stellar_transactions?.[0]?.id; console.log('  settling tx', hash);
if(hash){ const ops=await hz.operations().forTransaction(hash).call(); const op=ops.records.find(o=>o.type==='invoke_host_function');
  console.log('  horizon invoke op asset_balance_changes:', JSON.stringify(op?.asset_balance_changes)); 
  const ch=op?.asset_balance_changes?.[0]; check('Horizon reports the transfer in asset_balance_changes (recovery lookup shape)', ch?.type==='transfer' && ch.to===C && ch.asset_code===env.ASSET_CODE && Number(ch.amount)===25); 
  const t=await hz.transactions().transaction(hash).call(); check('transaction memo is the deterministic deposit memo', t.memo_type==='text' && t.memo===ij.id.replace(/-/g,'').slice(0,8).toUpperCase(), `memo ${t.memo}`); }
const again=await fetch(`${BIZ}/sep24/interactive/complete`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:`transaction_id=${ij.id}`}); await sleep(3000);
check('a repeated release does not pay twice', (await balance())===after, 'balance unchanged');
console.log('SUMMARY', results.filter(Boolean).length+'/'+results.length); process.exit(results.every(Boolean)?0:1);
