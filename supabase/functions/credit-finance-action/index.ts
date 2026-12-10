import {requestStripeInvoiceRefund} from '../_shared/stripe-reversal-evidence.mjs';
import {requestStripeAdvanceRefund} from '../_shared/stripe-credit-reversal.mjs';
import {createClient} from 'npm:@supabase/supabase-js@2.57.4';
import {connectAccountFetch,mjvPaySandboxConfigured} from '../_shared/mjv-pay-direct.mjs';
Deno.serve(async req=>{
 const headers={'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS'};
 const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 const env=(name:string)=>Deno.env.get(name);
 if(req.method!=='POST')return reply(405,{error:'Method not allowed'});
 if(!mjvPaySandboxConfigured(env))return reply(503,{error:'Sandbox Finance actions disabled'});
 const token=req.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
 if(!token)return reply(401,{error:'Authentication required'});
 const db=createClient(env('SUPABASE_URL')!,env('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
 try{
 const {data:{user},error}=await db.auth.getUser(token);
 if(error||!user)return reply(401,{error:'Authentication required'});
 const {data:p}=await db.from('profiles').select('id,organization_id,role,is_active').eq('id',user.id).single();
 if(!p?.is_active||!['admin','finance'].includes(p.role))return reply(403,{error:'Finance access required'});
 const b=await req.json();
 if(b.action==='invoice_refund'){
   if(env('INVOICE_SANDBOX_REFUND_POSTING_ENABLED')!=='true'||!env('MJV_PAY_CONNECT_WEBHOOK_SECRET')?.startsWith('whsec_')) {
     return reply(503,{error:'Sandbox invoice refunds disabled'});
   }
   const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
   if(![b.invoiceId,b.id,b.request].every(value=>typeof value==='string'&&uuid.test(value))
      ||!Number.isSafeInteger(b.cents)||b.cents<1||b.cents>9999999999)return reply(400,{error:'Invalid invoice refund'});
   const {data:reservation,error}=await db.rpc('reserve_mjv_pay_invoice_refund',{
     p_org:p.organization_id,p_invoice:b.invoiceId,p_payment:b.id,p_actor:p.id,p_request:b.request,p_cents:b.cents});
   if(error)throw error;
   if(reservation.status!=='reserved')return reply(200,{status:reservation.status});
   const evidence=await requestStripeInvoiceRefund({payment:reservation.payment,request:b.request,amount:b.cents,
     secret:env('MJV_PAY_STRIPE_SANDBOX_SECRET'),fetcher:connectAccountFetch(reservation.payment.provider_merchant_account_id)});
   if(!evidence)return reply(200,{status:'pending'});
   const {error:postingError}=await db.rpc('reconcile_requested_mjv_pay_invoice_refund',{
     p_org:p.organization_id,p_merchant:reservation.payment.provider_merchant_account_id,
     p_intent:evidence.paymentIntentId,p_refund:evidence.refundId,p_cents:evidence.amountCents,p_request:evidence.requestId});
   if(postingError)throw postingError;
   return reply(200,{status:'confirmed'});
 }
 if(env('MJV_PAY_SANDBOX_CREDIT_FINANCE_ENABLED')!=='true')return reply(503,{error:'Sandbox Finance actions disabled'});

 if(!['issue','receive','apply','reverse','refund'].includes(b.action)||!/^[0-9a-f-]{36}$/i.test(b.id??''))return reply(400,{error:'Invalid action'});
 if(b.action==='refund'){
   const {data:reservation,error}=await db.rpc('reserve_sandbox_credit_refund',{
     p_org:p.organization_id,p_memo:b.id,p_actor:p.id,p_request:b.request??null,p_cents:b.cents??null});
   if(error)throw error;
   if(reservation.state!=='reserved')return reply(200,{status:reservation.state});
   const evidence=await requestStripeAdvanceRefund({receipt:reservation.receipt,request:b.request,amount:b.cents,
     secret:env('MJV_PAY_STRIPE_SANDBOX_SECRET')});
   if(!evidence)return reply(200,{status:'pending'});
   const {data:reversalId,error:reconcileError}=await db.rpc('reconcile_sandbox_requested_credit_refund',evidence);
   if(reconcileError)throw reconcileError;
   const {data:reversal,error:readError}=await db.from('customer_credit_provider_reversals')
     .select('ledger_entry_id').eq('organization_id',p.organization_id).eq('id',reversalId).single();
   if(readError)throw readError;
   return reply(200,{status:reversal?.ledger_entry_id?'confirmed':'review_required'});
 }
 const {data,error:rpcError}=await db.rpc('sandbox_credit_finance_action',{p_org:p.organization_id,p_actor:p.id,p_action:b.action,p_id:b.id,p_revision:b.revision??null,p_method:b.method??null,p_date:b.date??null,p_reference:b.reference??null,p_cents:b.cents??null,p_request:b.request??null});
 if(rpcError)return reply(409,{error:'Finance action rejected'});
 return reply(200,{entryId:data});
 }catch{return reply(409,{error:'Finance action requires review'});}
});
