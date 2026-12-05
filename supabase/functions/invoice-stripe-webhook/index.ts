import {createClient} from 'npm:@supabase/supabase-js@2.57.4';
import {authenticateStripeInvoiceWebhook} from '../_shared/stripe-invoice-events.mjs';
import { processStripeInvoiceEvent } from '../_shared/stripe-invoice-webhook-processing.mjs';
Deno.serve(async(req:Request)=>{
 const reply=(status:number)=>new Response(null,{status});
 const url=Deno.env.get('SUPABASE_URL'),service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 if(!url||url!==Deno.env.get('INVOICE_SANDBOX_PROJECT_URL')||Deno.env.get('INVOICE_SANDBOX_ENABLED')!=='true'||!service)return reply(503);
 if(req.method!=='POST')return reply(405);
 const endpoint=new URL(req.url).searchParams.get('endpoint');
 if(!endpoint||!/^[0-9a-f-]{36}$/i.test(endpoint))return reply(400);
 const db=createClient(url,service,{auth:{persistSession:false}});
 const {data,error}=await db.rpc('read_stripe_invoice_webhook',{p_endpoint:endpoint}).maybeSingle();
 if(error||!data)return reply(404);
 const binding = data as { organization_id: string; merchant_account_id: string; signing_secret: string };
 let event,normalized;
 try{
 const {data:previous,error:prevError}=await db.rpc('read_previous_stripe_invoice_webhook',{p_endpoint:endpoint});
 if(prevError)return reply(503);
 ({event,normalized}=await authenticateStripeInvoiceWebhook(req,{...binding,previous_signing_secret:previous}));
 }catch{return reply(400);}
 return processStripeInvoiceEvent({
  db, binding, event, normalized,
  postReversals: Deno.env.get('INVOICE_SANDBOX_REFUND_POSTING_ENABLED') === 'true',
  refundSecret: async (intentId: string) => {
   const { data, error } = await db.rpc('read_sandbox_refund_secret', {
    p_org: binding.organization_id, p_merchant: binding.merchant_account_id, p_intent: intentId,
   });
   return error ? null : data;
  },
  checkoutSecret: async (attemptId: string) => {
   const { data, error } = await db.rpc('read_sandbox_checkout_secret', {
    p_attempt: attemptId, p_org: binding.organization_id,
   });
   return error ? null : data;
  },
 });
});
