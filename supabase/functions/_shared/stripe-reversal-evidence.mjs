import {submitStripeSandboxRefund} from './stripe-credit-reversal.mjs';
import {verifyStripeMerchant} from './stripe-invoice-adapter.mjs';
// Read-only evidence for reconciliation; never initiates refunds or changes ledger balances.
export async function retrieveStripeRefundEvidence({payment,refundId,secret,allowInactive=false,fetcher=fetch}){
 if(payment.provider_environment!=='sandbox'||payment.payment_processor!=='stripe'||!/^re_[A-Za-z0-9]+$/.test(refundId)||!/^pi_[A-Za-z0-9]+$/.test(payment.stripe_payment_intent_id))throw Error('Invalid refund reference');
 await verifyStripeMerchant({secret,environment:'sandbox',expectedMerchantAccountId:payment.provider_merchant_account_id,allowInactive,fetcher});
 const response=await fetcher('https://api.stripe.com/v1/refunds/'+refundId,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret}});
 if(!response.ok)throw Error('Refund unavailable');
 const r=await response.json();
 if((allowInactive && r.livemode!==false)||r.id!==refundId||r.payment_intent!==payment.stripe_payment_intent_id||r.currency!=='usd'||r.status!=='succeeded'||!Number.isSafeInteger(r.amount)||r.amount<=0||r.amount>Math.round(Number(payment.amount)*100))throw Error('Refund requires review');
 const requestId=r.metadata?.mjv_invoice_refund_request;
 if(requestId!==undefined&&!/^[\da-f-]{36}$/i.test(requestId))throw Error('Invalid invoice refund reference');
 return {refundId:r.id,paymentIntentId:r.payment_intent,amountCents:r.amount,currency:r.currency,...(requestId?{requestId}:{})};
}

export async function requestStripeInvoiceRefund({payment,request,amount,secret,fetcher=fetch}){
 if(payment.provider_environment!=='sandbox'||payment.payment_processor!=='stripe')throw Error('Invalid invoice refund');
 const refundId=await submitStripeSandboxRefund({account:payment.provider_merchant_account_id,intentId:payment.stripe_payment_intent_id,
   principal:Math.round(Number(payment.amount)*100),request,amount,secret,metadataKey:'mjv_invoice_refund_request',fetcher});
 if(!refundId)return null;
 const evidence=await retrieveStripeRefundEvidence({payment,refundId,secret,allowInactive:true,fetcher});
 if(evidence.requestId!==request||evidence.amountCents!==amount)throw Error('Refund evidence mismatch');
 return evidence;
}
