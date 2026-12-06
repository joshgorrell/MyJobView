import assert from 'node:assert/strict';
import {executeSandboxRecurringCharge} from '../../supabase/functions/_shared/stripe-recurring-execution.mjs';
const now=Date.parse('2026-12-03T20:00:00Z');
const attempt={id:'attempt1',invoice_id:'invoice1',organization_id:'org1',authorization_id:'auth1',merchant_account_id:'acct_test',amount_cents:5000,created_at:new Date(now-1000).toISOString()};
const authorization={id:'auth1',organization_id:'org1',merchant_account_id:'acct_test',stripe_customer_id:'cus_test',payment_method_id:'pm_test',max_amount_cents:5000,revoked_at:null};
const intent={id:'pi_test',livemode:false,amount:5000,currency:'usd',customer:'cus_test',payment_method:'pm_test',status:'processing',metadata:{attempt_id:'attempt1',organization_id:'org1',invoice_id:'invoice1',authorization_id:'auth1'}};
const keys=[];
const run=(overrides={},patch={},status=200,methodPatch={})=>executeSandboxRecurringCharge({attempt,authorization,secret:'sk_test_fixture',now,fetcher:async(url,options)=>{if(url.endsWith('/account'))return new Response(JSON.stringify({id:'acct_test',charges_enabled:true}));if(url.endsWith('/payment_methods/pm_test')){assert.equal(options.method,'GET');return new Response(JSON.stringify({id:'pm_test',livemode:false,customer:'cus_test',type:'card',...methodPatch}));}keys.push(options.headers['Idempotency-Key']);assert.equal(options.body.get('off_session'),'true');return new Response(JSON.stringify({...intent,...patch}),{status});},...overrides});
assert.deepEqual(await run(),{paymentIntentId:'pi_test',status:'processing'});
await run();assert.deepEqual(keys,['mjv-recurring-attempt1','mjv-recurring-attempt1']);
await assert.rejects(run({authorization:{...authorization,revoked_at:'today'}}));
await assert.rejects(run({authorization:{...authorization,max_amount_cents:4999}}));
await assert.rejects(run({now:now+24*3600000}));
await assert.rejects(run({secret:'sk_live_fixture'}));
await assert.rejects(run({}, {livemode:true}));
await assert.rejects(run({}, {},500),/reconciliation/);

const chargeCount=keys.length;
for(const methodPatch of [{customer:null},{customer:'cus_other'},{type:'us_bank_account'},{livemode:true}]){
 await assert.rejects(run({}, {}, 200, methodPatch),/Payment method authorization mismatch/);
}
assert.equal(keys.length,chargeCount);

const declined=(patch={},type='card_error')=>run({fetcher:async(url)=>{
 if(url.endsWith('/account'))return Response.json({id:'acct_test',charges_enabled:true});
 if(url.endsWith('/payment_methods/pm_test'))return Response.json({id:'pm_test',livemode:false,customer:'cus_test',type:'card'});
 return Response.json({error:{type,payment_intent:{...intent,status:'requires_payment_method',...patch}}},{status:402});
}});
assert.deepEqual(await declined(),{paymentIntentId:'pi_test',status:'requires_payment_method'});
assert.deepEqual(await declined({status:'requires_action'}),{paymentIntentId:'pi_test',status:'requires_action'});
for(const patch of [{livemode:true},{amount:1},{customer:'cus_other'},{metadata:{...intent.metadata,organization_id:'org_other'}},{status:'succeeded'}]){
 await assert.rejects(declined(patch));
}
await assert.rejects(declined({},'api_error'),/reconciliation/);
