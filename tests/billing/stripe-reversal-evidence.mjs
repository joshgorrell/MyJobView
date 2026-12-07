import test from "node:test";
import assert from 'node:assert/strict';
import {retrieveStripeRefundEvidence} from '../../supabase/functions/_shared/stripe-reversal-evidence.mjs';
const payment={provider_environment:'sandbox',payment_processor:'stripe',provider_merchant_account_id:'acct_test',stripe_payment_intent_id:'pi_test',amount:100};
const refund={id:'re_test',payment_intent:'pi_test',currency:'usd',status:'succeeded',amount:2500};
const run=(patch={},p=payment)=>retrieveStripeRefundEvidence({payment:p,refundId:'re_test',secret:'sk_test_fixture',fetcher:async(url,options)=>{assert.equal(options.method,'GET');return new Response(JSON.stringify(url.endsWith('/account')?{id:'acct_test',charges_enabled:true,payouts_enabled:true,capabilities:{card_payments:'active'}}:{...refund,...patch}));}});
assert.equal((await run()).amountCents,2500);
for(const patch of [{payment_intent:'pi_other'},{status:'pending'},{amount:10001},{currency:'eur'},{amount:-1}])await assert.rejects(run(patch));
await assert.rejects(run({}, {...payment,provider_environment:'production'}));

test('MJVPay invoice refund stays on the original account and verifies request metadata',async()=>{
 const {requestStripeInvoiceRefund}=await import('../../supabase/functions/_shared/stripe-reversal-evidence.mjs');
 const request='00000000-0000-0000-0000-000000000123';
 const payment={amount:25,payment_processor:'stripe',provider_environment:'sandbox',provider_merchant_account_id:'acct_dealer',stripe_payment_intent_id:'pi_invoice'};
 const refund={id:'re_invoice',payment_intent:'pi_invoice',status:'succeeded',amount:900,currency:'usd',livemode:false,metadata:{mjv_invoice_refund_request:request}};
 const intent={id:'pi_invoice',livemode:false,status:'succeeded',currency:'usd',amount_received:2500};
 let posts=0;
 const run=(original=intent,result=refund)=>requestStripeInvoiceRefund({payment,request,amount:900,secret:'sk_test_fixture',fetcher:async(url,init)=>{
   const path=new URL(url).pathname;
   if(init.method==='POST'){
     assert.equal(init.headers['Stripe-Account'],'acct_dealer');
     assert.equal(init.headers['Idempotency-Key'],'mjv-invoice-refund-'+request);
     assert.equal(init.body.get('metadata[mjv_invoice_refund_request]'),request);
     posts++;
   }
   return Response.json(path==='/v1/account'?{id:'acct_dealer',charges_enabled:true}:path.includes('/payment_intents/')?original:result);
 }});
 assert.equal((await run()).requestId,request);
 assert.equal(posts,1);
 await assert.rejects(run({...intent,livemode:true}),/requires review/);
 assert.equal(posts,1);
 assert.equal(await run(intent,{...refund,status:'pending'}),null);
 await assert.rejects(run(intent,{...refund,metadata:{}}),/evidence mismatch/);
});
