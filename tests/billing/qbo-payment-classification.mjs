import assert from 'node:assert/strict';
import { classifyInvoiceOnlyQboPayment as classify } from '../../supabase/functions/_shared/qbo-invoice-payment-classification.ts';
const line = (Amount, TxnId, TxnType='Invoice') => ({Amount,LinkedTxn:[{TxnId,TxnType}]});
const payment=(TotalAmt,Line,UnappliedAmt=0)=>({TotalAmt,UnappliedAmt,Line});
assert.deepEqual(classify(payment(30,[line(10,'1'),line(20,'2')])),{ok:true,allocations:[{invoiceId:'1',principalCents:1000},{invoiceId:'2',principalCents:2000}]});
assert.deepEqual(classify(payment('0.30',[line('0.10','1'),line('0.20','1')])),{ok:true,allocations:[{invoiceId:'1',principalCents:30}]});
for(const input of [
  payment(30,[{Amount:30,LinkedTxn:[{TxnId:'1',TxnType:'Invoice'},{TxnId:'2',TxnType:'Invoice'}]}]),
  payment(30,[line(30,'1','CreditMemo')]),payment(30,[line(29,'1')]),payment(30,[line(20,'1')],10),
  payment(30,[line(30.001,'1')]),payment(30,[line(-30,'1')]),payment(30,[]),payment(30,[line(30,'')]),
  {TotalAmt:30,Line:[line(30,'1')]},
]) assert.equal(classify(input).ok,false);
console.log('QuickBooks invoice-only allocation classification checks passed');

import { compareQboInvoicePayment as compare } from '../../supabase/functions/_shared/qbo-invoice-payment-classification.ts';
const external = payment(30,[line(10,'1'),line(20,'2')]);
const matching = [{qboInvoiceId:'1',amount:'10.30',convenienceFeeAmount:'0.30'},{qboInvoiceId:'2',amount:'20.60',convenienceFeeAmount:'0.60'}];
assert.deepEqual(compare(external,matching),{status:'matched',differences:[]});
assert.deepEqual(compare(external,[]),{status:'missing',differences:[{invoiceId:'1',expectedPrincipalCents:1000,recordedPrincipalCents:0},{invoiceId:'2',expectedPrincipalCents:2000,recordedPrincipalCents:0}]});
assert.deepEqual(compare(external,[matching[0],{qboInvoiceId:'2',amount:21}]),{status:'mismatch',differences:[{invoiceId:'2',expectedPrincipalCents:2000,recordedPrincipalCents:2100}]});
assert.equal(compare(external,[...matching,matching[0]]).status,'unsupported');
assert.equal(compare(external,[{qboInvoiceId:'1',amount:10,convenienceFeeAmount:11}]).status,'unsupported');
assert.equal(compare(external,[{qboInvoiceId:'3',amount:30}]).status,'mismatch');
assert.equal(compare(payment(30,[line(30,'1','CreditMemo')]),matching).status,'unsupported');
console.log('Read-only QBO ledger comparison checks passed');

import { buildQboInvoicePaymentRow as buildRow } from '../../supabase/functions/_shared/qbo-invoice-payment-classification.ts';
const row=buildRow({organizationId:'dealer-a',invoiceId:'inv-a',qboPaymentId:'123',amount:'100.25',date:'2026-11-29'});
assert.deepEqual(row,{organization_id:'dealer-a',company_id:'dealer-a',invoice_id:'inv-a',qbo_payment_id:'123',payment_date:'2026-11-29',amount:100.25,convenience_fee_amount:0,payment_method:'qbo_payments',payment_processor:null,reference_number:null});
for(const amount of [0,-1,Infinity,'1.001',null])assert.throws(()=>buildRow({organizationId:'dealer-a',invoiceId:'inv-a',qboPaymentId:'123',amount,date:'2026-11-29'}));
console.log('QuickBooks invoice ledger payload checks passed');

