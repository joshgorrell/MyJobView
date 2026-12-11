import assert from 'node:assert/strict';
import {monitoringRateNotice} from '../../src/lib/monitoringRateNotice.ts';
const input={customer:'Example Customer',originalCents:3495,proposedCents:3695,effectiveDate:'2027-03-01'};
const draft=monitoringRateNotice(input);
for(const value of ['Example Customer','$34.95','$36.95','2027-03-01']) assert.ok(draft.body.includes(value));
assert.throws(()=>monitoringRateNotice({...input,proposedCents:3495}));
assert.throws(()=>monitoringRateNotice({...input,effectiveDate:'2027-02-30'}));
assert.throws(()=>monitoringRateNotice({...input,originalCents:-1}));
console.log('Monitoring notice tests passed');
