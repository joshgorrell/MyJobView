const sharedOrigin = 'https://myjobview.com';
const dealerSubdomain = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;

export function isMyJobViewOrigin(origin) {
  if (typeof origin !== 'string') return false;
  if (origin === sharedOrigin) return true;
  const match = /^https:\/\/([a-z0-9-]+)\.myjobview\.com$/.exec(origin);
  return !!match && dealerSubdomain.test(match[1]) && !match[1].includes('--');
}

export function resolveDealerOrigin(origin, subdomain) {
  const dealerOrigin = typeof subdomain === 'string'
    && dealerSubdomain.test(subdomain) && !subdomain.includes('--')
    ? 'https://' + subdomain + '.myjobview.com'
    : null;
  if (origin === null) return dealerOrigin ?? sharedOrigin;
  return origin === sharedOrigin || origin === dealerOrigin ? origin : null;
}

export function buildDealerOnboardingCallbacks(origin, subdomain) {
  if (!isMyJobViewOrigin(origin) || !resolveDealerOrigin(origin, subdomain)) return null;

  return ['return', 'refresh'].map(marker => {
    const url = new URL('/settings/integrations', origin);
    url.searchParams.set('settingsTab', 'integrations');
    url.searchParams.set('integration', 'payment_processor');
    url.searchParams.set('mjvPay', marker);
    return url.href;
  });
}

export function validateOnboardingCallbacks(returnUrl, refreshUrl) {
 for(const value of [returnUrl,refreshUrl]){
  const u=new URL(value);
  if(u.protocol!=='https:'||u.username||u.password||u.hash) throw new Error('Invalid callback');
 }
 if(new URL(returnUrl).origin!==new URL(refreshUrl).origin) throw new Error('Callback origin mismatch');
}

// Only pre-bound sandbox accounts; never accept browser-provided callback URLs.
export async function createOnboardingLink({secret,accountId,returnUrl,refreshUrl,fetcher=fetch}) {
 if(typeof secret!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(secret)) throw new Error('Sandbox credential required');
 if(typeof accountId!=='string'||!/^acct_[A-Za-z0-9]+$/.test(accountId)) throw new Error('Invalid account');
 validateOnboardingCallbacks(returnUrl, refreshUrl);
 const response=await fetcher('https://api.stripe.com/v1/account_links',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({account:accountId,type:'account_onboarding',return_url:returnUrl,refresh_url:refreshUrl})});
 if(!response.ok) throw new Error('Onboarding unavailable');
 const link=await response.json();
 const u=new URL(link.url);
 if(link.object!=='account_link'||u.origin!=='https://connect.stripe.com'||u.username||u.password||!Number.isSafeInteger(link.expires_at)||link.expires_at<=Date.now()/1000) throw new Error('Invalid onboarding link');
 return {url:u.href,expires_at:link.expires_at,enabled:false};
}
