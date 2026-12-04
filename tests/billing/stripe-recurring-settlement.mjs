import assert from 'node:assert/strict';
import {retrieveRecurringSettlement,RecurringSettlementPendingError} from '../../supabase/functions/_shared/stripe-recurring-settlement.mjs';
const attempt={id:'a1',invoice_id:'i1',organization_id:'o1',authorization_id:'c1',merchant_account_id:'acct_test',amount_cents:5000,execution_state:'submitted',payment_intent_id:'pi_test'};
const authorization={id:'c1',organization_id:'o1',merchant_account_id:'acct_test',stripe_customer_id:'cus_test',payment_method_id:'pm_test'};
const intent={id:'pi_test',livemode:false,status:'succeeded',amount:5000,amount_received:5000,currency:'usd',customer:'cus_test',payment_method:'pm_test',latest_charge:'ch_test',metadata:{attempt_id:'a1',invoice_id:'i1',organization_id:'o1',authorization_id:'c1'}};
const charge={id:'ch_test',payment_intent:'pi_test',customer:'cus_test',payment_method:'pm_test',livemode:false,paid:true,captured:true,disputed:false,refunded:false,amount_refunded:0,amount:5000,amount_captured:5000,currency:'usd',payment_method_details:{type:'card'}};
const run=(p={},c={})=>retrieveRecurringSettlement({attempt,authorization,secret:'sk_test_fixture',fetcher:async(url,opts)=>{assert.equal(opts.method,'GET');return new Response(JSON.stringify(url.endsWith('/account')?{id:'acct_test',charges_enabled:true}:url.includes('/payment_intents/')?{...intent,...p}:{...charge,...c}));}});
assert.equal((await run()).method,'credit_card');
assert.equal((await run({},{payment_method_details:{type:'us_bank_account'}})).method,'ach');
for(const p of [{amount_received:4999},{customer:'cus_other'},{livemode:true}])await assert.rejects(run(p));
for(const c of [{disputed:true},{amount_refunded:1},{captured:false},{payment_intent:'pi_other'},{customer:'cus_other'},{payment_method:'pm_other'},{payment_method:undefined}])await assert.rejects(run({},c));

await assert.rejects(run({status:'processing',amount_received:0,latest_charge:null}),RecurringSettlementPendingError);
await assert.rejects(run({status:'processing',customer:'cus_other'}),/Settlement requires review/);
await assert.rejects(run({status:'requires_action'}),/Settlement requires review/);
