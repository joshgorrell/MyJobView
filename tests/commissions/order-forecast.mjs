import assert from 'node:assert/strict';
import { estimateOrderCommission } from '../../src/lib/compensationOrderForecast.ts';
const rows = [{invoice_id:'a',invoice_total:400},{invoice_id:'a',invoice_total:400},{invoice_id:null}];
assert.deepEqual(estimateOrderCommission(1000,-100,rows,6),{totalInvoiced:400,unbilled:500,potential:30});
assert.equal(estimateOrderCommission(1000,200,rows,6).potential,48);
assert.equal(estimateOrderCommission(100,-200,rows,6).potential,0);
