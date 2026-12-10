import {createClient} from 'npm:@supabase/supabase-js@2.57.4';
import {mjvPaySandboxConfigured,readConnectPaymentMethods,connectAccountFetch} from '../_shared/mjv-pay-direct.mjs';
import {createStripeAdvanceIntent,cancelStripeAdvance,recoverStripeAdvance} from '../_shared/stripe-credit-checkout.mjs';
Deno.serve(async req=>{
 const headers={'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS'};
 const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers});
 const env=(name:string)=>Deno.env.get(name);
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return reply(405,{error:'Method not allowed'});
 if(!mjvPaySandboxConfigured(env)||env('MJV_PAY_SANDBOX_CREDIT_ADVANCE_ENABLED')!=='true')return reply(503,{error:'Advance checkout unavailable'});
 const token=req.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
 if(!token)return reply(401,{error:'Authentication required'});
 const db=createClient(env('SUPABASE_URL')!,env('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
 try{
 const {data:{user},error:authError}=await db.auth.getUser(token);
 if(authError||!user)return reply(401,{error:'Authentication required'});
 const {data:profile,error:profileError}=await db.from('profiles').select('id,organization_id,role,is_active').eq('id',user.id).single();
 if(profileError||!profile?.is_active||!['admin','finance'].includes(profile.role))return reply(403,{error:'Finance access required'});
 const body=await req.json();
 if(!/^[0-9a-f-]{36}$/i.test(body.memoId??'')||!Number.isSafeInteger(body.revision)||body.revision<1)return reply(400,{error:'Invalid advance draft'});
 const {data:merchant,error:merchantError}=await db.from('mjv_pay_connect_accounts').select('stripe_account_id').eq('organization_id',profile.organization_id).eq('environment','sandbox').single();
 if(merchantError||!merchant)return reply(409,{error:'Sandbox merchant unavailable'});
 if(body.action==='recover'){
 const {data:attempt,error}=await db.from('customer_credit_checkout_attempts').select('*').eq('organization_id',profile.organization_id).eq('credit_memo_id',body.memoId).eq('account_ref',merchant.stripe_account_id).is('cancelled_at',null).single();
 if(error||!attempt)return reply(409,{error:'No active checkout'});
 const rpc=async(name:string,args:Record<string,unknown>)=>{const {data,error}=await db.rpc(name,args);if(error)throw error;return data;};
 const result=await recoverStripeAdvance({attempt,secret:env('MJV_PAY_STRIPE_SANDBOX_SECRET'),fetcher:connectAccountFetch(merchant.stripe_account_id),bind:(args:Record<string,unknown>)=>rpc('bind_sandbox_credit_checkout',args),settle:(args:Record<string,unknown>)=>rpc('settle_sandbox_credit_checkout',args),release:(args:Record<string,unknown>)=>rpc('cancel_sandbox_credit_checkout',args)});
 return reply(200,result);
 }
 if(body.action==='cancel'){
 const {data:attempt,error}=await db.from('customer_credit_checkout_attempts').select('*').eq('organization_id',profile.organization_id).eq('credit_memo_id',body.memoId).eq('account_ref',merchant.stripe_account_id).is('cancelled_at',null).single();
 if(error||!attempt)return reply(409,{error:'No active checkout'});
 const result=await cancelStripeAdvance({attempt,secret:env('MJV_PAY_STRIPE_SANDBOX_SECRET'),fetcher:connectAccountFetch(merchant.stripe_account_id),release:async(args:Record<string,unknown>)=>{const {error}=await db.rpc('cancel_sandbox_credit_checkout',args);if(error)throw error;}});
 return reply(200,result);
 }
 if(body.action&&body.action!=='start')return reply(400,{error:'Invalid action'});
 const publishableKey=env('MJV_PAY_STRIPE_SANDBOX_PUBLISHABLE_KEY');
 if(!publishableKey?.startsWith('pk_test_'))return reply(503,{error:'Sandbox payment interface unavailable'});
 const method=body.method??'card';
 if(!['card','ach'].includes(method))return reply(400,{error:'Invalid payment method'});
 const methods=await readConnectPaymentMethods({secret:env('MJV_PAY_STRIPE_SANDBOX_SECRET'),accountId:merchant.stripe_account_id});
 if(!methods.includes(method))return reply(409,{error:'Payment method unavailable'});
 const {data:id,error:reserveError}=await db.rpc('reserve_sandbox_credit_checkout',{p_org:profile.organization_id,p_memo:body.memoId,p_revision:body.revision,p_actor:profile.id,p_account:merchant.stripe_account_id,p_method:method});
 if(reserveError)throw reserveError;
 const {data:attempt,error:attemptError}=await db.from('customer_credit_checkout_attempts').select('*').eq('id',id).eq('organization_id',profile.organization_id).single();
 if(attemptError)throw attemptError;
 const result=await createStripeAdvanceIntent({attempt,method,fetcher:connectAccountFetch(merchant.stripe_account_id),secret:env('MJV_PAY_STRIPE_SANDBOX_SECRET'),bind:async(args:Record<string,unknown>)=>{const {error}=await db.rpc('bind_sandbox_credit_checkout',args);if(error)throw error;}});
 return reply(200,{...result,publishableKey,accountId:merchant.stripe_account_id});
 }catch{return reply(409,{error:'Advance checkout requires review'});}
});
