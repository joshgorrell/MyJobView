import assert from 'node:assert/strict';
import { allocateRecordedFee as allocate } from '../../src/lib/bulkPaymentFeeAllocation.ts';
assert.deepEqual(allocate([10000,20000],900),[300,600]);
assert.deepEqual(allocate([100,100,100],1),[1,0,0]);
assert.deepEqual(allocate([100,200],0),[0,0]);
assert.deepEqual(allocate([100,200],5),[2,3]);
assert.throws(()=>allocate([0,100],5));
assert.throws(()=>allocate([100],-1));
assert.throws(()=>allocate([],1));
console.log('Bulk payment fee allocation checks passed');

import { recordedBulkPaymentBreakdown as breakdown } from '../../supabase/functions/_shared/recorded-payment-breakdown.ts';
assert.deepEqual(breakdown([{amount:103,convenience_fee_amount:3},{amount:206,convenience_fee_amount:6}]),{grossAmount:309,recordedFee:9,appliedAmount:300});
assert.deepEqual(breakdown([{amount:'0.10'},{amount:'0.20',convenience_fee_amount:0}]),{grossAmount:0.3,recordedFee:0,appliedAmount:0.3});
assert.deepEqual(breakdown([{amount:1.01,convenience_fee_amount:0.01},{amount:1}]),{grossAmount:2.01,recordedFee:0.01,appliedAmount:2});
for(const rows of [[],[{amount:0}],[{amount:1,convenience_fee_amount:1}],[{amount:1,convenience_fee_amount:2}],[{amount:1.001}],[{amount:Infinity}],[{amount:1,convenience_fee_amount:-1}]]) assert.throws(()=>breakdown(rows));
console.log('Persisted bulk receipt totals checks passed');

import { parsePaymentCents as cents, confirmRecordedFee as confirm } from '../../src/lib/bulkPaymentFeeAllocation.ts';
assert.equal(cents('0.29'),29);
assert.equal(cents(' 1.2 '),120);
assert.equal(cents('90071992547409.91'),Number.MAX_SAFE_INTEGER);
for(const input of ['', '1e2', '1.001', '-1', 'Infinity', '90071992547409.92']) assert.equal(cents(input),null);
assert.equal(confirm(10000,300,'103.00'),300);
assert.equal(confirm(10000,300,'100'),0);
assert.equal(confirm(10000,300,'102.99'),null);
assert.equal(confirm(10000,300,''),null);
assert.equal(confirm(10000,300,'103.001'),null);
assert.equal(confirm(null,300,'103'),null);
assert.equal(confirm(Number.MAX_SAFE_INTEGER,1,'1'),null);
console.log('Actual collected gross confirmation checks passed');

import { bulkBalancesUnchanged as unchanged } from '../../src/lib/bulkPaymentFeeAllocation.ts';
const request=[{id:'1',amount_due:100,status:'sent',allocation:'50.00'},{id:'2',amount_due:20,status:'partial',allocation:'20'}];
const fresh=[{id:'1',amount_due:'100.00',status:'sent'},{id:'2',amount_due:'20.00',status:'partial'}];
assert.equal(unchanged(request,fresh),true);
assert.equal(unchanged(request,[...fresh].reverse()),true);
assert.equal(unchanged(request,[fresh[0],{...fresh[1],amount_due:19.99}]),false);
assert.equal(unchanged(request,[fresh[0],{...fresh[1],status:'paid'}]),false);
assert.equal(unchanged(request,[fresh[0],fresh[0]]),false);
assert.equal(unchanged(request,[fresh[0]]),false);
assert.equal(unchanged([{...request[0],allocation:'100.01'},request[1]],fresh),false);
assert.equal(unchanged([],[]),false);
for(const status of ['draft','void','voided','paid','unknown',null]) {
  assert.equal(unchanged([{...request[0],status}],[{...fresh[0],status}]),false);
}
for(const status of ['submitted','sent','partial','overdue']) {
  assert.equal(unchanged([{...request[0],status}],[{...fresh[0],status}]),true);
}
console.log('Fresh invoice balance preflight checks passed');

