import {createClient} from 'npm:@supabase/supabase-js@2.57.4';
import {verifyStripeRecurringAuthorization} from '../_shared/stripe-recurring-authorization.mjs';
import {createRecurringSetup,recurringSetupRetryReference} from '../_shared/stripe-recurring-setup.mjs';
Deno.serve(async(req:Request)=>{
 const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
 const url=Deno.env.get('SUPABASE_URL'),anon=Deno.env.get('SUPABASE_ANON_KEY'),service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 if(!url||url!==Deno.env.get('INVOICE_SANDBOX_PROJECT_URL')||Deno.env.get('INVOICE_SANDBOX_ENABLED')!=='true'||Deno.env.get('INVOICE_SANDBOX_RECURRING_ENABLED')!=='true')return reply(503,{error:'sandbox_disabled'});
 if(req.method!=='POST')return reply(405,{error:'method_not_allowed'});
 const token=req.headers.get('authorization');
 if(!token?.startsWith('Bearer ')||!anon||!service)return reply(401,{error:'unauthorized'});
 try{
 const auth=createClient(url,anon,{auth:{persistSession:false},global:{headers:{Authorization:token}}});
 const {data:{user},error}=await auth.auth.getUser();
 if(error||!user)return reply(401,{error:'unauthorized'});
 const {data:profile,error:pe}=await auth.from('profiles').select('organization_id,contact_id').eq('id',user.id).maybeSingle();
 if(pe||!profile?.organization_id||!profile.contact_id)return reply(403,{error:'customer_required'});
 const body=await req.json(),db=createClient(url,service,{auth:{persistSession:false}});
 const scope={p_org:profile.organization_id,p_contact:profile.contact_id};
 if(body.action==='revoke'){
 if(typeof body.authorizationId!=='string'||!/^[0-9a-f-]{36}$/i.test(body.authorizationId))return reply(400,{error:'invalid_request'});
 const {data,error}=await db.rpc('revoke_sandbox_stripe_recurring_authorization',{...scope,p_id:body.authorizationId});
 return error||data!==true?reply(404,{error:'authorization_unavailable'}):reply(200,{revoked:true});
 }
 if(body.action==='prepare'){
 if(body.accepted!==true||!Number.isSafeInteger(body.maxAmountCents)||body.maxAmountCents<=0||body.maxAmountCents>9999999999)return reply(400,{error:'explicit_consent_required'});
 const {data:merchant,error:me}=await db.rpc('read_sandbox_recurring_enrollment_merchant',scope);
 if(me||!merchant)return reply(409,{error:'merchant_unavailable'});
 if(body.requestId!==undefined&&(typeof body.requestId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.requestId)))return reply(400,{error:'invalid_request_id'});
 if(body.requestId!==undefined){
 const {data:reserved,error:reservationError}=await db.rpc('reserve_sandbox_stripe_setup_retry',{
 ...scope,p_request:body.requestId,p_merchant:merchant.merchantAccountId,p_max:body.maxAmountCents
 });
 if(reservationError||reserved!==true)return reply(409,{error:'setup_retry_requires_review'});
 }
 const consentReference=body.requestId===undefined?crypto.randomUUID():await recurringSetupRetryReference({
 organizationId:profile.organization_id,contactId:profile.contact_id,merchantAccountId:merchant.merchantAccountId,requestId:body.requestId
 });
 const setup=await createRecurringSetup({...merchant,organizationId:profile.organization_id,contactId:profile.contact_id,consentReference,maxAmountCents:body.maxAmountCents});
 return reply(200,setup);
 }
 if(body.action!=='enroll'||body.accepted!==true||!Number.isSafeInteger(body.maxAmountCents)||body.maxAmountCents<=0||body.maxAmountCents>9999999999)return reply(400,{error:'explicit_consent_required'});
 const {data:merchant,error:me}=await db.rpc('read_sandbox_recurring_enrollment_merchant',scope);
 if(me||!merchant)return reply(409,{error:'merchant_unavailable'});
 const verified=await verifyStripeRecurringAuthorization({...merchant,organizationId:profile.organization_id,contactId:profile.contact_id,setupIntentId:body.setupIntentId,customerId:body.customerId,consentReference:body.consentReference,maxAmountCents:body.maxAmountCents});
 const {data,error:re}=await db.rpc('record_sandbox_stripe_recurring_authorization',{...scope,p_merchant:verified.merchantAccountId,p_customer:verified.customerId,p_setup:verified.setupIntentId,p_method:verified.paymentMethodId,p_consent:verified.consentReference,p_max:verified.maxAmountCents});
 if(re||!data)return reply(409,{error:'authorization_unavailable'});
 return reply(200,{authorizationId:data});
 }catch{return reply(409,{error:'authorization_unavailable'});}
});
