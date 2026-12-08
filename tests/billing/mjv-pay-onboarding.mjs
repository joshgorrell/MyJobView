import test from 'node:test';
import assert from 'node:assert/strict';
import {createOnboardingLink} from '../../supabase/functions/_shared/mjv-pay-onboarding.mjs';
const args={secret:'sk_test_example',accountId:'acct_example',returnUrl:'https://example.com/return',refreshUrl:'https://example.com/refresh'};
const valid={object:'account_link',url:'https://connect.stripe.com/setup/c/example',expires_at:Math.floor(Date.now()/1000)+300};
test('creates hosted link for bound account without enabling payments',async()=>{
 const result=await createOnboardingLink({...args,fetcher:async(url,opts)=>{
 assert.equal(url,'https://api.stripe.com/v1/account_links');
 assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error');
 assert.equal(opts.headers.Authorization,'Bearer sk_test_example');
 assert.deepEqual(Object.fromEntries(opts.body),{account:args.accountId,type:'account_onboarding',return_url:args.returnUrl,refresh_url:args.refreshUrl});
 return {ok:true,json:async()=>valid};
 }});
 assert.deepEqual(result,{url:valid.url,expires_at:valid.expires_at,enabled:false});
});
test('invalid input never reaches Stripe',async()=>{
 for(const patch of [{secret:'sk_live_example'},{accountId:'../bad'},{returnUrl:'http://example.com'},{refreshUrl:'https://other.example.com'},{returnUrl:'https://user@example.com'}]){
 await assert.rejects(createOnboardingLink({...args,...patch,fetcher:()=>assert.fail('network')}));
 }
});
test('rejects expired, spoofed and malformed provider links',async()=>{
 for(const patch of [{expires_at:1},{url:'https://connect.stripe.com.evil.example/'},{object:'account'},{url:'https://user@connect.stripe.com/'}]){
 await assert.rejects(createOnboardingLink({...args,fetcher:async()=>({ok:true,json:async()=>({...valid,...patch})})}));
 }
 await assert.rejects(createOnboardingLink({...args,fetcher:async()=>({ok:false})}));
});

import { isMyJobViewOrigin, resolveDealerOrigin } from '../../supabase/functions/_shared/mjv-pay-onboarding.mjs';

test('only the signed-in dealer or shared portal is accepted after preflight', () => {
  for (const subdomain of ['elife', 'summit-av']) {
    const origin = 'https://' + subdomain + '.myjobview.com';
    assert.equal(isMyJobViewOrigin(origin), true);
    assert.equal(resolveDealerOrigin(origin, subdomain), origin);
    assert.equal(resolveDealerOrigin(null, subdomain), origin);
    assert.equal(resolveDealerOrigin('https://other.myjobview.com', subdomain), null);
  }
  assert.equal(resolveDealerOrigin('https://myjobview.com', null), 'https://myjobview.com');
  assert.equal(resolveDealerOrigin(null, null), 'https://myjobview.com');
  for (const origin of ['null', 'http://elife.myjobview.com', 'https://elife.myjobview.com:444', 'https://elife.myjobview.com.evil.test', 'https://elife.myjobview.com/portal']) {
    assert.equal(isMyJobViewOrigin(origin), false);
    assert.equal(resolveDealerOrigin(origin, 'elife'), null);
  }
});
