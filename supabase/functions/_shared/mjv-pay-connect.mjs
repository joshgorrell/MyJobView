import { createOnboardingLink, validateOnboardingCallbacks } from './mjv-pay-onboarding.mjs';

// Platform credentials remain server-only; this integration is sandbox-only.
export async function readConnectAccount({secret,accountId,fetcher=fetch,includeOnboardingDetails=false}) {
 if(typeof secret!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(secret)) throw new Error('Sandbox platform credential required');
 if(typeof accountId!=='string'||!/^acct_[A-Za-z0-9]+$/.test(accountId)) throw new Error('Invalid connected account');
 const read = async (version) => {
  const headers = {Authorization:'Bearer '+secret};
  if (version) headers['Stripe-Version'] = version;
  const response = await fetcher('https://api.stripe.com/v1/accounts/'+accountId,{
   method:'GET',redirect:'error',signal:AbortSignal.timeout(5000),headers,
  });
  if (!response.ok) throw new Error('Connected account verification failed');
  const account = await response.json();
  if (account?.id !== accountId || account.object !== 'account') throw new Error('Connected account mismatch');
  return account;
 };
 const hasRequirements = ({requirements}) =>
  Array.isArray(requirements?.currently_due) && Array.isArray(requirements?.past_due);
 let account = await read();
 if (account.details_submitted === true && account.charges_enabled === true && account.payouts_enabled === true
   && !hasRequirements(account) && !account.requirements?.disabled_reason &&
   !account.requirements?.currently_due?.length && !account.requirements?.past_due?.length &&
   !account.requirements?.pending_verification?.length) {
  // Retry incomplete account metadata against a known Accounts v1 response version.
  try { account = await read('2026-09-30.endive'); } catch { /* Activation remains blocked. */ }
 }
 const requirements = account.requirements;
 return {
  ...(includeOnboardingDetails ? {
   requirements_unavailable: !hasRequirements(account) && !requirements?.disabled_reason
    && !requirements?.currently_due?.length && !requirements?.past_due?.length
    && !requirements?.pending_verification?.length,
   identity_document_due: [requirements?.currently_due, requirements?.past_due].some(fields =>
    Array.isArray(fields) && fields.some(field => typeof field === 'string' && /(?:^|\.)verification\.document(?:\.|$)/.test(field))),
  } : {}),
  stripe_account_id: accountId,
  environment: 'sandbox',
  charges_enabled: account.charges_enabled === true,
  payouts_enabled: account.payouts_enabled === true,
  card_active: account.capabilities?.card_payments === 'active',
  ach_active: account.capabilities?.us_bank_account_ach_payments === 'active',
  details_submitted: account.details_submitted === true,
  requirements_due: requirements?.disabled_reason === 'requirements.past_due'
    || !Array.isArray(requirements?.currently_due) || !Array.isArray(requirements?.past_due)
    || requirements.currently_due.length > 0 || requirements.past_due.length > 0,
  verification_pending: requirements?.disabled_reason === 'requirements.pending_verification'
    || (Array.isArray(requirements?.pending_verification) && requirements.pending_verification.length > 0),
  restricted: !requirements || (Boolean(requirements.disabled_reason)
    && !['requirements.past_due', 'requirements.pending_verification'].includes(requirements.disabled_reason)),
 };
}

export async function createConnectOnboardingLink(options) {
 validateOnboardingCallbacks(options.returnUrl, options.refreshUrl);
 await readConnectAccount(options);
 const link = await createOnboardingLink(options);
 return { url: link.url, expiresAt: link.expires_at };
}

export async function readSandboxPlatformId({ secret, fetcher = fetch }) {
 if (!/^sk_test_[A-Za-z0-9_]+$/.test(secret)) throw new Error('Sandbox platform credential required');
 const response = await fetcher('https://api.stripe.com/v1/account', {
  method: 'GET', redirect: 'error', signal: AbortSignal.timeout(10000),
  headers: { Authorization: 'Bearer ' + secret },
 });
 if (!response.ok) throw new Error('Sandbox platform unavailable');
 const account = await response.json();
 if (account.object !== 'account' || !/^acct_[A-Za-z0-9]+$/.test(account.id)) {
  throw new Error('Invalid sandbox platform');
 }
 return account.id;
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

 // Verify the account model separately from payment capability. Never infer commercial revenue share.
export function stripeManagedAccountModel(account) {
 const controller=account?.controller;
 if(!controller)return 'unverified';
 return controller.fees?.payer==='account' && controller.losses?.payments==='stripe'
  && controller.stripe_dashboard?.type==='full' && controller.requirement_collection==='stripe'
  ? 'stripe_managed' : 'different';
}
export async function readStripeManagedAccountModel({secret,accountId,fetcher=fetch}){
 if(!/^sk_test_[A-Za-z0-9_]+$/.test(secret)||!/^acct_[A-Za-z0-9]+$/.test(accountId))throw Error('Invalid sandbox account');
 const response=await fetcher('https://api.stripe.com/v1/accounts/'+accountId,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret}});
 if(!response.ok)throw Error('Account model unavailable');
 const account=await response.json();
 if(account.object!=='account'||account.id!==accountId)throw Error('Account mismatch');
 return stripeManagedAccountModel(account);
}
