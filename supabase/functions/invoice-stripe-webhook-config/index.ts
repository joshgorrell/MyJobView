import {createClient} from 'npm:@supabase/supabase-js@2.57.4';
Deno.serve(async(req:Request)=>{
 const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
 const url=Deno.env.get('SUPABASE_URL'),anon=Deno.env.get('SUPABASE_ANON_KEY'),service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 if(!url||url!==Deno.env.get('INVOICE_SANDBOX_PROJECT_URL')||Deno.env.get('INVOICE_SANDBOX_ENABLED')!=='true'||!anon||!service)return reply(503,{error:'sandbox_disabled'});
 if(req.method!=='POST')return reply(405,{error:'method_not_allowed'});
 const authorization=req.headers.get('authorization');if(!authorization?.startsWith('Bearer '))return reply(401,{error:'unauthorized'});
 try{
 const auth=createClient(url,anon,{auth:{persistSession:false},global:{headers:{Authorization:authorization}}});
 const {data:{user},error}=await auth.auth.getUser();if(error||!user)return reply(401,{error:'unauthorized'});
 const {data:p,error:pe}=await auth.from('profiles').select('organization_id,role').eq('id',user.id).maybeSingle();
 if(pe||!p?.organization_id||p.role!=='admin')return reply(403,{error:'admin_required'});
 const body=await req.json();if(typeof body?.secret!=='string'||!/^whsec_[A-Za-z0-9_]{1,500}$/.test(body.secret))return reply(400,{error:'invalid_secret'});
 const db=createClient(url,service,{auth:{persistSession:false}});
 if(body.action==='rotate'){
 const {data:w,error:we}=await db.from('stripe_invoice_webhook_credentials').select('id,vault_secret_id').eq('organization_id',p.organization_id).maybeSingle();
 if(we||!w)return reply(409,{error:'configuration_failed'});
 const {data:id,error:e}=await db.rpc('rotate_stripe_invoice_webhook',{p_org:p.organization_id,p_endpoint:w.id,p_expected:w.vault_secret_id,p_secret:body.secret});
 return e||!id?reply(409,{error:'configuration_failed'}):reply(200,{endpointId:id});
 }
 if(body.action!==undefined&&body.action!=='stage')return reply(400,{error:'invalid_action'});
 const {data:id,error:e}=await db.rpc('stage_stripe_invoice_webhook',{p_org:p.organization_id,p_secret:body.secret});
 if(e||!id)return reply(409,{error:'configuration_failed'});
 return reply(201,{endpointId:id});
 }catch{return reply(400,{error:'configuration_failed'});}
});
