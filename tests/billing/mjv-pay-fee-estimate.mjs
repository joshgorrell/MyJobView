import assert from 'node:assert/strict';
import { estimateDealerProcessingFee as estimate } from '../../src/lib/mjvPayFeeEstimate.mjs';
const pricing={card_basis_points:290,card_fixed_cents:30,ach_basis_points:80,ach_fixed_cents:0,ach_cap_cents:500};
assert.equal(estimate(10000,'card',pricing),320);
assert.equal(estimate(10000,'ach',pricing),80);
assert.equal(estimate(100000,'ach',pricing),500);
assert.throws(()=>estimate(0,'card',pricing));
assert.throws(()=>estimate(100,'wire',pricing));
console.log('Dealer fee estimates passed');
