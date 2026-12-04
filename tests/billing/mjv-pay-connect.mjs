import test from 'node:test';
import assert from 'node:assert/strict';
import {readConnectAccount} from '../../supabase/functions/_shared/mjv-pay-connect.mjs';
const secret='sk_test_example',accountId='acct_example';
test('reads only the bound account and returns allowlisted capabilities',async()=>{
 const result=await readConnectAccount({secret,accountId,fetcher:async(url,opts)=>{
 assert.equal(url,'https://api.stripe.com/v1/accounts/acct_example');
 assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');
 assert.equal(opts.headers.Authorization,'Bearer '+secret);
 return {ok:true,json:async()=>({id:accountId,object:'account',charges_enabled:true,payouts_enabled:false,details_submitted:true,capabilities:{card_payments:'active',us_bank_account_ach_payments:'pending'},external_accounts:{secret:'private'}})};
 }});
 assert.deepEqual(result,{stripe_account_id:accountId,environment:'sandbox',charges_enabled:true,payouts_enabled:false,card_active:true,ach_active:false,details_submitted:true});
});
test('rejects live keys and malformed account IDs before network access',async()=>{
 const fetcher=()=>assert.fail('network must not be called');
 await assert.rejects(readConnectAccount({secret:'sk_live_example',accountId,fetcher}));
 await assert.rejects(readConnectAccount({secret,accountId:'../account',fetcher}));
});
test('rejects mismatched account and failed verification',async()=>{
 await assert.rejects(readConnectAccount({secret,accountId,fetcher:async()=>({ok:true,json:async()=>({id:'acct_other',object:'account'})})}));
 await assert.rejects(readConnectAccount({secret,accountId,fetcher:async()=>({ok:false})}));
});

import { createConnectOnboardingLink } from '../../supabase/functions/_shared/mjv-pay-connect.mjs';
const onboarding={secret:'sk_test_fixture',accountId:'acct_test',returnUrl:'https://example.test/done',refreshUrl:'https://example.test/retry'};
function mockOnboarding(patch={}) {
 const requests=[];
 const fetcher=async(url,options)=>{
  requests.push(options.method);
  if(options.method==='GET')return Response.json({id:'acct_test',object:'account'});
  assert.equal(url,'https://api.stripe.com/v1/account_links');
  assert.equal(options.body.get('account'),'acct_test');
  assert.equal(options.body.get('type'),'account_onboarding');
  assert.equal(options.body.get('return_url'),onboarding.returnUrl);
  assert.equal(options.body.get('refresh_url'),onboarding.refreshUrl);
  return Response.json({object:'account_link',url:'https://connect.stripe.com/setup/test',expires_at:Math.floor(Date.now()/1000)+300,...patch});
 };
 return {fetcher,requests};
}
const happy=mockOnboarding();
assert.equal((await createConnectOnboardingLink({...onboarding,fetcher:happy.fetcher})).url,'https://connect.stripe.com/setup/test');
assert.deepEqual(happy.requests,['GET','POST']);
for(const patch of [{url:'https://example.test/setup'},{expires_at:0}]){
 await assert.rejects(createConnectOnboardingLink({...onboarding,fetcher:mockOnboarding(patch).fetcher}),/Invalid onboarding link/);
}
const refused=mockOnboarding();
await assert.rejects(createConnectOnboardingLink({...onboarding,secret:'sk_live_fixture',fetcher:refused.fetcher}));
await assert.rejects(createConnectOnboardingLink({...onboarding,refreshUrl:'https://other.test/retry',fetcher:refused.fetcher}));
assert.deepEqual(refused.requests,[]);

import {createSandboxConnectAccount} from '../../supabase/functions/_shared/mjv-pay-connect.mjs';
const dealer='00000000-0000-0000-0000-000000000001';
const calls=[];
const provision={secret:'sk_test_fixture',organizationId:dealer,fetcher:async(url,options)=>{
 assert.equal(url,'https://api.stripe.com/v1/accounts');
 assert.equal(options.method,'POST');
 assert.equal(options.body.get('controller[fees][payer]'),'account');
 calls.push(options.headers['Idempotency-Key']);
 return Response.json({object:'account',id:'acct_test',metadata:{mjv_organization_id:dealer}});
}};
assert.equal(await createSandboxConnectAccount(provision),'acct_test');
assert.equal(await createSandboxConnectAccount(provision),'acct_test');
await assert.rejects(createSandboxConnectAccount({...provision,secret:'sk_live_fixture'}));
assert.deepEqual(calls,Array(2).fill('mjv-connect-sandbox-v1-'+dealer));
await assert.rejects(createSandboxConnectAccount({...provision,fetcher:async()=>Response.json({object:'account',id:'acct_test',metadata:{mjv_organization_id:'other'}})}),/Invalid sandbox account/);

import {readFileSync} from 'node:fs';
const endpoint=readFileSync(new URL('../../supabase/functions/mjv-pay-connect-status/index.ts',import.meta.url),'utf8');
assert.match(endpoint,/action==='provision'\|\|\(startOnboarding&&!stripeAccountId\)/);
assert.match(endpoint,/if\(linkError\|\|linked\?\.stripe_account_id!==stripeAccountId\)return reply\(409/);
assert.match(endpoint,/createConnectOnboardingLink\(\{secret,accountId:stripeAccountId,returnUrl,refreshUrl\}\)/);
