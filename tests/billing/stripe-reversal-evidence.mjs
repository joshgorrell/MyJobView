import assert from 'node:assert/strict';
import {retrieveStripeRefundEvidence} from '../../supabase/functions/_shared/stripe-reversal-evidence.mjs';
const payment={provider_environment:'sandbox',payment_processor:'stripe',provider_merchant_account_id:'acct_test',stripe_payment_intent_id:'pi_test',amount:100};
const refund={id:'re_test',payment_intent:'pi_test',currency:'usd',status:'succeeded',amount:2500};
const run=(patch={},p=payment)=>retrieveStripeRefundEvidence({payment:p,refundId:'re_test',secret:'sk_test_fixture',fetcher:async(url,options)=>{assert.equal(options.method,'GET');return new Response(JSON.stringify(url.endsWith('/account')?{id:'acct_test',charges_enabled:true,payouts_enabled:true,capabilities:{card_payments:'active'}}:{...refund,...patch}));}});
assert.equal((await run()).amountCents,2500);
for(const patch of [{payment_intent:'pi_other'},{status:'pending'},{amount:10001},{currency:'eur'},{amount:-1}])await assert.rejects(run(patch));
await assert.rejects(run({}, {...payment,provider_environment:'production'}));
