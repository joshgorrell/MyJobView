import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { readConnectAccount, createConnectOnboardingLink } from '../_shared/mjv-pay-connect.mjs';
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
 if(!binding)return reply(200,{connected:false,enabled:false});
 if(new URL(req.url).searchParams.get('action')==='onboard'){
  const returnUrl=Deno.env.get('MJV_PAY_CONNECT_RETURN_URL'),refreshUrl=Deno.env.get('MJV_PAY_CONNECT_REFRESH_URL');
  if(url!==Deno.env.get('MJV_PAY_CONNECT_SANDBOX_PROJECT_URL')||!returnUrl||!refreshUrl)return reply(503,{error:'sandbox_onboarding_unavailable'});
  return reply(200,await createConnectOnboardingLink({secret,accountId:binding.stripe_account_id,returnUrl,refreshUrl}));
 }
 const state=await readConnectAccount({secret,accountId:binding.stripe_account_id});
 const {data:updated,error:ue}=await db.from('mjv_pay_connect_accounts').update({...state,checked_at:new Date().toISOString()}).eq('organization_id',profile.organization_id).eq('stripe_account_id',binding.stripe_account_id).select('organization_id').maybeSingle();
 if(ue||!updated)return reply(409,{error:'binding_changed'});
 return reply(200,{connected:true,enabled:false,...state});
 }catch{return reply(503,{error:'verification_unavailable'});}
});
