import assert from 'node:assert/strict';
import {createRecurringSetup} from '../../supabase/functions/_shared/stripe-recurring-setup.mjs';
const args={secret:'sk_test_fixture',merchantAccountId:'acct_test',organizationId:'org',contactId:'contact',consentReference:'consent1',maxAmountCents:5000};
const metadata={organization_id:'org',contact_id:'contact'};
const keys=[];
const run=(overrides={},patch={})=>createRecurringSetup({...args,fetcher:async(url,opts)=>{
 if(url.endsWith('/account'))return new Response(JSON.stringify({id:'acct_test',charges_enabled:true}));
 keys.push(opts.headers['Idempotency-Key']);
 if(url.endsWith('/customers'))return new Response(JSON.stringify({id:'cus_test',livemode:false,metadata}));
 assert.equal(opts.body.get('usage'),'off_session');assert.equal(opts.body.get('metadata[max_amount_cents]'),'5000');
 return new Response(JSON.stringify({id:'seti_test',livemode:false,customer:'cus_test',usage:'off_session',client_secret:'seti_test_secret_fixture',metadata:{...metadata,consent_reference:'consent1',max_amount_cents:'5000'},...patch}));
 },...overrides});
assert.equal((await run()).setupIntentId,'seti_test');
await run();assert.deepEqual(keys,['mjv-setup-customer-consent1','mjv-setup-intent-consent1','mjv-setup-customer-consent1','mjv-setup-intent-consent1']);
await assert.rejects(run({secret:'sk_live_fixture'}));await assert.rejects(run({maxAmountCents:0}));await assert.rejects(run({}, {customer:'cus_other'}));await assert.rejects(run({}, {livemode:true}));

for (const merchantAccountId of [undefined, '', 'acct_bad-id']) {
 await assert.rejects(run({merchantAccountId,fetcher:async()=>assert.fail('Unexpected provider request')}),/Merchant unavailable/);
}
await assert.rejects(run({merchantAccountId:'acct_other'}),/merchant account mismatch/);

import {recurringSetupRetryReference} from '../../supabase/functions/_shared/stripe-recurring-setup.mjs';
const retry={organizationId:'org',contactId:'contact',merchantAccountId:'acct_test',requestId:'a1234567-1234-4234-8234-123456789abc'};
const reference=await recurringSetupRetryReference(retry);
assert.equal(await recurringSetupRetryReference({...retry,requestId:retry.requestId.toUpperCase()}),reference);
for(const patch of [{organizationId:'other'},{contactId:'other'},{merchantAccountId:'acct_other'},{requestId:'b'+retry.requestId.slice(1)}]){
 assert.notEqual(await recurringSetupRetryReference({...retry,...patch}),reference);
}
