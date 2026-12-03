import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { verifyStripeMerchant } from '../_shared/stripe-invoice-adapter.mjs';

Deno.serve(async (req: Request) => {
 const headers={'content-type':'application/json','cache-control':'no-store'};
 const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers});
 if(req.method!=='POST') return reply(405,{error:'method_not_allowed'});
 const authorization=req.headers.get('authorization');
 if(!authorization?.startsWith('Bearer ')) return reply(401,{error:'unauthorized'});
 const url=Deno.env.get('SUPABASE_URL'),anon=Deno.env.get('SUPABASE_ANON_KEY'),service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 if(!url||!anon||!service) return reply(503,{error:'not_configured'});
 try {
  const auth=createClient(url,anon,{auth:{persistSession:false},global:{headers:{Authorization:authorization}}});
  const {data:{user},error:authError}=await auth.auth.getUser();
  if(authError||!user) return reply(401,{error:'unauthorized'});
  const {data:profile,error:profileError}=await auth.from('profiles').select('organization_id,role').eq('id',user.id).maybeSingle();
  if(profileError||!profile?.organization_id||profile.role!=='admin') return reply(403,{error:'admin_required'});
  const body=await req.json();
  if(!body||body.environment!=='sandbox'||typeof body.secret!=='string'||body.secret.length>512||!/^sk_test_[A-Za-z0-9_]+$/.test(body.secret)) return reply(400,{error:'sandbox_credential_required'});
  const merchant=await verifyStripeMerchant({secret:body.secret,environment:'sandbox'});
  const db=createClient(url,service,{auth:{persistSession:false}});
  if(body.action==='rotate'){
   const {data:current,error:ce}=await db.from('invoice_provider_connections').select('merchant_account_id,vault_secret_id,enabled').eq('organization_id',profile.organization_id).eq('provider','stripe').eq('environment','sandbox').maybeSingle();
   if(ce||!current||current.merchant_account_id!==merchant.merchantAccountId)return reply(409,{error:'merchant_binding_mismatch'});
   const {error:re}=await db.rpc('rotate_sandbox_invoice_stripe_key',{p_org:profile.organization_id,p_account:merchant.merchantAccountId,p_expected_secret:current.vault_secret_id,p_secret:body.secret});
   if(re)return reply(409,{error:'merchant_rotation_failed'});
   return reply(200,{merchantAccountId:merchant.merchantAccountId,environment:'sandbox',enabled:current.enabled});
  }
  if(body.action!==undefined&&body.action!=='stage')return reply(400,{error:'invalid_action'});
  const {error}=await db.rpc('stage_invoice_stripe_merchant',{p_org:profile.organization_id,p_environment:'sandbox',p_account:merchant.merchantAccountId,p_secret:body.secret});
  if(error) return reply(409,{error:'merchant_staging_failed'});
  return reply(201,{merchantAccountId:merchant.merchantAccountId,environment:'sandbox',enabled:false});
 } catch {return reply(400,{error:'merchant_verification_failed'});}
});
