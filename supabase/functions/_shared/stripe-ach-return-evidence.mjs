import {verifyStripeMerchant} from './stripe-invoice-adapter.mjs';
// Only final lost ACH disputes are eligible; pending disputes remain review-only.
export async function retrieveStripeAchReturn({payment,disputeId,secret,allowInactive=false,fetcher=fetch}){
 if(payment.payment_processor!=='stripe'||payment.provider_environment!=='sandbox'||payment.payment_method!=='ach'||!/^dp_[A-Za-z0-9]+$/.test(disputeId)||!/^pi_[A-Za-z0-9]+$/.test(payment.stripe_payment_intent_id)||!/^acct_[A-Za-z0-9]+$/.test(payment.provider_merchant_account_id))throw Error('Invalid ACH return reference');
 await verifyStripeMerchant({secret,environment:'sandbox',expectedMerchantAccountId:payment.provider_merchant_account_id,allowInactive,fetcher});
 const get=async(path)=>{const r=await fetcher('https://api.stripe.com/v1/'+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret}});if(!r.ok)throw Error('Return evidence unavailable');return r.json();};
 const d=await get('disputes/'+disputeId);
 if(d.id!==disputeId||d.status!=='lost'||d.currency!=='usd'||d.payment_intent!==payment.stripe_payment_intent_id||!/^ch_[A-Za-z0-9]+$/.test(d.charge)||!Number.isSafeInteger(d.amount)||d.amount<=0||d.amount>Math.round(Number(payment.amount)*100))throw Error('ACH return requires review');
 const c=await get('charges/'+d.charge);
 if(c.id!==d.charge||c.payment_intent!==d.payment_intent||c.livemode!==false||c.currency!=='usd'||c.payment_method_details?.type!=='us_bank_account'||c.disputed!==true||c.amount!==Math.round(Number(payment.amount)*100))throw Error('ACH charge mismatch');
 return {disputeId:d.id,paymentIntentId:d.payment_intent,chargeId:c.id,amountCents:d.amount,currency:'usd'};
}
