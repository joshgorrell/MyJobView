// Platform credentials remain server-only; this integration is sandbox-only.
export async function readConnectAccount({secret,accountId,fetcher=fetch}) {
 if(typeof secret!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(secret)) throw new Error('Sandbox platform credential required');
 if(typeof accountId!=='string'||!/^acct_[A-Za-z0-9]+$/.test(accountId)) throw new Error('Invalid connected account');
 const response=await fetcher('https://api.stripe.com/v1/accounts/'+accountId,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret}});
 if(!response.ok) throw new Error('Connected account verification failed');
 const account=await response.json();
 if(account?.id!==accountId || account.object!=='account') throw new Error('Connected account mismatch');
 return {stripe_account_id:accountId,environment:'sandbox',charges_enabled:account.charges_enabled===true,payouts_enabled:account.payouts_enabled===true,card_active:account.capabilities?.card_payments==='active',ach_active:account.capabilities?.us_bank_account_ach_payments==='active',details_submitted:account.details_submitted===true};
}

/** Create a hosted link for the server-selected account and configured redirects. */
export async function createConnectOnboardingLink({secret,accountId,returnUrl,refreshUrl,fetcher=fetch}) {
 const redirects=[returnUrl,refreshUrl].map(value=>new URL(value));
 if(redirects.some(url=>url.protocol!=='https:'||url.username||url.password)||redirects[0].origin!==redirects[1].origin) {
  throw new Error('Invalid onboarding redirects');
 }
 await readConnectAccount({secret,accountId,fetcher});
 const body=new URLSearchParams({account:accountId,type:'account_onboarding',return_url:returnUrl,refresh_url:refreshUrl});
 const response=await fetcher('https://api.stripe.com/v1/account_links',{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
  headers:{Authorization:'Bearer '+secret,'Content-Type':'application/x-www-form-urlencoded'},body
 });
 if(!response.ok)throw new Error('Onboarding link unavailable');
 const link=await response.json();
 if(link?.object!=='account_link'||typeof link.url!=='string'||!Number.isSafeInteger(link.expires_at)||link.expires_at<=Date.now()/1000)throw new Error('Invalid onboarding link');
 const url=new URL(link.url);
 if(url.origin!=='https://connect.stripe.com'||url.username||url.password)throw new Error('Invalid onboarding link');
 return {url:url.href,expiresAt:link.expires_at};
}

export async function createSandboxConnectAccount({secret,organizationId,fetcher=fetch}) {
 if(typeof secret!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(secret))throw new Error('Sandbox platform credential required');
 if(typeof organizationId!=='string'||!(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i).test(organizationId))throw new Error('Invalid organization');
 const body=new URLSearchParams({
  country:'US','controller[fees][payer]':'account','controller[losses][payments]':'stripe',
  'controller[stripe_dashboard][type]':'full','controller[requirement_collection]':'stripe',
  'metadata[mjv_organization_id]':organizationId
 });
 const response=await fetcher('https://api.stripe.com/v1/accounts',{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
  headers:{Authorization:'Bearer '+secret,'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':'mjv-connect-sandbox-v1-'+organizationId},body
 });
 if(!response.ok)throw new Error('Sandbox account creation failed');
 const account=await response.json();
 if(account?.object!=='account'||typeof account.id!=='string'||!/^acct_[A-Za-z0-9]+$/.test(account.id)
    ||account.metadata?.mjv_organization_id!==organizationId)throw new Error('Invalid sandbox account');
 return account.id;
}
