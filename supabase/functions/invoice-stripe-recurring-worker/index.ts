import {createClient} from 'npm:@supabase/supabase-js@2.57.4';
import {executeSandboxRecurringCharge} from '../_shared/stripe-recurring-execution.mjs';
import {retrieveRecurringSettlement,RecurringSettlementPendingError} from '../_shared/stripe-recurring-settlement.mjs';
Deno.serve(async(req:Request)=>{
 const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
 const url=Deno.env.get('SUPABASE_URL'),service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 if(!url||!service||url!==Deno.env.get('INVOICE_SANDBOX_PROJECT_URL')||Deno.env.get('INVOICE_SANDBOX_ENABLED')!=='true'||Deno.env.get('INVOICE_SANDBOX_RECURRING_ENABLED')!=='true')return reply(503,{error:'sandbox_disabled'});
 if(req.method!=='POST')return reply(405,{error:'method_not_allowed'});
 if(req.headers.get('authorization')!=='Bearer '+service)return reply(401,{error:'unauthorized'});
 const db=createClient(url,service,{auth:{persistSession:false}});
 try{
 const body=await req.json();
 if(![body?.organizationId,body?.attemptId].every(v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))||!['execute','settle'].includes(body.action))return reply(400,{error:'invalid_request'});
 const args={p_org:body.organizationId,p_attempt:body.attemptId};
 const rpc=async(name:string,params:Record<string,unknown>)=>{const {data,error}=await db.rpc(name,params);if(error)throw Error('reconciliation_required');return data;};
 if(body.action==='execute'){
 if(await rpc('claim_sandbox_stripe_recurring',args)!==true)return reply(409,{error:'already_claimed'});
 const context=await rpc('read_sandbox_recurring_context',args);
 if(!context||context.attempt.execution_state!=='claimed')return reply(409,{error:'review_required'});
 const result=await executeSandboxRecurringCharge(context);
 await rpc('bind_sandbox_stripe_recurring_result',{...args,p_intent:result.paymentIntentId,p_status:result.status});
 return reply(200,{status:result.status});
 }
 const settledPaymentId=await rpc('read_sandbox_recurring_settlement_receipt',args);
 if(settledPaymentId)return reply(200,{paymentId:settledPaymentId});
 const context=await rpc('read_sandbox_recurring_context',args);
 if(!context||context.attempt.execution_state!=='submitted')return reply(409,{error:'review_required'});
 const evidence=await retrieveRecurringSettlement(context);
 const paymentId=await rpc('record_sandbox_recurring_settlement',{...args,p_intent:evidence.paymentIntentId,p_method:evidence.method,p_details:evidence.details});
 return reply(200,{paymentId});
 }catch(error){
 if(error instanceof RecurringSettlementPendingError)return reply(202,{status:'processing'});
 return reply(409,{error:'reconciliation_required'});}
});
