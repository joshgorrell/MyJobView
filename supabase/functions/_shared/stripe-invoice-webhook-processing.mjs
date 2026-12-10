import {retrieveSandboxSettlement} from './stripe-sandbox-checkout.mjs';
import {retrieveStripeRefundEvidence} from './stripe-reversal-evidence.mjs';
import {retrieveStripeAchReturn} from './stripe-ach-return-evidence.mjs';

export async function processStripeInvoiceEvent({
  db, binding, event, normalized, refundSecret, checkoutSecret,
  connectDirect = false, postReversals = false, fetcher = fetch,
}) {
 const reply = status => new Response(null, { status });
 if(!normalized)return reply(204);
 const {error:ie}=await db.from('stripe_invoice_event_inbox').upsert({organization_id:binding.organization_id,merchant_account_id:binding.merchant_account_id,event_id:normalized.eventId,kind:normalized.kind,payment_intent_id:normalized.intentId,session_id:normalized.sessionId},{onConflict:'organization_id,merchant_account_id,event_id',ignoreDuplicates:true});
 if(ie)return reply(503);
 // Only successful individual refunds are recorded; charge-level summaries and disputes remain review-only.
 if(normalized.kind==='refund_review'&&event.data?.object?.object==='refund'&&normalized.intentId){
  const refund=event.data.object;
  if(refund.status!=='succeeded')return reply(204);
  try{
   const {data:payment,error:pe}=await db.from('payments').select('amount,payment_processor,provider_environment,provider_merchant_account_id,stripe_payment_intent_id').eq('organization_id',binding.organization_id).eq('provider_merchant_account_id',binding.merchant_account_id).eq('provider_environment','sandbox').eq('payment_processor','stripe').eq('stripe_payment_intent_id',normalized.intentId).maybeSingle();
   if(pe||!payment)return reply(503);
   const secret = await refundSecret(normalized.intentId);
   if (!secret) return reply(503);
   const evidence=await retrieveStripeRefundEvidence({payment,refundId:refund.id,secret,allowInactive:connectDirect,fetcher});
   const args={p_org:binding.organization_id,p_merchant:binding.merchant_account_id,p_intent:evidence.paymentIntentId,p_refund:evidence.refundId,p_cents:evidence.amountCents};
   if(evidence.requestId){
    if(!connectDirect||!postReversals)return reply(503);
    const {error}=await db.rpc('reconcile_requested_mjv_pay_invoice_refund',{...args,p_request:evidence.requestId});
    return reply(error?503:204);
   }
   const {error:re}=await db.rpc(postReversals?'reconcile_sandbox_stripe_refund':'record_sandbox_stripe_refund_evidence',args);
   return reply(re?503:204);
  }catch{return reply(503);}
 }
 if(normalized.kind==='dispute_review'&&event.type==='charge.dispute.closed'&&event.data?.object?.status==='lost'&&normalized.intentId){
 try{
 const {data:payment,error:pe}=await db.from('payments').select('amount,payment_method,payment_processor,provider_environment,provider_merchant_account_id,stripe_payment_intent_id').eq('organization_id',binding.organization_id).eq('provider_merchant_account_id',binding.merchant_account_id).eq('provider_environment','sandbox').eq('payment_processor','stripe').eq('stripe_payment_intent_id',normalized.intentId).maybeSingle();
 if(pe)return reply(503);
 if (!payment) return reply(connectDirect ? 503 : 204);
 if (payment.payment_method !== 'ach') return reply(204);
 const secret = await refundSecret(normalized.intentId);
 if (!secret) return reply(503);
 const evidence=await retrieveStripeAchReturn({payment,disputeId:event.data.object.id,secret,allowInactive:connectDirect,fetcher});
 const {error:re}=await db.rpc(postReversals?'reconcile_sandbox_stripe_ach_return':'record_sandbox_stripe_ach_return',{p_org:binding.organization_id,p_merchant:binding.merchant_account_id,p_intent:evidence.paymentIntentId,p_dispute:evidence.disputeId,p_charge:evidence.chargeId,p_cents:evidence.amountCents});
 return reply(re?503:204);
 }catch{return reply(503);}
 }
 if(normalized.kind!=='settlement'||!normalized.sessionId)return reply(204);
 const {data:a,error:ae}=await db.from('invoice_checkout_attempts').select('*').eq('organization_id',binding.organization_id).eq('merchant_account_id',binding.merchant_account_id).eq('connect_direct',connectDirect).eq('session_id',normalized.sessionId).maybeSingle();
 if(ae)return reply(503);
 if(event.data?.object?.payment_status!=='paid')return reply(204);
 if (!a) return reply(connectDirect ? 503 : 204);
 if (a.state === 'verified') return reply(204);
 try{
 const secret = await checkoutSecret(a.id);
 if (!secret) return reply(503);
 const evidence=await retrieveSandboxSettlement({attempt:a,secret,allowInactive:connectDirect,fetcher});
 const {error:re}=await db.rpc('record_sandbox_invoice_settlement',{p_org:binding.organization_id,p_attempt:a.id,p_intent:evidence.paymentIntentId,p_details:evidence.details});
 return reply(re?503:204);
 }catch{return reply(503);}
}
