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