import { readFileSync } from 'node:fs';
const webhook = readFileSync(new URL('../../supabase/functions/quickbooks-payment-webhook/index.ts',import.meta.url),'utf8');
assert.match(webhook,/processPaymentEvent\(supabase, connection, entityId, recordedEvent\.id\)/);
assert.match(webhook,/processInvoiceEvent\(supabase, connection, entityId, recordedEvent\.id\)/);
const statusWriter=webhook.slice(webhook.indexOf('async function markEventProcessed('));
assert.match(statusWriter,/\.eq\('id', eventRowId\)/);
assert.match(statusWriter,/\.eq\('organization_id', orgId\)/);
assert.doesNotMatch(statusWriter,/\.order\(|\.eq\('entity_id'/);
assert.match(webhook,/recordedEvent\.id, 'failed', 'Processing failed/);
console.log('Webhook event status ownership source contract checks passed');

import { ensureQboInvoiceAllocation as ensure } from '../../supabase/functions/_shared/qbo-invoice-payment-classification.ts';
const recorded={id:'row-1',amount:'103.00',convenience_fee_amount:'3.00'};
let inserts=0;
assert.deepEqual(await ensure(100,async()=>recorded,async()=>{inserts++;return {id:'new',conflict:false}}),{id:'row-1',inserted:false});
assert.equal(inserts,0);
await assert.rejects(ensure(101,async()=>recorded,async()=>{throw Error('must not insert')}),/reconciliation review/);
let lookups=0;
assert.deepEqual(await ensure(100,async()=>++lookups===1?null:recorded,async()=>({id:null,conflict:true})),{id:'row-1',inserted:false});
await assert.rejects(ensure(101,async()=>null,async()=>({id:null,conflict:true})),/reconciliation review/);
assert.deepEqual(await ensure(100,async()=>null,async()=>({id:'new',conflict:false})),{id:'new',inserted:true});
console.log('QBO allocation repeat and conflict checks passed');

assert.deepEqual(compare(external,[matching[0]]),{status:'mismatch',differences:[{invoiceId:'2',expectedPrincipalCents:2000,recordedPrincipalCents:0}]});
const mappedReplay=webhook.slice(webhook.indexOf('const existingPaymentId ='),webhook.indexOf('for (const allocation of classified.allocations)'));
assert.match(mappedReplay,/compareQboInvoicePayment\(payment, mapped\)/);
assert.match(mappedReplay,/verification\.status === 'matched' \? 'processed' : 'failed'/);
assert.match(mappedReplay,/\.eq\('organization_id', connection\.organization_id\)/);
console.log('Mapped multi-invoice payment verification checks passed');

import { compareQboInvoiceBalance as compareBalance } from '../../supabase/functions/_shared/qbo-invoice-payment-classification.ts';
assert.equal(compareBalance({TotalAmt:'100.00',Balance:'75.00'},{total:100,amount_due:75,amount_paid:25}),'matched');
assert.equal(compareBalance({TotalAmt:100,Balance:0},{total:100,amount_due:0,amount_paid:100}),'matched');
assert.equal(compareBalance({TotalAmt:100,Balance:75},{total:100,amount_due:80,amount_paid:20}),'mismatch');
assert.equal(compareBalance({TotalAmt:110,Balance:75},{total:100,amount_due:75,amount_paid:25}),'mismatch');
assert.equal(compareBalance({TotalAmt:100},{total:100,amount_due:0,amount_paid:100}),'unsupported');
assert.equal(compareBalance({TotalAmt:100,Balance:75},{total:100,amount_due:75,amount_paid:30}),'unsupported');
assert.equal(compareBalance({TotalAmt:100,Balance:-1},{total:100,amount_due:0,amount_paid:100}),'unsupported');
console.log('QBO balance snapshot comparison checks passed');

assert.equal(classify(payment('100000000.00',[line('100000000.00','1')])).ok,false);
assert.equal(classify(payment('100000000.00',[line('99999999.99','1'),line('0.01','1')])).ok,false);
assert.equal(classify(payment('100000000.00',[line('99999999.99','1'),line('0.01','2')])).ok,true);
assert.equal(buildRow({organizationId:'a',invoiceId:'i',qboPaymentId:'p',amount:'99999999.99',date:'2026-11-29'}).amount,99999999.99);
assert.throws(()=>buildRow({organizationId:'a',invoiceId:'i',qboPaymentId:'p',amount:'100000000.00',date:'2026-11-29'}));
console.log('QBO per-invoice ledger capacity checks passed');

const syncSource=readFileSync(new URL('../../supabase/functions/quickbooks-sync-payments/index.ts',import.meta.url),'utf8');
const syncPreflight=syncSource.slice(syncSource.indexOf('const mappedAllocations:'),syncSource.indexOf('for (const { invoiceId, qboInvoiceId, amount } of mappedAllocations)'));
assert.match(syncPreflight,/if \(!invoice\) throw new Error\('Payment invoice mapping requires reconciliation review'\)/);
assert.match(syncPreflight,/\.eq\('organization_id', organizationId\)/);
assert.match(syncPreflight,/\.eq\('contact_id', contact.id\)/);
assert.doesNotMatch(syncPreflight,/\.insert\(|\.update\(|ensureQboInvoiceAllocation/);
assert.match(webhook,/if \(!invoice\) throw new Error\('Payment invoice mapping requires reconciliation review'\)/);
console.log('QBO invoice mapping preflight and incomplete import checks passed');

import { validQboPaymentIdentity as validIdentity } from '../../supabase/functions/_shared/qbo-invoice-payment-classification.ts';
assert.equal(validIdentity('123','2024-02-29'),true);
assert.equal(validIdentity(123,'2026-12-01'),true);
for(const id of [null,undefined,'','  ',' 123',{},0,1.2]) assert.equal(validIdentity(id,'2026-12-01'),false);
for(const date of ['2026-02-29','2026-04-31','2026-13-01','0000-01-01','2026-1-1',null]) assert.equal(validIdentity('123',date),false);
assert.throws(()=>buildRow({organizationId:'a',invoiceId:'i',qboPaymentId:'123',amount:1,date:'2026-02-29'}));
assert.match(webhook,/if \(!validQboPaymentIdentity\(payment.Id, payment.TxnDate\)\)/);
assert.match(syncSource,/if \(!validQboPaymentIdentity\(payment.Id, payment.TxnDate\)\)/);
console.log('QBO payment identity and calendar date checks passed');

const pendingSync=syncSource.slice(syncSource.indexOf('async function processPendingPayment('),syncSource.indexOf('function jsonResponse('));
assert.match(pendingSync,/\.from\('pending_payments'\)\s*\.select\('\*'\)\s*\.eq\('organization_id', organizationId\)/);
assert.match(pendingSync,/if \(pendingError\) throw pendingError/);
console.log('Dealer-scoped pending payment lookup checks passed');

for(const errorName of ['existingError','insertError','subscriptionError','contractError','completionError']) assert.match(pendingSync,new RegExp('if \\('+errorName+'\\) throw '+errorName));
assert.match(pendingSync,/\.eq\('subscription_id', pendingPayment.related_id\)/);
assert.match(pendingSync,/\.eq\('contact_id', contactId\)/);
assert.match(pendingSync,/Pending payment type requires reconciliation review/);
console.log('Pending payment downstream error propagation checks passed');

assert.match(webhook, /if \(String\(payment.Id\) !== paymentId\) \{\s*await markEventProcessed\([^\n]+,'? ?'failed'/);
assert.match(webhook, /if \(invoice.Id == null \|\| String\(invoice.Id\) !== invoiceId\) \{\s*await markEventProcessed\([^\n]+,'? ?'failed'/);

const singlePaymentSync=syncSource.slice(syncSource.indexOf('async function syncPayment('),syncSource.indexOf('async function syncPaymentData('));
assert.match(singlePaymentSync,/payment\/\$\{encodeURIComponent\(paymentId\)\}/);
assert.match(singlePaymentSync,/if \(String\(result.data.Payment.Id\) !== paymentId\) \{\s*return \{ success: false,/);

import { readQboPaymentQuery } from '../../supabase/functions/_shared/qbo-invoice-payment-classification.ts';
assert.deepEqual(readQboPaymentQuery({ QueryResponse: {} }), []);
assert.deepEqual(readQboPaymentQuery({ QueryResponse: { Payment: [{ Id: '123' }] } }), [{ Id: '123' }]);
for (const response of [{}, { Fault: {} }, { QueryResponse: [] }, { QueryResponse: null },
  { QueryResponse: { Payment: {} } }, { QueryResponse: { Payment: [null] } }]) {
  assert.equal(readQboPaymentQuery(response), null);
}

const invalidPaymentQuery = syncSource.slice(syncSource.indexOf('if (payments === null)'), syncSource.indexOf('let synced = 0'));
assert.match(invalidPaymentQuery, /payment_sync_status: 'error', sync_health: 'degraded'/);
assert.doesNotMatch(invalidPaymentQuery, /last_(?:payment_)?sync/);
assert.match(syncSource, /success: failed === 0, total: payments.length, synced, failed/);

import {requireUnambiguousQboImport} from '../../supabase/functions/_shared/qbo-invoice-payment-classification.ts';
assert.doesNotThrow(()=>requireUnambiguousQboImport([],'123'));
assert.doesNotThrow(()=>requireUnambiguousQboImport([{qbo_payment_id:'123'}],'123'));
for(const rows of [[{qbo_payment_id:null}],[{qbo_payment_id:'456'}],[{qbo_payment_id:'123'},{qbo_payment_id:null}]])
 assert.throws(()=>requireUnambiguousQboImport(rows,'123'),/explicit QuickBooks reconciliation/);
for(const source of [webhook,syncSource])assert.match(source,/requireUnambiguousQboImport\(stripeRows\?\?\[\],/);

import {bindReferencedMjvPayReceipt} from '../../supabase/functions/_shared/qbo-invoice-payment-classification.ts';
const filters={};let bindings=0;
const query={select:()=>query,eq:(k,v)=>{filters[k]=v;return query;},maybeSingle:async()=>({data:{id:'receipt',provider_merchant_account_id:'acct_test'}})};
const bindingInput={payment:{...payment(30,[line(30,'1')]),Id:'123',PaymentRefNum:'pi_test'},invoiceId:'invoice',amount:30,organizationId:'dealer',realm:'900',sandbox:true,db:{from:()=>query,rpc:async(name,args)=>{bindings++;assert.equal(name,'confirm_sandbox_mjv_pay_qbo_import');assert.equal(args.p_realm,'900');assert.equal(args.p_cents,3000);assert.equal(args.p_intent,'pi_test');return {data:'receipt'};}}};
assert.equal(await bindReferencedMjvPayReceipt(bindingInput),true);
assert.deepEqual(filters,{organization_id:'dealer',invoice_id:'invoice',payment_processor:'stripe',provider_environment:'sandbox',stripe_payment_intent_id:'pi_test'});
assert.equal(await bindReferencedMjvPayReceipt({...bindingInput,sandbox:false}),false);
assert.equal(await bindReferencedMjvPayReceipt({...bindingInput,payment:{...bindingInput.payment,PaymentRefNum:'check123'}}),false);
assert.equal(bindings,1);

const referenceWebhook=webhook.slice(webhook.indexOf('// Explicit accounting references'),webhook.indexOf('const existingPaymentId ='));
assert.match(referenceWebhook,/classified.allocations.length!==1/);
assert.match(referenceWebhook,/\.eq\('organization_id',connection.organization_id\)\.eq\('contact_id',contact.id\)/);
assert.match(referenceWebhook,/bindReferencedMjvPayReceipt/);
assert.match(referenceWebhook,/Referenced Stripe receipt unavailable/);
assert.match(referenceWebhook,/Existing Stripe receipt linked/);
assert.doesNotMatch(referenceWebhook,/pending_payments|\.insert\(/);
assert.match(syncSource,/Referenced Stripe receipt unavailable/);
assert.equal(await bindReferencedMjvPayReceipt({...bindingInput,db:{from:()=>{const missing={select:()=>missing,eq:()=>missing,maybeSingle:async()=>({data:null})};return missing;},rpc:async()=>{throw Error('Must not bind missing receipt');}}}),false);

import {assertMjvPayQboInvoiceCapacity,buildMjvPayQboExport} from '../../supabase/functions/_shared/qbo-invoice-payment-classification.ts';
const exportInput={paymentId:'00000000-0000-4000-8000-000000000001',intent:'pi_test',environment:'sandbox',processor:'stripe',amount:'103.00',fee:'3.00',date:'2026-12-06',customerId:'12',invoiceId:'34',reversed:false};
const exported=buildMjvPayQboExport(exportInput);
const remoteInvoice={Id:exportInput.invoiceId,CustomerRef:{value:exportInput.customerId},Balance:exported.body.TotalAmt};
assert.doesNotThrow(()=>assertMjvPayQboInvoiceCapacity(remoteInvoice,exportInput));
assert.doesNotThrow(()=>assertMjvPayQboInvoiceCapacity({...remoteInvoice,Balance:exported.body.TotalAmt+20},exportInput));
for(const Balance of [undefined,null,0,-1,exported.body.TotalAmt-0.01,'100.001']){
 assert.throws(()=>assertMjvPayQboInvoiceCapacity({...remoteInvoice,Balance},exportInput),/balance requires accounting review/);
}
assert.throws(()=>assertMjvPayQboInvoiceCapacity({...remoteInvoice,Id:'wrong'},exportInput),/mapping mismatch/);
assert.throws(()=>assertMjvPayQboInvoiceCapacity({...remoteInvoice,CustomerRef:{value:'wrong'}},exportInput),/mapping mismatch/);
assert.deepEqual(exported,{requestId:'mjv-'+exportInput.paymentId,body:{CustomerRef:{value:'12'},TxnDate:'2026-12-06',PaymentRefNum:'pi_test',TotalAmt:100,Line:[{Amount:100,LinkedTxn:[{TxnId:'34',TxnType:'Invoice'}]}]}});
assert.deepEqual(buildMjvPayQboExport(exportInput),exported);
for(const change of [{environment:'production'},{processor:'quickbooks'},{reversed:true},{existingQboId:'123'},{fee:104},{amount:'1.001'},{customerId:''},{invoiceId:'bad'},{intent:'ch_test'},{date:'2026-02-30'}])assert.throws(()=>buildMjvPayQboExport({...exportInput,...change}),/accounting review/);

import {executeMjvPayQboExport} from '../../supabase/functions/_shared/qbo-invoice-payment-classification.ts';
let exportCalls=0;let finishedId;
const executionInput={organizationId:'dealer',receipt:exportInput,sandbox:true,db:{rpc:async(name,args)=>{if(name.startsWith('reserve'))return {data:exported.requestId};finishedId=args.p_qbo_id;return {data:!!finishedId};}},request:async(path,body)=>{exportCalls++;assert.equal(path,'payment?requestid='+exported.requestId);return {ok:true,data:{Payment:{...body,Id:'123',UnappliedAmt:0}}};}};
assert.equal(await executeMjvPayQboExport(executionInput),'confirmed');
assert.equal(finishedId,'123');
assert.equal(await executeMjvPayQboExport({...executionInput,request:async()=>{throw Error('timeout');}}),'review_required');
assert.equal(finishedId,null);
assert.equal(await executeMjvPayQboExport({...executionInput,request:async()=>({ok:true,data:{Payment:{...exported.body,Id:'123',UnappliedAmt:0,CustomerRef:{value:'wrong'}}}})}),'review_required');
assert.equal(await executeMjvPayQboExport({...executionInput,db:{rpc:async()=>({data:null})}}),'already_reserved');
assert.equal(exportCalls,1);
await assert.rejects(executeMjvPayQboExport({...executionInput,sandbox:false}),/Sandbox export disabled/);

const exportRoute=syncSource.slice(syncSource.indexOf("if(['export_mjv_pay','export_mjv_pay_batch','mjv_pay_export_status',"),syncSource.indexOf('const runId = await createSyncRun'));
assert.match(exportRoute,/profile.role!=='admin'/);
assert.match(exportRoute,/profile.is_active!==true/);
assert.match(exportRoute,/MJV_PAY_SANDBOX_QBO_EXPORT_ENABLED/);
assert.match(exportRoute,/MJV_PAY_CONNECT_SANDBOX_PROJECT_URL/);
const exportWorkflow=readFileSync(new URL('../../supabase/functions/_shared/mjv-pay-qbo-export.ts',import.meta.url),'utf8');
assert.match(exportWorkflow,/\.eq\('id',paymentId\)\.eq\('organization_id',organizationId\)/);
assert.match(exportWorkflow,/account.stripe_account_id!==p.provider_merchant_account_id/);
assert.match(exportWorkflow,/return resumeOrExportMjvPayReceipt/);
assert.match(exportWorkflow,/qboRequest\(supabase,connection,'POST',path,body\)/);

assert.match(exportRoute,/list_sandbox_mjv_pay_qbo_export_candidates/);
assert.match(exportRoute,/read_sandbox_mjv_pay_qbo_export_status/);
assert.match(exportRoute,/Date.now\(\)-started>15000/);

assert.match(exportWorkflow,/MJV_PAY_SANDBOX_QBO_SCHEDULER_ENABLED/);
assert.match(exportWorkflow,/connection.environment!=='sandbox'/);
assert.match(exportWorkflow,/list_sandbox_mjv_pay_qbo_scheduled_candidates/);

const recovery=exportWorkflow.slice(exportWorkflow.indexOf('export async function recoverMjvPayQboExport'));
assert.match(recovery,/Provider payment identity mismatch/);
assert.match(recovery,/Provider allocation mismatch/);
assert.match(recovery,/finish_sandbox_mjv_pay_qbo_export/);
assert.doesNotMatch(recovery,/'POST'/);
assert.match(exportRoute,/mjv_pay_export_recover/);

assert.equal(compareBalance({TotalAmt:100,Balance:15},
  {total:100,amount_paid:25,amount_due:15,credit_applied_amount:60}),'matched');
assert.equal(compareBalance({TotalAmt:100,Balance:15},
  {total:100,amount_paid:85,amount_due:15,credit_applied_amount:60}),'unsupported');

import {findMjvPayAccountingPayment} from '../../supabase/functions/_shared/qbo-invoice-payment-classification.ts';
const recoverablePayment={...exported.body,Id:'123',UnappliedAmt:0};
const findPayment=async rows=>findMjvPayAccountingPayment({
 receipt:exportInput,
 request:async path=>{
   assert.equal(decodeURIComponent(path),'query?query=SELECT * FROM Payment WHERE PaymentRefNum = \'pi_test\' MAXRESULTS 2');
   return {ok:true,data:{QueryResponse:{Payment:rows}}};
 },
});
assert.equal(await findPayment([recoverablePayment]),'123');
for(const rows of [
 [],
 [recoverablePayment,{...recoverablePayment,Id:'456',TotalAmt:95}],
 [{...recoverablePayment,TxnDate:'2026-12-07'}],
 [{...recoverablePayment,PaymentRefNum:'pi_other'}],
 [{...recoverablePayment,CustomerRef:{value:'13'}}],
 [{...recoverablePayment,Line:[line(100,'other')]}],
 [{...recoverablePayment,UnappliedAmt:5}],
 [{...recoverablePayment,ProcessPayment:true}],
]) assert.equal(await findPayment(rows),null);
await assert.rejects(findMjvPayAccountingPayment({
 receipt:{...exportInput,intent:"pi_bad'"},
 request:async()=>{throw Error('Invalid reference must never hit the provider');},
}),/Invalid receipt reference/);
const pinnedCalls=[];
await executeMjvPayQboExport({...executionInput,realm:'900',db:{rpc:async(name,args)=>{
 pinnedCalls.push({name,args});
 return {data:name.startsWith('reserve')?exported.requestId:true};
}}});
assert.deepEqual(pinnedCalls.map(call=>call.args.p_realm),['900','900']);

import {test} from 'node:test';
import {resumeOrExportMjvPayReceipt} from '../../supabase/functions/_shared/qbo-invoice-payment-classification.ts';

const boundReceipt={...exportInput,existingQboId:'123'};
const confirmedExport={state:'confirmed',sandbox_realm_id:'900',qbo_payment_id:'123'};
const unexpectedCall=async()=>assert.fail('Unexpected provider request');
const retry={receipt:boundReceipt,realm:'900',existing:confirmedExport,
 reloadQboPaymentId:unexpectedCall,readInvoice:unexpectedCall,recover:unexpectedCall,create:unexpectedCall};

test('An already posted receipt replays without requiring an open QuickBooks balance',async()=>{
 assert.deepEqual(await resumeOrExportMjvPayReceipt(retry),{status:'confirmed'});
 await assert.rejects(resumeOrExportMjvPayReceipt({...retry,realm:'901'}),/another QuickBooks company/);
 await assert.rejects(resumeOrExportMjvPayReceipt({...retry,receipt:exportInput,
  reloadQboPaymentId:async()=>null}),/binding requires review/);
 assert.deepEqual(await resumeOrExportMjvPayReceipt({...retry,existing:{...confirmedExport,sandbox_realm_id:null}}),{status:'manual_review'});
});

test('Confirmation between reads reloads the local binding without contacting QuickBooks',async()=>{
 const concurrentRetry={...retry,receipt:exportInput};
 assert.deepEqual(await resumeOrExportMjvPayReceipt({...concurrentRetry,
  reloadQboPaymentId:async()=>'123'}),{status:'confirmed'});
 await assert.rejects(resumeOrExportMjvPayReceipt({...concurrentRetry,
  reloadQboPaymentId:async()=>'456'}),/binding requires review/);
});

test('An uncertain export uses read-only recovery, even when the invoice is fully paid',async()=>{
 const result=await resumeOrExportMjvPayReceipt({...retry,receipt:exportInput,
  existing:{...confirmedExport,state:'review_required',qbo_payment_id:null},
  recover:async()=>({status:'confirmed'})});
 assert.deepEqual(result,{status:'confirmed'});
});

test('Only new exports with sufficient provider balance can create an accounting payment',async()=>{
 const createInput={...retry,receipt:exportInput,existing:null};
 const invoice={Id:exportInput.invoiceId,CustomerRef:{value:exportInput.customerId}};
 await assert.rejects(resumeOrExportMjvPayReceipt({...createInput,readInvoice:async()=>({...invoice,Balance:0})}),/balance requires accounting review/);
 assert.deepEqual(await resumeOrExportMjvPayReceipt({...createInput,
  readInvoice:async()=>({...invoice,Balance:100}),create:async()=>'confirmed'}),{status:'confirmed'});
});

test('QuickBooks must echo the receipt date before a new accounting payment can be bound',async()=>{
 assert.equal(await executeMjvPayQboExport({...executionInput,request:async()=>({
  ok:true,data:{Payment:{...recoverablePayment,TxnDate:'2026-12-01'}},
 })}),'review_required');
 assert.equal(finishedId,null);
});