import { buildBulkPaymentRows as build } from '../../src/lib/bulkPaymentFeeAllocation.ts';
const details={organizationId:'org-a',paymentDate:'2026-11-28',paymentMethod:'credit_card',referenceNumber:'ref',notes:null,paymentProcessor:'quickbooks'};
const rows=build(['invoice-1','invoice-2'],[10000,20000],900,details);
assert.deepEqual(rows.map(r=>[r.invoice_id,r.amount,r.convenience_fee_amount]),[['invoice-1',103,3],['invoice-2',206,6]]);
assert.ok(rows.every(r=>r.organization_id==='org-a'&&r.company_id==='org-a'&&!('contact_id' in r)));
assert.throws(()=>build(['invoice-1','invoice-1'],[10000,20000],900,details));
assert.throws(()=>build(['invoice-1'],[10000],0,{...details,paymentMethod:'ach'}));
assert.throws(()=>build(['invoice-1'],[10000],0,{...details,paymentProcessor:'unsupported'}));
assert.equal(build(['invoice-1'],[9999999999],0,details)[0].amount,99999999.99);
assert.throws(()=>build(['invoice-1'],[9999999999],1,details),/exceeds the supported amount/);
assert.throws(()=>build(['invoice-1'],[10000000000],0,details),/exceeds the supported amount/);
assert.equal(build(['invoice-1','invoice-2'],[9999999999,9999999999],0,details).length,2);
console.log('Bulk payment deployed-schema payload checks passed');

const [single]=build(['invoice-1'],[12345],0,{...details,paymentMethod:'bank_transfer'});
assert.equal(single.amount,123.45);
assert.equal(single.convenience_fee_amount,0);
const [card]=build(['invoice-1'],[10000],300,details);
assert.equal(card.amount,103);
assert.equal(card.convenience_fee_amount,3);
assert.equal(card.organization_id,'org-a');
assert.ok(!('contact_id' in card));

import { buildRecordedBulkReceipt as receipt } from '../../supabase/functions/_shared/recorded-payment-breakdown.ts';
const ledger = [
  {id:'p1',invoice_id:'i1',organization_id:'a',manual_payment_batch_id:'batch-a',amount:103,convenience_fee_amount:3,payment_method:'credit_card',payment_date:'2026-11-29',reference_number:'ref',invoice:{id:'i1',organization_id:'a',contact_id:'c',invoice_number:'INV1',amount_due:20}},
  {id:'p2',invoice_id:'i2',organization_id:'a',manual_payment_batch_id:'batch-a',amount:206,convenience_fee_amount:6,payment_method:'credit_card',payment_date:'2026-11-29',reference_number:'ref',invoice:{id:'i2',organization_id:'a',contact_id:'c',invoice_number:'INV2',amount_due:0}},
];
const receiptData=receipt(['p1','p2'],ledger,'a','c');
assert.deepEqual([receiptData.grossAmount,receiptData.recordedFee,receiptData.appliedAmount],[309,9,300]);
assert.deepEqual(receiptData.bulkSummary.map(r=>[r.amountApplied,r.newBalance]),[[100,20],[200,0]]);
assert.throws(()=>receipt(['p1','p2'],[ledger[0]],'a','c'));
assert.throws(()=>receipt(['p1','p1'],ledger,'a','c'));
assert.throws(()=>receipt(['p1','p2'],[ledger[0],ledger[0]],'a','c'));
assert.throws(()=>receipt(['p1','p2'],[ledger[0],{...ledger[1],organization_id:'b'}],'a','c'));
assert.throws(()=>receipt(['p1','p2'],[ledger[0],{...ledger[1],invoice:{...ledger[1].invoice,contact_id:'other'}}],'a','c'));
assert.throws(()=>receipt(['p1','p2'],[ledger[0],{...ledger[1],reference_number:'different'}],'a','c'));
assert.throws(()=>receipt(['p1','p2'],[ledger[0],{...ledger[1],invoice:{...ledger[1].invoice,amount_due:null}}],'a','c'));
console.log('Combined receipt persisted-row validation checks passed');

