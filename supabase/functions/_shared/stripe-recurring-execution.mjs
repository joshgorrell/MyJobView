import {verifyStripeMerchant} from './stripe-invoice-adapter.mjs';
import {verifySandboxRecurringMethod} from './stripe-recurring-authorization.mjs';
export async function executeSandboxRecurringCharge({attempt,authorization,secret,now=Date.now(),fetcher=fetch}){
 const a=attempt,c=authorization;
 const age=now-Date.parse(a?.created_at);
 const amount=Number(a?.amount_cents);
 if(!a||!c||!Number.isFinite(age)||age<0||age>=23*3600000||!Number.isSafeInteger(amount)||amount<=0||amount>Number(c.max_amount_cents)||c.revoked_at||a.authorization_id!==c.id||a.organization_id!==c.organization_id||a.merchant_account_id!==c.merchant_account_id||!/^cus_[A-Za-z0-9]+$/.test(c.stripe_customer_id)||!/^pm_[A-Za-z0-9]+$/.test(c.payment_method_id)||![a.id,a.invoice_id,a.organization_id].every(v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v)))throw Error('Recurring reservation requires review');
 if(typeof a.merchant_account_id!=='string'||!/^acct_[A-Za-z0-9]+$/.test(a.merchant_account_id))throw Error('Merchant unavailable');
 await verifyStripeMerchant({secret,environment:'sandbox',expectedMerchantAccountId:a.merchant_account_id,fetcher});
 const paymentType=c.payment_type??'card';
 await verifySandboxRecurringMethod({secret,customerId:c.stripe_customer_id,paymentMethodId:c.payment_method_id,
  paymentType,mandateId:c.stripe_mandate_id,fetcher});
 const body=new URLSearchParams({amount:String(amount),currency:'usd',customer:c.stripe_customer_id,payment_method:c.payment_method_id,off_session:'true',confirm:'true','metadata[attempt_id]':a.id,'metadata[organization_id]':a.organization_id,'metadata[invoice_id]':a.invoice_id,'metadata[authorization_id]':c.id});
 if(paymentType==='ach'){
  body.set('payment_method_types[0]','us_bank_account');
  body.set('mandate',c.stripe_mandate_id);
 }
 const response=await fetcher('https://api.stripe.com/v1/payment_intents',{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+secret,'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':'mjv-recurring-'+a.id},body});
 // Stripe can return a bound PaymentIntent in a card_error response.
 // Never treat transport failures or an unbound error as a definitive decline.
 if(!response.ok && response.status!==402)throw Error('Recurring charge requires reconciliation');
 const payload=await response.json();
 const p=response.ok?payload:payload?.error?.payment_intent;
 if(!response.ok && (payload?.error?.type!=='card_error'||!p||!['requires_action','requires_payment_method','canceled'].includes(p.status)))throw Error('Recurring charge requires reconciliation');
 if(!/^pi_[A-Za-z0-9]+$/.test(p.id)||p.livemode!==false||p.amount!==amount||p.currency!=='usd'||p.customer!==c.stripe_customer_id||p.payment_method!==c.payment_method_id||p.metadata?.attempt_id!==a.id||p.metadata?.organization_id!==a.organization_id||p.metadata?.invoice_id!==a.invoice_id||p.metadata?.authorization_id!==c.id)throw Error('Recurring response mismatch');
 return {paymentIntentId:p.id,status:['succeeded','processing','requires_action','requires_payment_method','canceled'].includes(p.status)?p.status:'review'};
}
