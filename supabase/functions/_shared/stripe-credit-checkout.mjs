import {verifyStripeAdvance} from './stripe-credit-advance.mjs';
// Internal sandbox orchestration; caller supplies a trusted merchant secret and
// a private attempt loaded from the database, never browser-provided amounts.
export async function createStripeAdvanceIntent({attempt,secret,fetcher=fetch,bind,method='card'}) {
 if(attempt?.processor!=='stripe'||!/^acct_[A-Za-z0-9]+$/.test(attempt.account_ref)||!/^sk_test_/.test(secret||'')||!attempt.id||!attempt.organization_id||typeof bind!=='function')throw new Error('Invalid advance checkout');
 const principal=Number(attempt.principal_cents),fee=Number(attempt.fee_cents);
 if(!Number.isSafeInteger(principal)||principal<=0||!Number.isSafeInteger(fee)||fee<0||!Number.isSafeInteger(principal+fee)||principal+fee>99999999)throw new Error('Invalid advance checkout amount');
 if(!['card','ach'].includes(method))throw new Error('Invalid advance payment method');
 const body=new URLSearchParams({amount:String(principal+fee),currency:'usd','payment_method_types[0]':method==='ach'?'us_bank_account':'card','metadata[credit_checkout_attempt_id]':attempt.id,'metadata[organization_id]':attempt.organization_id});
 const headers={Authorization:'Bearer '+secret,'Stripe-Account':attempt.account_ref,'Idempotency-Key':'mjv-credit-'+attempt.id,'Content-Type':'application/x-www-form-urlencoded'};
 const response=attempt.payment_ref?await fetcher('https://api.stripe.com/v1/payment_intents/'+encodeURIComponent(attempt.payment_ref),{headers}):await fetcher('https://api.stripe.com/v1/payment_intents',{method:'POST',headers,body});
 if(!response.ok)throw new Error('Advance checkout provider unavailable');
 const p=await response.json();
 if(!/^pi_[A-Za-z0-9]+$/.test(p.id)||p.livemode!==false||p.amount!==principal+fee||p.currency!=='usd'||p.metadata?.credit_checkout_attempt_id!==attempt.id||p.metadata?.organization_id!==attempt.organization_id||(attempt.payment_ref&&p.id!==attempt.payment_ref)||!Array.isArray(p.payment_method_types)||p.payment_method_types.length!==1||p.payment_method_types[0]!== (method==='ach'?'us_bank_account':'card')||!['requires_payment_method','requires_confirmation','requires_action'].includes(p.status)||typeof p.client_secret!=='string'||!p.client_secret.startsWith(p.id+'_secret_'))throw new Error('Advance checkout evidence mismatch');
 await bind({p_org:attempt.organization_id,p_attempt:attempt.id,p_payment:p.id});
 return {paymentIntentId:p.id,clientSecret:p.client_secret};
}
export async function settleStripeAdvanceEvent({event,loadAttempt,resolveSecret,settle,fetcher=fetch}) {
 // Only invoke after signature verification; event is a routing hint, not evidence.
 if(event?.livemode!==false||event.type!=='payment_intent.succeeded')return {ignored:true};
 const p=event.data?.object;
 if(!/^acct_[A-Za-z0-9]+$/.test(event.account||'')||!/^pi_[A-Za-z0-9]+$/.test(p?.id||'')||!p.metadata?.credit_checkout_attempt_id)return {ignored:true};
 const attempt=await loadAttempt(p.metadata.credit_checkout_attempt_id,event.account,p.id);
 if(!attempt||attempt.account_ref!==event.account||attempt.payment_ref!==p.id||attempt.id!==p.metadata.credit_checkout_attempt_id||attempt.organization_id!==p.metadata.organization_id)throw new Error('Advance event binding mismatch');
 const secret=await resolveSecret(attempt);
 const args=await verifyStripeAdvance({attempt,secret,fetcher});
 return {entryId:await settle(args)};
}

export async function cancelStripeAdvance({attempt,secret,fetcher=fetch,release}) {
 if(attempt?.processor!=='stripe'||!/^acct_[A-Za-z0-9]+$/.test(attempt.account_ref)||!/^pi_[A-Za-z0-9]+$/.test(attempt.payment_ref)||!/^sk_test_/.test(secret||''))throw Error('Invalid advance cancellation');
 const response=await fetcher('https://api.stripe.com/v1/payment_intents/'+encodeURIComponent(attempt.payment_ref)+'/cancel',{method:'POST',headers:{Authorization:'Bearer '+secret,'Stripe-Account':attempt.account_ref,'Idempotency-Key':'mjv-credit-cancel-'+attempt.id}});
 if(!response.ok)throw Error('Advance cancellation requires review');
 const p=await response.json();
 if(p.id!==attempt.payment_ref||p.livemode!==false||p.status!=='canceled'||p.amount_received!==0||p.metadata?.credit_checkout_attempt_id!==attempt.id||p.metadata?.organization_id!==attempt.organization_id)throw Error('Advance cancellation evidence mismatch');
 await release({p_org:attempt.organization_id,p_attempt:attempt.id,p_account:attempt.account_ref,p_payment:p.id});
 return {cancelled:true};
}