import { readFileSync as readSource } from 'node:fs';
const receiptSource=readSource(new URL('../../supabase/functions/send-payment-receipt/index.ts',import.meta.url),'utf8');
const preview=receiptSource.slice(receiptSource.indexOf('if (body.previewOnly === true)'),receiptSource.indexOf('const serviceClient ='));
assert.match(preview,/caller\.auth\.getUser\(\)/);
assert.match(preview,/\.eq\('organization_id', organizationId\)/);
assert.match(preview,/buildRecordedBulkReceipt\(body\.paymentIds/);
assert.match(preview,/return reply\(\{ previewOnly: true, receipt, html: renderRecordedBulkReceipt\(receipt, branding\.company_name\) \}\)/);
assert.doesNotMatch(preview,/sendSystemEmail|SERVICE_ROLE_KEY|\.insert\(|\.update\(/);
console.log('Combined receipt preview read-only source contract passed');

import { renderRecordedBulkReceipt as renderReceipt } from '../../supabase/functions/_shared/recorded-payment-breakdown.ts';
const feeHtml=renderReceipt(receiptData);
assert.match(feeHtml,/Total received<\/th><td>\$309\.00/);
assert.match(feeHtml,/Included payment fee<\/th><td>\$9\.00/);
assert.match(feeHtml,/Applied to invoices<\/th><td>\$300\.00/);
const zeroLedger=ledger.map(row=>({...row,amount:100,convenience_fee_amount:0,payment_method:'bank_transfer',reference_number:'<Reference>',invoice:{...row.invoice,invoice_number:'<Invoice>'}}));
const zeroHtml=renderReceipt(receipt(['p1','p2'],zeroLedger,'a','c'));
assert.doesNotMatch(zeroHtml,/Included payment fee/);
assert.match(zeroHtml,/ACH \/ Bank Transfer/);
assert.match(zeroHtml,/&lt;Reference&gt;/);
assert.match(zeroHtml,/&lt;Invoice&gt;/);
assert.doesNotMatch(zeroHtml,/<Reference>|<Invoice>/);
console.log('Combined receipt rendering checks passed');

const branded=renderReceipt(receiptData,' Dealer & Co <North> ');
assert.match(branded,/<h1>Dealer &amp; Co &lt;North&gt;<\/h1>/);
assert.doesNotMatch(renderReceipt(receiptData),/<h1>/);
assert.match(preview,/caller\.from\('company_settings'\)/);
assert.match(preview,/brandingError \|\| !branding\?\.company_name\?\.trim\(\)/);
console.log('Dealer-specific preview branding checks passed');

import { withManualPaymentBatch as batch, compareManualPaymentBatch as compareBatch } from '../../src/lib/bulkPaymentFeeAllocation.ts';
const batchRows=batch(rows,'00000000-0000-4000-8000-000000000001');
const persisted=batchRows.map((row,i)=>({...row,id:'saved-'+i,amount:row.amount.toFixed(2),convenience_fee_amount:row.convenience_fee_amount.toFixed(2)}));
assert.deepEqual(compareBatch(batchRows,[...persisted].reverse()),{status:'matched',paymentIds:['saved-0','saved-1']});
assert.deepEqual(compareBatch(batchRows,[]),{status:'missing'});
assert.deepEqual(compareBatch(batchRows,[persisted[0]]),{status:'mismatch'});
assert.deepEqual(compareBatch(batchRows,[persisted[0],{...persisted[1],amount:999}]),{status:'mismatch'});
assert.deepEqual(compareBatch(batchRows,[persisted[0],{...persisted[1],notes:'changed'}]),{status:'mismatch'});
assert.deepEqual(compareBatch(batchRows,[persisted[0],{...persisted[1],organization_id:'other'}]),{status:'mismatch'});
assert.deepEqual(compareBatch(batchRows,[persisted[0],{...persisted[1],manual_payment_batch_id:'different'}]),{status:'mismatch'});
assert.throws(()=>batch(rows,'invalid'));
console.log('Immutable manual payment batch comparison checks passed');

import { distributePaymentCents as distribute } from '../../src/lib/bulkPaymentFeeAllocation.ts';
assert.deepEqual(distribute('0.30',[0.1,0.2,1]),['0.10','0.20','']);
assert.deepEqual(distribute('10.01',['5.99','4.03','1.00']),['5.99','4.02','']);
assert.deepEqual(distribute('1.00',[0,0.001,-1,'0.72','0.50']),['','','','0.72','0.28']);
assert.deepEqual(distribute('1.001',[1,2]),['','']);
assert.deepEqual(distribute('100',[0.1,0.2]),['0.10','0.20']);
console.log('Exact-cent auto allocation checks passed');

import { sumPaymentCents as sum } from '../../src/lib/bulkPaymentFeeAllocation.ts';
assert.equal(sum([0.1,0.2,'0.03']),33);
assert.equal(sum([]),0);
assert.equal(sum(['90071992547409.91','0.01']),null);
assert.equal(sum(['1.00','0.001']),null);
assert.equal(sum([0,-1]),null);
console.log('Exact-cent payment summary checks passed');

import { confirmedPaymentIds as confirmed } from '../../src/lib/bulkPaymentFeeAllocation.ts';
const confirmation=[{id:'p1',invoice_id:'i1'},{id:'p2',invoice_id:'i2'}];
assert.deepEqual(confirmed(['i1','i2'],confirmation),new Map([['i1','p1'],['i2','p2']]));
for(const records of [null,[],[confirmation[0]],[confirmation[0],confirmation[0]],[confirmation[0],{id:'p1',invoice_id:'i2'}],[confirmation[0],{id:'p2',invoice_id:'other'}]]) assert.equal(confirmed(['i1','i2'],records),null);
assert.equal(confirmed(['i1','i1'],confirmation),null);
console.log('Bulk payment response confirmation checks passed');

const bulkSource=readSource(new URL('../../src/components/Invoices/ApplyBulkPaymentModal.tsx',import.meta.url),'utf8');
assert.match(bulkSource,/batchId = crypto\.randomUUID\(\)/);
assert.match(bulkSource,/withManualPaymentBatch\(paymentRows, batchId\)/);
assert.match(bulkSource,/\.insert\(batchRows\)/);
assert.match(bulkSource,/compareManualPaymentBatch\(batchRows, recorded \?\? \[\]\)/);
assert.match(bulkSource,/Batch reference: \$\{batchId\}/);
console.log('Draft manual batch persistence source contract passed');

const recoverySource=bulkSource.slice(bulkSource.indexOf('// An ambiguous response'),bulkSource.indexOf('setLoadedContactId(null);',bulkSource.indexOf('// An ambiguous response')));
assert.match(recoverySource,/\.eq\('organization_id', loadedOrganizationId\)/);
assert.match(recoverySource,/\.eq\('manual_payment_batch_id', batchId\)/);
assert.match(recoverySource,/compareManualPaymentBatch\(expectedBatch, persisted \?\? \[\]\)/);
assert.doesNotMatch(recoverySource,/\.insert\(|\.update\(|\.invoke\(/);
console.log('Uncertain batch read-only reconciliation source contract passed');

assert.match(bulkSource,/const atomicManual = convenienceFee === 0 && \['cash', 'check'\]\.includes\(paymentMethod\)/);
assert.match(bulkSource,/supabase\.rpc\('record_manual_invoice_payment_batch'/);
assert.match(bulkSource,/expected_due_cents: parsePaymentCents\(String\(row\.amount_due\)\)/);
assert.match(bulkSource,/if \(transactionError\) throw transactionError/);
assert.match(bulkSource,/atomicManual\s*\? await supabase\.from\('payments'\)\.select\(ledgerFields\)/);
console.log('Fee-free cash/check transactional integration source contract passed');

import { exceedsAtomicManualAllocationLimit as exceedsLimit } from '../../src/lib/bulkPaymentFeeAllocation.ts';
assert.equal(exceedsLimit('cash',Array(100).fill('0.01')),false);
assert.equal(exceedsLimit('check',[...Array(100).fill('0.01'),'0','']),false);
assert.equal(exceedsLimit('cash',Array(101).fill('0.01')),true);
assert.equal(exceedsLimit('credit_card',Array(101).fill('0.01')),false);
assert.match(bulkSource,/!invalidCurrency && !batchTooLarge/);
assert.match(bulkSource,/Cash and check payments can cover up to 100 invoices/);
console.log('Cash/check batch limit preflight checks passed');

assert.match(bulkSource,/function requestClose\(\) \{\s*if \(!submittingRef.current\) onClose\(\);/);
assert.match(bulkSource,/if \(e.target === e.currentTarget\) requestClose\(\)/);
assert.doesNotMatch(bulkSource,/onClick=\{onClose\}/);
assert.match(bulkSource,/<fieldset disabled=\{submitting\}/);
console.log('Payment modal pending write interaction guard checks passed');

import { paymentAllocationPreview as allocationPreview } from '../../src/lib/bulkPaymentFeeAllocation.ts';
assert.deepEqual(allocationPreview('0.30','0.10'),{due:30,applied:10,remaining:20,excess:0});
assert.deepEqual(allocationPreview(0.29,'0.29'),{due:29,applied:29,remaining:0,excess:0});
assert.deepEqual(allocationPreview(0.29,'0.30'),{due:29,applied:30,remaining:0,excess:1});
assert.deepEqual(allocationPreview(0.29,''),{due:29,applied:0,remaining:29,excess:0});
assert.equal(allocationPreview(0.291,'0.01'),null);
assert.equal(allocationPreview(0.29,'-0.01'),null);
assert.doesNotMatch(bulkSource,/parseFloat\(row\.allocation\)/);
console.log('Exact-cent individual allocation preview checks passed');

assert.match(bulkSource,/const \{ data: receiptResult, error: receiptError \} = await supabase\.functions\.invoke/);
assert.match(bulkSource,/if \(receiptError\) throw receiptError/);
assert.match(bulkSource,/Payment recorded\. Receipt delivery could not be confirmed/);
assert.match(bulkSource,/Payment recorded and verified\. No receipt was sent during recovery/);
assert.match(bulkSource,/if \(savedNotice\) return/);
console.log('Recorded payment receipt outcome separation checks passed');

import { exceedsPaymentRowLimit as tooLarge, MAX_PAYMENT_ROW_CENTS as maxRow } from '../../src/lib/bulkPaymentFeeAllocation.ts';
assert.equal(tooLarge([maxRow],0),false);
assert.equal(tooLarge([maxRow],1),true);
assert.equal(tooLarge([maxRow,maxRow],0),false);
assert.equal(tooLarge([maxRow-1,maxRow-1],2),false);
assert.equal(tooLarge([maxRow-1,maxRow-1],3),true);
assert.equal(tooLarge([],0),false);
assert.match(bulkSource,/!batchTooLarge && !rowTooLarge/);
const singleLimitSource=readSource(new URL('../../src/components/Invoices/RecordPaymentModal.tsx',import.meta.url),'utf8');
assert.match(singleLimitSource,/if \(rowTooLarge\)/);
assert.match(singleLimitSource,/disabled=\{loading \|\| rowTooLarge/);
console.log('Gross ledger limit preflight checks passed');

assert.match(singleLimitSource,/!isPayableInvoiceStatus\(fresh.status\)/);
assert.match(singleLimitSource,/function requestClose\(\) \{\s*if \(!submittingRef.current\) onClose\(\);/);
assert.doesNotMatch(singleLimitSource,/onClick=\{onClose\}/);
assert.match(singleLimitSource,/<fieldset disabled=\{loading\}/);
assert.match(singleLimitSource,/if \(receiptError\) throw receiptError/);
assert.match(singleLimitSource,/Payment recorded\. Receipt delivery could not be confirmed/);
assert.match(singleLimitSource,/if \(savedNotice\) return/);
console.log('Single payment pending-write and receipt outcome checks passed');

assert.match(singleLimitSource,/withManualPaymentBatch\(\[paymentRow\], batchId\)/);
assert.match(singleLimitSource,/compareManualPaymentBatch\(batchRows, recorded \?\? \[\]\)/);
assert.match(singleLimitSource,/fresh.contact_id !== loadedInvoice.contactId/);
const singleRecovery=singleLimitSource.slice(singleLimitSource.indexOf('// A missing response'),singleLimitSource.indexOf('setLoadedInvoice(null);',singleLimitSource.indexOf('// A missing response')));
assert.match(singleRecovery,/\.eq\('organization_id', loadedInvoice.organizationId\)/);
assert.match(singleRecovery,/\.eq\('manual_payment_batch_id', batchId\)/);
assert.match(singleRecovery,/compareManualPaymentBatch\(expectedBatch, persisted \?\? \[\]\)/);
assert.doesNotMatch(singleRecovery,/\.insert\(|\.update\(|\.invoke\(/);
assert.match(singleLimitSource,/Batch reference: \$\{batchId\}/);
console.log('Single payment read-only batch confirmation checks passed');

assert.match(singleLimitSource,/const atomicManual = convenienceFee === 0 && Boolean\(loadedInvoice.contactId\)/);
assert.match(singleLimitSource,/paymentMethod === 'cash' \|\| \(paymentMethod === 'check' && referenceNumber.trim\(\) !== ''\)/);
assert.match(singleLimitSource,/supabase.rpc\('record_manual_invoice_payment_batch'/);
assert.match(singleLimitSource,/p_contact_id: loadedInvoice.contactId!/);
assert.match(singleLimitSource,/expected_due_cents: parsePaymentCents\(String\(fresh.amount_due\)\)/);
assert.match(singleLimitSource,/if \(transactionError\) throw transactionError/);
assert.match(singleLimitSource,/atomicManual\s*\? await supabase.from\('payments'\).select\(ledgerFields\)/);
console.log('Single payment eligible cash/check transaction checks passed');

assert.equal((receiptSource.match(/deliveryStatus: 'skipped'/g)||[]).length,2);
assert.equal((receiptSource.match(/deliveryStatus: 'accepted'/g)||[]).length,2);
assert.match(receiptSource,/bank_transfer: 'ACH \/ Bank Transfer'/);
assert.match(receiptSource,/included_pdf: Array.isArray\(emailPayload.attachments\)/);
for(const source of [bulkSource,singleLimitSource]){
  assert.match(source,/receiptResult\?\.deliveryStatus !== 'accepted'/);
  assert.match(source,/No receipt was sent because the customer email address was unavailable/);
}
console.log('Explicit receipt delivery outcome checks passed');

import { recordedPaymentBreakdown as singleBreakdown } from '../../supabase/functions/_shared/recorded-payment-breakdown.ts';
assert.deepEqual(singleBreakdown('103.00','3.00'),{grossAmount:103,recordedFee:3,appliedAmount:100});
assert.deepEqual(singleBreakdown('0.30','0.10'),{grossAmount:0.3,recordedFee:0.1,appliedAmount:0.2});
assert.deepEqual(singleBreakdown(0,null),{grossAmount:0,recordedFee:0,appliedAmount:0});
for(const value of ['', '1e2', '1.001', 1.001, true, [], {}, null, Infinity, -1, '90071992547409.92']) {
  assert.throws(()=>singleBreakdown(value,0));
  assert.throws(()=>breakdown([{amount:value}]));
}
for(const fee of ['',true,'1.001',-1,101]) assert.throws(()=>singleBreakdown(100,fee));
for(const balance of ['',true,[], '1.001',-1]) assert.throws(()=>receipt(['p1'],[{...ledger[0],invoice:{...ledger[0].invoice,amount_due:balance}}],'a','c'));
console.log('Persisted receipt exact currency validation checks passed');

assert.throws(()=>receipt(['p1','p2'],[ledger[0],{...ledger[1],manual_payment_batch_id:'batch-b'}],'a','c'));
assert.throws(()=>receipt(['p1','p2'],ledger.map(row=>({...row,manual_payment_batch_id:null})),'a','c'));
assert.throws(()=>receipt(['p1','p2'],[ledger[0],{...ledger[1],manual_payment_batch_id:null}],'a','c'));
assert.equal(receipt(['p1'],[{...ledger[0],manual_payment_batch_id:null}],'a','c').appliedAmount,100);
assert.match(preview,/manual_payment_batch_id, invoice:/);
console.log('Combined receipt immutable batch identity checks passed');

assert.throws(()=>receipt(['p1'],ledger,'a','c'));
assert.throws(()=>receipt(['p2'],ledger,'a','c'));
assert.match(preview,/const batchId = selectedRows\[0\]\?\.manual_payment_batch_id/);
assert.match(preview,/\.eq\('organization_id', organizationId\)\.eq\('manual_payment_batch_id', batchId\)/);
assert.match(preview,/\.limit\(101\)/);
assert.match(preview,/fullBatch.length > 100/);
assert.match(preview,/rows = fullBatch/);
console.log('Complete combined receipt batch checks passed');

assert.match(bulkSource,/setPreviewSelection\(\{ contactId, paymentIds: \[\.\.\.paymentByInvoice.values\(\)\] \}\)/);
assert.match(bulkSource,/Preview receipt \(no email\)/);
const receiptPreviewPath=bulkSource.slice(bulkSource.indexOf('async function loadReceiptPreview()'),bulkSource.indexOf('function requestClose()'));
assert.match(receiptPreviewPath,/bulkMode: true, previewOnly: true/);
assert.match(receiptPreviewPath,/data\?\.previewOnly !== true/);
assert.doesNotMatch(receiptPreviewPath,/\.insert\(|\.update\(|sendReceipt/);
assert.match(bulkSource,/sandbox="" referrerPolicy="no-referrer" srcDoc=\{receiptPreview.html\}/);
console.log('Recorded fee-bearing receipt preview interaction checks passed');
assert.match(bulkSource,/receiptPreview.selection === previewSelection/);

assert.match(bulkSource,/if \(convenienceFee > 0 \|\| !sendReceipt \|\| !contactEmail\)/);
assert.match(bulkSource,/if \(paymentIds.length <= 100\) setPreviewSelection/);
assert.match(bulkSource,/if \(confirmation.paymentIds.length <= 100\) setPreviewSelection\(\{ contactId, paymentIds: confirmation.paymentIds \}\)/);
assert.match(bulkSource,/if \(!reconciliationError && confirmation.status === 'matched'\)/);
console.log('Verified recovery and no-email receipt preview checks passed');

assert.match(singleLimitSource,/setPreviewSelection\(\{ invoiceId: invoice.id, contactId: loadedInvoice.contactId, paymentIds: \[paymentId\] \}\)/);
assert.match(singleLimitSource,/paymentIds: confirmation.paymentIds/);
assert.match(singleLimitSource,/if \(!sendReceipt \|\| !hasEmail\)/);
const singlePreviewPath=singleLimitSource.slice(singleLimitSource.indexOf('async function loadReceiptPreview()'),singleLimitSource.indexOf('function requestClose()'));
assert.match(singlePreviewPath,/bulkMode: true, previewOnly: true/);
assert.match(singlePreviewPath,/previewSelection.invoiceId !== invoice.id/);
assert.doesNotMatch(singlePreviewPath,/\.insert\(|\.update\(|sendReceipt/);
assert.match(singleLimitSource,/receiptPreview.selection === previewSelection/);
console.log('Single recorded payment no-email receipt preview checks passed');

assert.equal(receiptData.currentBalance,20);
assert.deepEqual(receipt(['p2','p1'],ledger,'a','c').bulkSummary.map(row=>row.paymentId),['p2','p1']);
const centsLedger=ledger.map((row,i)=>({...row,invoice:{...row.invoice,amount_due:i?'0.20':'0.10'}}));
assert.equal(receipt(['p1','p2'],centsLedger,'a','c').currentBalance,0.3);
assert.match(renderReceipt(receiptData),/<tfoot>.*\$300.00.*\$20.00/);
assert.match(renderReceipt(receiptData),/Balances reflect the current invoice records/);
assert.throws(()=>receipt(['p1','p2'],ledger.map(row=>({...row,invoice:{...row.invoice,amount_due:'90071992547409.91'}})),'a','c'));
console.log('Receipt current balance totals and stable ordering checks passed');
