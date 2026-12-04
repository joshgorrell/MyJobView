import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { readConnectAccount, createConnectOnboardingLink, createSandboxConnectAccount } from '../_shared/mjv-pay-connect.mjs';
Deno.serve(async (req: Request) => {
 const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
 if(req.method!=='POST')return reply(405,{error:'method_not_allowed'});
 const authorization=req.headers.get('authorization');
 if(!authorization?.startsWith('Bearer '))return reply(401,{error:'unauthorized'});
 const url=Deno.env.get('SUPABASE_URL'),anon=Deno.env.get('SUPABASE_ANON_KEY'),service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),secret=Deno.env.get('MJV_PAY_STRIPE_SANDBOX_SECRET');
 if(!url||!anon||!service||!secret)return reply(503,{error:'not_configured'});
 try{
 const auth=createClient(url,anon,{auth:{persistSession:false},global:{headers:{Authorization:authorization}}});
 const {data:{user},error:ae}=await auth.auth.getUser();
 if(ae||!user)return reply(401,{error:'unauthorized'});
 const {data:profile,error:pe}=await auth.from('profiles').select('organization_id,role').eq('id',user.id).maybeSingle();
 if(pe||!profile?.organization_id||profile.role!=='admin')return reply(403,{error:'admin_required'});
 const db=createClient(url,service,{auth:{persistSession:false}});
 const {data:binding,error:be}=await db.from('mjv_pay_connect_accounts').select('stripe_account_id').eq('organization_id',profile.organization_id).maybeSingle();
 if(be)return reply(503,{error:'binding_unavailable'});
 const action=new URL(req.url).searchParams.get('action');
 const startOnboarding=action==='start_onboarding';
 const returnUrl=Deno.env.get('MJV_PAY_CONNECT_RETURN_URL'),refreshUrl=Deno.env.get('MJV_PAY_CONNECT_REFRESH_URL');
 if((startOnboarding||action==='onboard')&&
  (url!==Deno.env.get('MJV_PAY_CONNECT_SANDBOX_PROJECT_URL')||!returnUrl||!refreshUrl))return reply(503,{error:'sandbox_onboarding_unavailable'});
 let stripeAccountId=binding?.stripe_account_id;
 if(action==='provision'||(startOnboarding&&!stripeAccountId)){
  if(url!==Deno.env.get('MJV_PAY_CONNECT_SANDBOX_PROJECT_URL'))return reply(503,{error:'sandbox_onboarding_unavailable'});
  if(binding)return reply(200,{connected:true,enabled:false});
  const organizationId=profile.organization_id;
  const {error:reserveError}=await db.from('mjv_pay_connect_provisioning').upsert({organization_id:organizationId},{onConflict:'organization_id',ignoreDuplicates:true});
  if(reserveError)return reply(503,{error:'provisioning_unavailable'});
  const {data:reservation,error:readError}=await db.from('mjv_pay_connect_provisioning').select('created_at').eq('organization_id',organizationId).single();
  const age=Date.now()-Date.parse(reservation?.created_at??'');
  if(readError||!Number.isFinite(age)||age<0||age>=23*3600000)return reply(409,{error:'provisioning_requires_review'});
  stripeAccountId=await createSandboxConnectAccount({secret,organizationId});
  const {error:insertError}=await db.from('mjv_pay_connect_accounts').upsert({organization_id:organizationId,stripe_account_id:stripeAccountId},{onConflict:'organization_id',ignoreDuplicates:true});
  if(insertError)return reply(409,{error:'binding_unavailable'});
  const {data:linked,error:linkError}=await db.from('mjv_pay_connect_accounts').select('stripe_account_id').eq('organization_id',organizationId).single();
  if(linkError||linked?.stripe_account_id!==stripeAccountId)return reply(409,{error:'binding_changed'});
  if(!startOnboarding)return reply(200,{connected:true,enabled:false});
 }
 if(!stripeAccountId)return reply(200,{connected:false,enabled:false});
 if((startOnboarding||action==='onboard')&&returnUrl&&refreshUrl){
  return reply(200,await createConnectOnboardingLink({secret,accountId:stripeAccountId,returnUrl,refreshUrl}));
 }
 const state=await readConnectAccount({secret,accountId:stripeAccountId});
 const {data:updated,error:ue}=await db.from('mjv_pay_connect_accounts').update({...state,checked_at:new Date().toISOString()}).eq('organization_id',profile.organization_id).eq('stripe_account_id',stripeAccountId).select('organization_id').maybeSingle();
 if(ue||!updated)return reply(409,{error:'binding_changed'});
 return reply(200,{connected:true,enabled:false,...state});
 }catch{return reply(503,{error:'verification_unavailable'});}
});
