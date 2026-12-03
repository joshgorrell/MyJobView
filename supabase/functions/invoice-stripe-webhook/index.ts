import {createClient} from 'npm:@supabase/supabase-js@2.57.4';
import {verifyStripeInvoiceEvent,classifyStripeInvoiceEvent} from '../_shared/stripe-invoice-events.mjs';
import {retrieveSandboxSettlement} from '../_shared/stripe-sandbox-checkout.mjs';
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
 event=await verifyStripeInvoiceEvent({raw:await req.text(),signature:req.headers.get('stripe-signature'),secret:binding.signing_secret});
 if(event.account&&event.account!==binding.merchant_account_id)return reply(400);
 normalized=classifyStripeInvoiceEvent(event);
 }catch{return reply(400);}
 if(!normalized)return reply(204);
 const {error:ie}=await db.from('stripe_invoice_event_inbox').upsert({organization_id:binding.organization_id,merchant_account_id:binding.merchant_account_id,event_id:normalized.eventId,kind:normalized.kind,payment_intent_id:normalized.intentId,session_id:normalized.sessionId},{onConflict:'organization_id,merchant_account_id,event_id',ignoreDuplicates:true});
 if(ie)return reply(503);
 // Refunds and returns remain review-only until reversal accounting is implemented.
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
