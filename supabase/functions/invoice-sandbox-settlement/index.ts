import {createClient} from 'npm:@supabase/supabase-js@2.57.4';
import {retrieveSandboxSettlement} from '../_shared/stripe-sandbox-checkout.mjs';
Deno.serve(async(req:Request)=>{
 const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
 const url=Deno.env.get('SUPABASE_URL'),service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),anon=Deno.env.get('SUPABASE_ANON_KEY');
 if(!url||url!==Deno.env.get('INVOICE_SANDBOX_PROJECT_URL')||Deno.env.get('INVOICE_SANDBOX_ENABLED')!=='true'||!service||!anon)return reply(503,{error:'sandbox_disabled'});
 if(req.method!=='POST')return reply(405,{error:'method_not_allowed'});
 const authorization=req.headers.get('authorization');if(!authorization?.startsWith('Bearer '))return reply(401,{error:'unauthorized'});
 try{
 const auth=createClient(url,anon,{auth:{persistSession:false},global:{headers:{Authorization:authorization}}});
 const {data:{user},error}=await auth.auth.getUser();if(error||!user)return reply(401,{error:'unauthorized'});
 const {data:p,error:pe}=await auth.from('profiles').select('organization_id,role').eq('id',user.id).maybeSingle();
 if(pe||!p?.organization_id||p.role!=='admin')return reply(403,{error:'admin_required'});
 const body=await req.json();if(typeof body?.attemptId!=='string')return reply(400,{error:'invalid_request'});
 const db=createClient(url,service,{auth:{persistSession:false}});
 const {data:a,error:ae}=await db.from('invoice_checkout_attempts').select('*').eq('id',body.attemptId).eq('organization_id',p.organization_id).maybeSingle();
 if(ae||!a)return reply(404,{error:'attempt_unavailable'});
 if(a.state==='verified')return reply(200,{status:'already_verified'});
 const {data:secret,error:se}=await db.rpc('read_sandbox_checkout_secret',{p_attempt:a.id,p_org:p.organization_id});
 if(se||!secret)return reply(409,{error:'merchant_unavailable'});
 const evidence=await retrieveSandboxSettlement({attempt:a,secret});
 const {data:id,error:re}=await db.rpc('record_sandbox_invoice_settlement',{p_org:p.organization_id,p_attempt:a.id,p_intent:evidence.paymentIntentId,p_details:evidence.details});
 if(re||!id)return reply(409,{error:'settlement_requires_review'});
 return reply(200,{status:'verified',paymentId:id});
 }catch{return reply(409,{error:'settlement_unavailable'});}
});
