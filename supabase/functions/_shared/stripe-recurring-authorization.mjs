import {verifyStripeMerchant} from './stripe-invoice-adapter.mjs';
export async function verifyStripeRecurringAuthorization({secret,merchantAccountId,setupIntentId,customerId,organizationId,contactId,consentReference,maxAmountCents,paymentType='card',fetcher=fetch}){
 if(!/^seti_[A-Za-z0-9]+$/.test(setupIntentId)||!/^cus_[A-Za-z0-9]+$/.test(customerId)||!organizationId||!contactId||typeof consentReference!=='string'||!consentReference.trim()||consentReference.length>200||!Number.isSafeInteger(maxAmountCents)||maxAmountCents<=0)throw Error('Invalid authorization');
 if(!['card','ach'].includes(paymentType))throw Error('Invalid payment method type');
 if(typeof merchantAccountId!=='string'||!/^acct_[A-Za-z0-9]+$/.test(merchantAccountId))throw Error('Merchant unavailable');
 await verifyStripeMerchant({secret,environment:'sandbox',expectedMerchantAccountId:merchantAccountId,fetcher});
 const response=await fetcher('https://api.stripe.com/v1/setup_intents/'+setupIntentId,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret}});
 if(!response.ok)throw Error('Setup intent unavailable');
 const s=await response.json();
 if(s.id!==setupIntentId||s.livemode!==false||s.status!=='succeeded'||s.usage!=='off_session'||s.customer!==customerId||!/^pm_[A-Za-z0-9]+$/.test(s.payment_method)||s.metadata?.organization_id!==organizationId||s.metadata?.contact_id!==contactId||s.metadata?.consent_reference!==consentReference||s.metadata?.max_amount_cents!==String(maxAmountCents))throw Error('Setup authorization mismatch');
 if(paymentType==='ach' && (s.metadata?.payment_type!=='ach'||s.payment_method_types?.length!==1||s.payment_method_types[0]!=='us_bank_account'))throw Error('Bank setup authorization mismatch');
 if(paymentType==='card' && s.metadata?.payment_type==='ach')throw Error('Card setup authorization mismatch');
 const paymentMethod=await verifySandboxRecurringMethod({secret,customerId,paymentMethodId:s.payment_method,paymentType,mandateId:s.mandate,fetcher});
 return {organizationId,contactId,merchantAccountId,setupIntentId,customerId,paymentMethodId:s.payment_method,consentReference,maxAmountCents,
  ...(paymentType==='ach'?{mandateId:s.mandate,bank:summarizeRecurringBank(paymentMethod)}:{})};

}

export async function verifySandboxRecurringMethod({secret,customerId,paymentMethodId,paymentType='card',mandateId,fetcher}){
 if(!['card','ach'].includes(paymentType))throw Error('Invalid payment method type');
 if(paymentType==='ach'&&!/^mandate_[A-Za-z0-9]+$/.test(mandateId))throw Error('Bank mandate unavailable');
 const providerType=paymentType==='ach'?'us_bank_account':'card';
 const methodResponse=await fetcher('https://api.stripe.com/v1/payment_methods/'+paymentMethodId,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret}});
 if(!methodResponse.ok)throw Error('Payment method unavailable');
 const method=await methodResponse.json();
 if(method.id!==paymentMethodId||method.livemode!==false||method.customer!==customerId||method.type!==providerType)throw Error('Payment method authorization mismatch');
 if(paymentType==='ach'){
  const response=await fetcher('https://api.stripe.com/v1/mandates/'+mandateId,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret}});
  if(!response.ok)throw Error('Bank mandate unavailable');
  const mandate=await response.json();
  if(mandate.id!==mandateId||mandate.livemode!==false||mandate.payment_method!==paymentMethodId||
      mandate.status!=='active'||mandate.type!=='multi_use'||mandate.payment_method_details?.type!==providerType)throw Error('Bank mandate authorization mismatch');
 }
 return method;
}

export function summarizeRecurringBank(method){
 const bank=method.us_bank_account;
 if(!bank||!/^\d{4}$/.test(bank.last4??''))return null;
 return {name:typeof bank.bank_name==='string'?bank.bank_name:null,last4:bank.last4};
}
