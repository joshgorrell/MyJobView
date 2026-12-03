import {createClient} from 'npm:@supabase/supabase-js@2.57.4';
import {authenticateStripeInvoiceWebhook} from '../_shared/stripe-invoice-events.mjs';
import {retrieveSandboxSettlement} from '../_shared/stripe-sandbox-checkout.mjs';
import {retrieveStripeRefundEvidence} from '../_shared/stripe-reversal-evidence.mjs';
import {retrieveStripeAchReturn} from '../_shared/stripe-ach-return-evidence.mjs';
Deno.serve(async(req:Request)=>{
 const reply=(status:number)=>new Response(null,{status});
 const url=Deno.env.get('SUPABASE_URL'),service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 if(!url||url!==Deno.env.get('INVOICE_SANDBOX_PROJECT_URL')||Deno.env.get('INVOICE_SANDBOX_ENABLED')!=='true'||!service)return reply(503);
 if(req.method!=='POST')return reply(405);
 const endpoint=new URL(req.url).searchParams.get('endpoint');
 if(!endpoint||!/^[0-9a-f-]{36}$/i.test(endpoint))return reply(400);
 const db=createClient(url,service,{auth:{persistSession:false}});
 const {data:binding,error}=await db.rpc('read_stripe_invoice_webhook',{p_endpoint:endpoint}).maybeSingle();
 if(error||!binding)return reply(404);
 let event,normalized;
 try{
 const {data:previous,error:prevError}=await db.rpc('read_previous_stripe_invoice_webhook',{p_endpoint:endpoint});
 if(prevError)return reply(503);
 ({event,normalized}=await authenticateStripeInvoiceWebhook(req,{...binding,previous_signing_secret:previous}));
 }catch{return reply(400);}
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
   const {data:secret,error:se}=await db.rpc('read_sandbox_refund_secret',{p_org:binding.organization_id,p_merchant:binding.merchant_account_id,p_intent:normalized.intentId});
   if(se||!secret)return reply(503);
   const evidence=await retrieveStripeRefundEvidence({payment,refundId:refund.id,secret});
   const {error:re}=await db.rpc(Deno.env.get('INVOICE_SANDBOX_REFUND_POSTING_ENABLED')==='true'?'reconcile_sandbox_stripe_refund':'record_sandbox_stripe_refund_evidence',{p_org:binding.organization_id,p_merchant:binding.merchant_account_id,p_intent:evidence.paymentIntentId,p_refund:evidence.refundId,p_cents:evidence.amountCents});
   return reply(re?503:204);
  }catch{return reply(503);}
 }
 if(normalized.kind==='dispute_review'&&event.type==='charge.dispute.closed'&&event.data?.object?.status==='lost'&&normalized.intentId){
 try{
 const {data:payment,error:pe}=await db.from('payments').select('amount,payment_method,payment_processor,provider_environment,provider_merchant_account_id,stripe_payment_intent_id').eq('organization_id',binding.organization_id).eq('provider_merchant_account_id',binding.merchant_account_id).eq('provider_environment','sandbox').eq('payment_processor','stripe').eq('stripe_payment_intent_id',normalized.intentId).maybeSingle();
 if(pe)return reply(503);
 if(!payment||payment.payment_method!=='ach')return reply(204);
 const {data:secret,error:se}=await db.rpc('read_sandbox_refund_secret',{p_org:binding.organization_id,p_merchant:binding.merchant_account_id,p_intent:normalized.intentId});
 if(se||!secret)return reply(503);
 const evidence=await retrieveStripeAchReturn({payment,disputeId:event.data.object.id,secret});
 const {error:re}=await db.rpc(Deno.env.get('INVOICE_SANDBOX_REFUND_POSTING_ENABLED')==='true'?'reconcile_sandbox_stripe_ach_return':'record_sandbox_stripe_ach_return',{p_org:binding.organization_id,p_merchant:binding.merchant_account_id,p_intent:evidence.paymentIntentId,p_dispute:evidence.disputeId,p_charge:evidence.chargeId,p_cents:evidence.amountCents});
 return reply(re?503:204);
 }catch{return reply(503);}
 }
 if(normalized.kind!=='settlement'||!normalized.sessionId)return reply(204);
 const {data:a,error:ae}=await db.from('invoice_checkout_attempts').select('*').eq('organization_id',binding.organization_id).eq('merchant_account_id',binding.merchant_account_id).eq('session_id',normalized.sessionId).maybeSingle();
 if(ae)return reply(503);
 if(!a||a.state==='verified')return reply(204);
 if(event.data?.object?.payment_status!=='paid')return reply(204);
 try{
 const {data:secret,error:se}=await db.rpc('read_sandbox_checkout_secret',{p_attempt:a.id,p_org:binding.organization_id});
 if(se||!secret)return reply(503);
 const evidence=await retrieveSandboxSettlement({attempt:a,secret});
 const {error:re}=await db.rpc('record_sandbox_invoice_settlement',{p_org:binding.organization_id,p_attempt:a.id,p_intent:evidence.paymentIntentId,p_details:evidence.details});
 return reply(re?503:204);
 }catch{return reply(503);}
});
