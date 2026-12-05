import {createClient} from 'npm:@supabase/supabase-js@2.57.4';
import {executeSandboxCheckout} from '../_shared/stripe-sandbox-checkout.mjs';
Deno.serve(async(req:Request)=>{
 const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
 // Explicit isolated-project allowlist; no production fallback.
 const url=Deno.env.get('SUPABASE_URL'), isolated=Deno.env.get('INVOICE_SANDBOX_PROJECT_URL'),origin=Deno.env.get('INVOICE_SANDBOX_PORTAL_ORIGIN');
 if(!url||url!==isolated||!origin||Deno.env.get('INVOICE_SANDBOX_ENABLED')!=='true')return reply(503,{error:'sandbox_disabled'});
 if(req.method!=='POST')return reply(405,{error:'method_not_allowed'});
 const authorization=req.headers.get('authorization'),anon=Deno.env.get('SUPABASE_ANON_KEY'),service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 if(!authorization?.startsWith('Bearer ')||!anon||!service)return reply(401,{error:'unauthorized'});
 try{
 const auth=createClient(url,anon,{auth:{persistSession:false},global:{headers:{Authorization:authorization}}});
 const {data:{user},error}=await auth.auth.getUser();
 if(error||!user)return reply(401,{error:'unauthorized'});
 const {data:profile,error:pe}=await auth.from('profiles').select('organization_id,contact_id').eq('id',user.id).maybeSingle();
 if(pe||!profile?.organization_id||!profile.contact_id)return reply(403,{error:'customer_required'});
 const body=await req.json();
 if(typeof body?.invoiceId!=='string'||!['card','ach'].includes(body.method))return reply(400,{error:'invalid_request'});
 const db=createClient(url,service,{auth:{persistSession:false}});
 const {data:a,error:ae}=await db.rpc('reserve_sandbox_invoice_checkout',{p_org:profile.organization_id,p_invoice:body.invoiceId,p_contact:profile.contact_id,p_method:body.method});
 if(ae||!a||a.connect_direct)return reply(409,{error:'checkout_unavailable'});
 if(a.state==='open'&&a.checkout_url)return reply(200,{url:a.checkout_url,attemptId:a.id});
 const {data:secret,error:se}=await db.rpc('read_sandbox_checkout_secret',{p_attempt:a.id,p_org:profile.organization_id});
 if(se||!secret)return reply(409,{error:'merchant_unavailable'});
 const result=await executeSandboxCheckout({attempt:a,secret,returnOrigin:origin,successUrl:origin+'/portal',cancelUrl:origin+'/portal'});
 const {error:be}=await db.rpc('bind_sandbox_checkout_session',{p_attempt:a.id,p_org:profile.organization_id,p_session:result.sessionId,p_url:result.url});
 if(be)return reply(409,{error:'session_binding_failed'});
 return reply(200,{url:result.url,attemptId:a.id});
 }catch{return reply(409,{error:'checkout_unavailable'});}
});
