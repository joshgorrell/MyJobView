import assert from 'node:assert/strict';
import {verifyStripeRecurringAuthorization} from '../../supabase/functions/_shared/stripe-recurring-authorization.mjs';
const args={secret:'sk_test_fixture',merchantAccountId:'acct_test',setupIntentId:'seti_test',customerId:'cus_test',organizationId:'org',contactId:'contact',consentReference:'consent1',maxAmountCents:10000};
const setup={id:'seti_test',livemode:false,status:'succeeded',usage:'off_session',customer:'cus_test',payment_method:'pm_test',metadata:{organization_id:'org',contact_id:'contact',consent_reference:'consent1',max_amount_cents:'10000'}};
const method={id:'pm_test',livemode:false,customer:'cus_test',type:'card'};
const run=(patch={},overrides={},methodPatch={})=>verifyStripeRecurringAuthorization({...args,...overrides,fetcher:async(url,options)=>{assert.equal(options.method,'GET');return new Response(JSON.stringify(url.endsWith('/account')?{id:'acct_test',charges_enabled:true}:url.endsWith('/payment_methods/pm_test')?{...method,...methodPatch}:{...setup,...patch}));}});
assert.equal((await run()).paymentMethodId,'pm_test');
for(const patch of [{livemode:true},{status:'requires_action'},{usage:'on_session'},{customer:'cus_other'},{metadata:{...setup.metadata,contact_id:'other'}},{metadata:{...setup.metadata,max_amount_cents:'1'}}])await assert.rejects(run(patch));
await assert.rejects(run({},{maxAmountCents:0}));

for(const patch of [{id:'pm_other'},{livemode:true},{customer:'cus_other'},{customer:null},{type:'us_bank_account'}]){
 await assert.rejects(run({},{},patch),/Payment method authorization mismatch/);
}
await assert.rejects(run({},{merchantAccountId:undefined}),/Merchant unavailable/);
