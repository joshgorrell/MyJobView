import {verifyStripeMerchant} from './stripe-invoice-adapter.mjs';
export async function verifyStripeRecurringAuthorization({secret,merchantAccountId,setupIntentId,customerId,organizationId,contactId,consentReference,maxAmountCents,fetcher=fetch}){
 if(!/^seti_[A-Za-z0-9]+$/.test(setupIntentId)||!/^cus_[A-Za-z0-9]+$/.test(customerId)||!organizationId||!contactId||typeof consentReference!=='string'||!consentReference.trim()||consentReference.length>200||!Number.isSafeInteger(maxAmountCents)||maxAmountCents<=0)throw Error('Invalid authorization');
 if(typeof merchantAccountId!=='string'||!/^acct_[A-Za-z0-9]+$/.test(merchantAccountId))throw Error('Merchant unavailable');
 await verifyStripeMerchant({secret,environment:'sandbox',expectedMerchantAccountId:merchantAccountId,fetcher});
 const response=await fetcher('https://api.stripe.com/v1/setup_intents/'+setupIntentId,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret}});
 if(!response.ok)throw Error('Setup intent unavailable');
 const s=await response.json();
 if(s.id!==setupIntentId||s.livemode!==false||s.status!=='succeeded'||s.usage!=='off_session'||s.customer!==customerId||!/^pm_[A-Za-z0-9]+$/.test(s.payment_method)||s.metadata?.organization_id!==organizationId||s.metadata?.contact_id!==contactId||s.metadata?.consent_reference!==consentReference||s.metadata?.max_amount_cents!==String(maxAmountCents))throw Error('Setup authorization mismatch');
 await verifySandboxRecurringCard({secret,customerId,paymentMethodId:s.payment_method,fetcher});
 return {organizationId,contactId,merchantAccountId,setupIntentId,customerId,paymentMethodId:s.payment_method,consentReference,maxAmountCents};
}

export async function verifySandboxRecurringCard({secret,customerId,paymentMethodId,fetcher}){
 const methodResponse=await fetcher('https://api.stripe.com/v1/payment_methods/'+paymentMethodId,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret}});
 if(!methodResponse.ok)throw Error('Payment method unavailable');
 const method=await methodResponse.json();
 if(method.id!==paymentMethodId||method.livemode!==false||method.customer!==customerId||method.type!=='card')throw Error('Payment method authorization mismatch');
}
