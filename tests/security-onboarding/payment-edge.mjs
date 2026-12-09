import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const compile=source=>ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const moduleFrom=source=>import('data:text/javascript;base64,'+Buffer.from(compile(source)).toString('base64'));
const {maskedPayment,paymentsOrigin}=await moduleFrom(await readFile(new URL('../../supabase/functions/_shared/security-payment-vault.ts',import.meta.url),'utf8'));
let customerSetupAvailable=false,customerSetups=0,staffAllowed=false,allowed=true,enabled=true,mail=false,linked=true,adminReads=0,providerReads=0,stored;
const contract={contact_id:'customer-1',organization_id:'org-1'};
const chain=table=>{
 const filters={};let write;
 const q={select:()=>q,eq:(key,value)=>{filters[key]=value;return q;},upsert:data=>{write=data;return q;},
  single:async()=>result(),maybeSingle:async()=>result()};
 function result(){
  adminReads++;
  if(table==='security_contracts')return {data:{...contract,security_billing_mode:mail?'mail':'autopay'}};
  if(table==='organizations')return {data:{payment_processor:'quickbooks'}};
  if(table==='contacts')return {data:{qbo_customer_id:linked?'qb-customer-1':null}};
  if(table==='security_payment_methods') {
   if(write){stored=write;return {data:{id:'method-1',payment_type:write.payment_type,display_last4:write.display_last4}};}
   return {data:filters.id==='method-1'?{qbo_customer_id:'qb-customer-1',qbo_method_id:'qb-bank-1',payment_type:'ach'}:null};
  }
  throw new Error('Unexpected table '+table);
 }
 return q;
};
globalThis.__securityEdgeDeps={
 createClient:()=>({rpc:async(name)=> (name==='staff_security_onboarding' ? staffAllowed : allowed)?{data:{status:'pending_customer',customer_completed_at:null}}:{error:{message:'Denied'}}}),
 corsHeaders:{},getSupabaseAdmin:()=>({from:chain}),getConnection:async()=>({environment:'sandbox',payments_enabled:enabled}),
 ensureSecurityQboCustomer:async()=>{customerSetups++;if(!customerSetupAvailable) throw new Error('Customer setup unavailable');return 'qb-customer-1'},qboRequest:async()=>({}),getValidAccessToken:async()=>'server-only-access-token',getQboIdByLocalId:async()=>null,maskedPayment,paymentsOrigin,
 vaultRequest:async(origin,access,customer,type,token,id)=>{
  providerReads++;assert.equal(customer,'qb-customer-1');assert.equal(access,'server-only-access-token');
  const method={id:'qb-bank-1',accountNumber:'xxxxxxxx6789',bankName:'Bank',routingNumber:'000000000'};
  return token || id ? method : type==='ach'?[method]:[];
 },
};
const source=(await readFile(new URL('../../supabase/functions/security-payment-methods/index.ts',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'');
await moduleFrom(`const {createClient,corsHeaders,getSupabaseAdmin,getConnection,getValidAccessToken,getQboIdByLocalId,maskedPayment,paymentsOrigin,vaultRequest,ensureSecurityQboCustomer,qboRequest}=globalThis.__securityEdgeDeps;
const Deno={env:{get:()=>''},serve:handler=>{globalThis.__securityPaymentHandler=handler;}};
${source}`);
const call=async(body)=>{
 const response=await globalThis.__securityPaymentHandler(new Request('https://test.example',{method:'POST',body:JSON.stringify({contractId:'contract-1',token:'invitation',...body})}));
 return {status:response.status,body:await response.json()};
};
allowed=false;assert.equal((await call({action:'list'})).status,403);assert.equal(adminReads,0,'Denied invitations do not reach service-role reads');
staffAllowed=true;assert.equal((await call({action:'list',token:''})).status,200,'Authorized staff use the same enrollment gateway');
staffAllowed=false;assert.equal((await call({action:'list',token:''})).status,403,'Staff access is enforced before provider reads');adminReads=0;providerReads=0;
allowed=true;assert.equal((await call({action:'add',cardNumber:'4111111111111111'})).status,400,'Raw payment data is rejected');
enabled=false;assert.equal((await call({action:'list'})).status,409);assert.equal(providerReads,0,'Accounting-only credentials cannot enroll methods');
enabled=true;mail=true;assert.equal((await call({action:'list'})).status,400);mail=false;
linked=false;assert.equal((await call({action:'list'})).status,400);customerSetupAvailable=true;assert.equal((await call({action:'list'})).status,200,'Authorized enrollment links a missing customer');linked=true;
assert.equal((await call({action:'verify',methodId:'another-customer-method'})).status,400);
let result=await call({action:'list'});assert.equal(result.status,200);assert.equal(result.body.methods[0].display_last4,'6789');
assert.ok(!JSON.stringify(result.body).includes('server-only-access-token'));assert.equal(stored.accountNumber,undefined);assert.equal(stored.routingNumber,undefined);
result=await call({action:'add',paymentType:'ach',tokenValue:'real-short-lived-token'});assert.equal(result.status,200);
assert.equal((await call({action:'verify',methodId:'method-1'})).status,200);
delete globalThis.__securityEdgeDeps;delete globalThis.__securityPaymentHandler;
console.log('Payment edge tests passed: access denial, token-only input, Payments capability, customer mapping, method ownership, masked responses.');

const sandboxId='00000000-0000-4000-8000-000000000001';
const sandboxRequest='00000000-0000-4000-8000-000000000002';
const scopeVersion='a'.repeat(32);
let sandboxAllowed=true, sandboxDraft=true, sandboxEnabled=true, sandboxOrigin='https://elife.myjobview.com';
let sandboxReads=0, sandboxSetups=0, sandboxVerifications=0;
const sandboxWrites=[];
globalThis.__securitySandboxDeps={
 isMyJobViewOrigin:origin=>origin==='https://elife.myjobview.com'||origin==='https://other.myjobview.com',
 resolveDealerOrigin:(origin,subdomain)=>origin===`https://${subdomain}.myjobview.com`,
 connectAccountFetch:()=>()=>assert.fail('A provider request must pass through the shared setup helper'),
 mjvPaySandboxConfigured:()=>sandboxEnabled,
 readConnectPaymentMethods:async()=>['card','ach'],
 recurringSetupRetryReference:async({requestId})=>{
  assert.equal(requestId,`${sandboxRequest}:${sandboxId}:${scopeVersion}:ach`);
  return 'b'.repeat(64);
 },
 createRecurringSetup:async options=>{
  sandboxSetups++;
  assert.equal(options.paymentType,'ach');
  assert.equal(options.maxAmountCents,3500);
  assert.equal(options.consentReference,'security-'+'b'.repeat(64));
  return {clientSecret:'seti_fixture_secret_test',customerId:'cus_fixture',setupIntentId:'seti_fixture'};
 },
 verifyStripeRecurringAuthorization:async options=>{
  sandboxVerifications++;
  assert.equal(options.setupIntentId,'seti_fixture');
  assert.equal(options.customerId,'cus_fixture');
  return {setupIntentId:options.setupIntentId};
 },
 createClient:(_url,key)=>key==='anon-key'?{
  auth:{getUser:async()=>({data:{user:{id:'staff'}}})},
  rpc:async(name,params)=>{
   assert.equal(name,'staff_security_onboarding');
   assert.equal(params.p_action,'review');
   return sandboxAllowed?{data:{id:sandboxId,status:'draft',document_version:scopeVersion,document:{monthly_price:35}}}:{error:{message:'Denied'}};
  },
 }:{
  from(table){
   sandboxReads++;
   const data={
    security_contracts:{id:sandboxId,status:'draft',organization_id:'org',contact_id:'contact',
      security_billing_mode:'autopay',invitation_sent_at:sandboxDraft?null:'2026-12-08'},
    organizations:{subdomain:'elife'},mjv_pay_connect_accounts:{stripe_account_id:'acct_fixture'},
   }[table];
   assert.ok(data,table);
   const query={select:()=>query,eq:()=>query,not:()=>query,single:async()=>({data}),maybeSingle:async()=>({data})};
   return query;
  },
  rpc:async(name,payload)=>{
   assert.equal(name,'security_record_sandbox_setup');
   assert.equal(payload.p_contract,sandboxId);
   assert.equal(payload.p_version,scopeVersion);
   sandboxWrites.push(payload);
   return {data:true};
  },
 },
};
const sandboxSource=(await readFile(new URL('../../supabase/functions/security-mjvpay-sandbox-enrollment/index.ts',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'');
await moduleFrom(`const {createClient,isMyJobViewOrigin,resolveDealerOrigin,connectAccountFetch,mjvPaySandboxConfigured,readConnectPaymentMethods,createRecurringSetup,recurringSetupRetryReference,verifyStripeRecurringAuthorization}=globalThis.__securitySandboxDeps;
const Deno={env:{get:key=>({SUPABASE_URL:'https://demo.test',SUPABASE_ANON_KEY:'anon-key',SUPABASE_SERVICE_ROLE_KEY:'service-key',MJV_PAY_STRIPE_SANDBOX_SECRET:'sk_test_fixture',MJV_PAY_STRIPE_SANDBOX_PUBLISHABLE_KEY:'pk_test_fixture',MJV_PAY_SANDBOX_RECURRING_ENABLED:'true'})[key]},serve:handler=>{globalThis.__securitySandboxHandler=handler;}};
${sandboxSource}`);
const callSandbox=(action,extra={})=>globalThis.__securitySandboxHandler(new Request('https://test.example',{
 method:'POST',headers:{authorization:'Bearer fixture-staff',origin:sandboxOrigin},
 body:JSON.stringify({action,contractId:sandboxId,...(action==='status'?{}:{paymentType:'ach',requestId:sandboxRequest}),...extra}),
}));
sandboxEnabled=false;assert.equal((await callSandbox('status')).status,503);
sandboxEnabled=true;sandboxAllowed=false;
assert.equal((await callSandbox('prepare')).status,403);
assert.equal(sandboxReads,0,'Denied staff never reach service queries');
sandboxAllowed=true;sandboxDraft=false;
assert.equal((await callSandbox('prepare')).status,409);
sandboxDraft=true;sandboxOrigin='https://other.myjobview.com';
assert.equal((await callSandbox('prepare')).status,403);
sandboxOrigin='https://elife.myjobview.com';
assert.equal((await callSandbox('prepare',{accountNumber:'12345678'})).status,400);
assert.deepEqual(await (await callSandbox('status')).json(),{methods:['card','ach']});
assert.equal(sandboxWrites.length,0);
assert.equal(sandboxSetups,0);
assert.equal((await callSandbox('prepare')).status,200);
assert.equal(sandboxSetups,1);
assert.equal(sandboxWrites[0].p_setup,undefined);
assert.equal(sandboxWrites[0].p_reserve,true);
assert.deepEqual(await (await callSandbox('verify',{customerId:'cus_fixture',setupIntentId:'seti_fixture'})).json(),{verified:true});
assert.equal(sandboxVerifications,1);
assert.equal(sandboxWrites.at(-2).p_reserve,false);
assert.equal(sandboxWrites.at(-1).p_setup,'seti_fixture');
delete globalThis.__securitySandboxDeps;
delete globalThis.__securitySandboxHandler;
console.log('Security MJVPay sandbox edge tests passed: staff access, dealer origin, draft scope, closed envelope, setup, and isolated evidence.');
