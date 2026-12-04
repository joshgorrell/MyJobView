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
