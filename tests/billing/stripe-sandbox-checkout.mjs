import assert from 'node:assert/strict';
import {executeSandboxCheckout,verifySandboxSettlement,retrieveSandboxSettlement} from '../../supabase/functions/_shared/stripe-sandbox-checkout.mjs';
const attempt={id:'a1',invoice_id:'i1',organization_id:'o1',merchant_account_id:'acct_123',amount_cents:1000,method:'card',state:'reserved',created_at:'2026-12-03T00:00:00Z'};
const args={attempt,secret:'sk_test_fake',returnOrigin:'https://example.test',successUrl:'https://example.test/ok',cancelUrl:'https://example.test/no',now:Date.parse(attempt.created_at)+1000};
let posts=0;
const fetcher=async(url,opts)=>{if(url.endsWith('/account'))return {ok:true,json:async()=>({id:'acct_123',charges_enabled:true})};posts++;assert.equal(opts.headers['Idempotency-Key'],'mjv-invoice-a1');assert.equal(opts.body.get('line_items[0][price_data][unit_amount]'),'1000');return {ok:true,json:async()=>({id:'cs_test_123',livemode:false,url:'https://checkout.stripe.com/c/pay/test'})}};
await executeSandboxCheckout({...args,fetcher});await executeSandboxCheckout({...args,fetcher});assert.equal(posts,2);
await assert.rejects(executeSandboxCheckout({...args,secret:'sk_live_fake',fetcher}));await assert.rejects(executeSandboxCheckout({...args,now:args.now+86400000,fetcher}));assert.equal(posts,2);
const a={...attempt,state:'open',session_id:'cs_test_123'};
const s={id:a.session_id,mode:'payment',livemode:false,status:'complete',payment_status:'paid',amount_total:1000,currency:'usd',client_reference_id:'i1',metadata:{attempt_id:'a1',organization_id:'o1'},payment_intent:'pi_123'};
const i={id:'pi_123',livemode:false,status:'succeeded',amount:1000,amount_received:1000,currency:'usd',metadata:{attempt_id:'a1',organization_id:'o1',invoice_id:'i1'},latest_charge:'ch_123'};
const c={disputed:false,captured:true,amount_captured:1000,payment_method_details:{type:'card'},id:'ch_123',livemode:false,paid:true,refunded:false,amount_refunded:0,amount:1000,currency:'usd',payment_intent:'pi_123'};
assert.equal(verifySandboxSettlement(a,s,i,c).sandbox,true);
assert.equal(verifySandboxSettlement({...a,method:'ach'},s,i,{...c,payment_method_details:{type:'us_bank_account'}}).sandbox,true);
assert.throws(()=>verifySandboxSettlement({...a,method:'unknown'},s,i,c),/Settlement requires review/);
for (const amount_captured of [undefined, 999, 1001]) {
  assert.throws(()=>verifySandboxSettlement(a,s,i,{...c,amount_captured}),/Settlement requires review/);
}
for(const patch of [{livemode:true},{payment_status:'unpaid'},{amount_total:999},{client_reference_id:'other'}])assert.throws(()=>verifySandboxSettlement(a,{...s,...patch},i,c));
assert.throws(()=>verifySandboxSettlement(a,s,{...i,status:'processing'},c));assert.throws(()=>verifySandboxSettlement(a,s,i,{...c,amount_refunded:1}));

const readSettlement = (charge = c, account = 'acct_123') => {
  const calls = [];
  const responses = {'/v1/account':{id:account,charges_enabled:true},
    '/v1/checkout/sessions/cs_test_123':s, '/v1/payment_intents/pi_123':i, '/v1/charges/ch_123':charge};
  const result = retrieveSandboxSettlement({attempt:a,secret:'sk_test_fake',fetcher:async (url, options) => {
    assert.equal(new URL(url).origin,'https://api.stripe.com');
    assert.ok(options.method === undefined || options.method === 'GET');
    const path = new URL(url).pathname;
    calls.push(path);
    assert.ok(Object.hasOwn(responses,path));
    return {ok:true,json:async()=>responses[path]};
  }});
  return {result,calls};
};
const verified = readSettlement();
assert.equal((await verified.result).paymentIntentId,'pi_123');
assert.deepEqual(verified.calls,['/v1/account','/v1/checkout/sessions/cs_test_123','/v1/payment_intents/pi_123','/v1/charges/ch_123']);
for (const patch of [{amount_captured:999},{disputed:true},{captured:false},{payment_method_details:{type:'us_bank_account'}}]) {
  await assert.rejects(readSettlement({...c,...patch}).result,/Settlement requires review/);
}
const wrongMerchant = readSettlement(c,'acct_other');
await assert.rejects(wrongMerchant.result,/merchant account mismatch/);
assert.deepEqual(wrongMerchant.calls,['/v1/account']);

await import('./settlement-evidence.mjs');
