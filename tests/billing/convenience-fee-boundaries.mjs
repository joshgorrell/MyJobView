import assert from 'node:assert/strict';
import { calculateConvenienceFee as quote, formatFeeLine } from '../../src/lib/convenienceFee.ts';
const cfg={cc_convenience_fee_enabled:true,cc_convenience_fee_type:'percentage',cc_convenience_fee_percentage:0.03,cc_convenience_fee_flat_amount:3,cc_convenience_fee_label:'Card Fee'};
assert.deepEqual(quote(100,'credit_card',cfg),{feeAmount:3,totalWithFee:103,label:'Card Fee',applies:true});
assert.equal(quote(10.29,'credit_card',cfg).totalWithFee,10.60);
assert.equal(quote(100,'credit_card',{...cfg,cc_convenience_fee_type:'flat'}).feeAmount,3);
for(const [amount,method,settings] of [[0,'credit_card',cfg],[100,'bank_transfer',cfg],[100,'ach',cfg],[100,'debit_card',cfg],[100,'apple_pay',cfg],[100,'credit_card',{...cfg,cc_convenience_fee_enabled:false}],[100,'credit_card',{...cfg,cc_convenience_fee_percentage:-0.03}],[100,'credit_card',{...cfg,cc_convenience_fee_percentage:Infinity}],[100,'credit_card',{...cfg,cc_convenience_fee_type:'unknown'}],[100,'credit_card',{...cfg,cc_convenience_fee_type:'flat',cc_convenience_fee_flat_amount:-3}],[0.01,'credit_card',cfg]]) {
  const result=quote(amount,method,settings);
  assert.equal(result.feeAmount,0);
  assert.equal(result.applies,false);
  assert.equal(formatFeeLine(result),'');
}
assert.equal(formatFeeLine(quote(100,'credit_card',cfg)),'Card Fee: +$3.00');

for (const method of ['google_pay', 'unknown']) {
  assert.equal(formatFeeLine(quote(100, method, cfg)), '');
}
for (const settings of [
  { ...cfg, cc_convenience_fee_percentage: 0 },
  { ...cfg, cc_convenience_fee_type: 'flat', cc_convenience_fee_flat_amount: 0 },
]) {
  assert.deepEqual(quote(100, 'credit_card', settings), {
    feeAmount: 0, totalWithFee: 100, label: '', applies: false,
  });
}

console.log('Convenience fee boundary checks passed');
