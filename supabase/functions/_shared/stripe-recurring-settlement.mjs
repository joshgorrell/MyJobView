import {verifyStripeMerchant,stripePaymentDetails} from './stripe-invoice-adapter.mjs';
export class RecurringSettlementPendingError extends Error {
 constructor(){super('Recurring payment is still processing');}
}
export class RecurringSettlementFailedError extends Error {
 constructor(status){super('Recurring payment failed');this.status=status;}
}
export async function retrieveRecurringSettlement({attempt:a,authorization:c,secret,allowInactive=false,fetcher=fetch}){
 if(a.execution_state!=='submitted'||!/^pi_[A-Za-z0-9]+$/.test(a.payment_intent_id)||a.authorization_id!==c.id||a.organization_id!==c.organization_id||a.merchant_account_id!==c.merchant_account_id)throw Error('Settlement requires review');
 await verifyStripeMerchant({secret,environment:'sandbox',expectedMerchantAccountId:a.merchant_account_id,allowInactive,fetcher});
 async function get(path){const r=await fetcher('https://api.stripe.com/v1/'+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret}});if(!r.ok)throw Error('Settlement unavailable');return r.json();}
 const p=await get('payment_intents/'+a.payment_intent_id),amount=Number(a.amount_cents);
 const failed=a.connect_direct===true && c.payment_type==='ach' && ['requires_payment_method','canceled'].includes(p.status);
 const methodMatches=p.payment_method===c.payment_method_id || (failed && p.payment_method===null);
 if(p.id!==a.payment_intent_id||p.livemode!==false||p.amount!==amount||p.currency!=='usd'||p.customer!==c.stripe_customer_id||!methodMatches||p.metadata?.attempt_id!==a.id||p.metadata?.authorization_id!==c.id||p.metadata?.organization_id!==a.organization_id||p.metadata?.invoice_id!==a.invoice_id)throw Error('Settlement requires review');
 if(failed)throw new RecurringSettlementFailedError(p.status);
 if(p.status==='processing')throw new RecurringSettlementPendingError();
 if(p.status!=='succeeded'||p.amount_received!==amount||!/^ch_[A-Za-z0-9]+$/.test(p.latest_charge))throw Error('Settlement requires review');
 const ch=await get('charges/'+p.latest_charge),method=ch.payment_method_details?.type;
 if(ch.id!==p.latest_charge||ch.payment_intent!==p.id||ch.customer!==c.stripe_customer_id||ch.payment_method!==c.payment_method_id||ch.livemode!==false||ch.paid!==true||ch.captured!==true||ch.disputed!==false||ch.refunded!==false||ch.amount_refunded!==0||ch.amount!==amount||ch.amount_captured!==amount||ch.currency!=='usd'||!['card','us_bank_account'].includes(method)||(a.connect_direct===true&&method!==(c.payment_type==='ach'?'us_bank_account':'card')))throw Error('Settlement requires review');
 return {paymentIntentId:p.id,method:method==='card'?'credit_card':'ach',details:stripePaymentDetails(ch)};
}
