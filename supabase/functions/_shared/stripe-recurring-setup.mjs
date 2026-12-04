import {verifyStripeMerchant} from './stripe-invoice-adapter.mjs';
export async function createRecurringSetup({secret,merchantAccountId,organizationId,contactId,consentReference,maxAmountCents,fetcher=fetch}){
 if(![organizationId,contactId,consentReference].every(v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v))||!Number.isSafeInteger(maxAmountCents)||maxAmountCents<=0||maxAmountCents>9999999999)throw Error('Invalid consent');
 if(typeof merchantAccountId!=='string'||!/^acct_[A-Za-z0-9]+$/.test(merchantAccountId))throw Error('Merchant unavailable');
 await verifyStripeMerchant({secret,environment:'sandbox',expectedMerchantAccountId:merchantAccountId,fetcher});
 const metadata={'metadata[organization_id]':organizationId,'metadata[contact_id]':contactId};
 async function post(path,body,key){const r=await fetcher('https://api.stripe.com/v1/'+path,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret,'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':key},body:new URLSearchParams(body)});if(!r.ok)throw Error('Setup unavailable');return r.json();}
 const customer=await post('customers',metadata,'mjv-setup-customer-'+consentReference);
 if(!/^cus_[A-Za-z0-9]+$/.test(customer.id)||customer.livemode!==false||customer.metadata?.organization_id!==organizationId||customer.metadata?.contact_id!==contactId)throw Error('Customer mismatch');
 const setup=await post('setup_intents',{...metadata,'metadata[consent_reference]':consentReference,'metadata[max_amount_cents]':String(maxAmountCents),customer:customer.id,usage:'off_session','payment_method_types[0]':'card'},'mjv-setup-intent-'+consentReference);
 if(!/^seti_[A-Za-z0-9]+$/.test(setup.id)||setup.livemode!==false||setup.customer!==customer.id||setup.usage!=='off_session'||setup.metadata?.consent_reference!==consentReference||setup.metadata?.organization_id!==organizationId||setup.metadata?.contact_id!==contactId||setup.metadata?.max_amount_cents!==String(maxAmountCents)||typeof setup.client_secret!=='string'||!setup.client_secret.startsWith(setup.id+'_secret_'))throw Error('Setup mismatch');
 return {customerId:customer.id,setupIntentId:setup.id,clientSecret:setup.client_secret,consentReference,maxAmountCents};
}

/** Scope a retry to the same dealer, customer, merchant and user action. */
export async function recurringSetupRetryReference({organizationId,contactId,merchantAccountId,requestId}) {
 const scope=JSON.stringify([organizationId,contactId,merchantAccountId,requestId.toLowerCase()]);
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(scope));
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}
