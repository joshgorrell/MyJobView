import assert from 'node:assert/strict';
import { previewRateAdjustment, estimateInitialTermEnd } from '../../src/lib/monitoringRateAdjustments.ts';
const row={id:'a',monthlyRateCents:3500,status:'active',initialTermEnd:'2026-12-31',eligibility:'verified',earliestAllowedDate:'2027-02-01',paidThrough:'2027-01-31',excluded:false};
const date='2027-02-01';
const fixed={kind:'fixed',cents:200};
assert.equal(previewRateAdjustment(row,fixed,date).proposedRateCents,3700);
assert.equal(previewRateAdjustment(row,{kind:'percentage',basisPoints:500},date).incrementalRmrCents,175);
for(const change of [{eligibility:'unknown'},{excluded:true},{paidThrough:date},{paidThrough:null},{initialTermEnd:date},{earliestAllowedDate:null},{status:'cancelled'},{monthlyRateCents:null}]) assert.equal(previewRateAdjustment({...row,...change},fixed,date).proposedRateCents,null);
assert.equal(previewRateAdjustment(row,fixed,'2027-02-30').proposedRateCents,null);
assert.equal(previewRateAdjustment(row,{kind:'fixed',cents:-100},date).proposedRateCents,null);
assert.equal(Array.from({length:1201},(_,i)=>previewRateAdjustment({...row,id:String(i)},fixed,date).incrementalRmrCents).reduce((a,b)=>a+b,0),240200);
console.log('Monitoring rate adjustment preview tests passed');

assert.equal(estimateInitialTermEnd('2024-02-29',12),'2025-02-28');
assert.equal(estimateInitialTermEnd('2026-01-31',1),'2026-02-28');
assert.equal(estimateInitialTermEnd(null,12),null);
assert.equal(estimateInitialTermEnd('2026-02-30',12),null);
