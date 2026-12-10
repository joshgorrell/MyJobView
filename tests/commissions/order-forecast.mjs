import assert from 'node:assert/strict';
import { estimateOrderCommission, resolveOrderSalesRate } from '../../src/lib/compensationOrderForecast.ts';
const rows = [{invoice_id:'a',invoice_total:400},{invoice_id:'a',invoice_total:400},{invoice_id:null}];
assert.deepEqual(estimateOrderCommission(1000,-100,rows,6),{totalInvoiced:400,unbilled:500,potential:30});
assert.equal(estimateOrderCommission(1000,200,rows,6).potential,48);
assert.equal(estimateOrderCommission(100,-200,rows,6).potential,0);

assert.equal(resolveOrderSalesRate('a','a',false,6,null),6);
assert.equal(resolveOrderSalesRate('a','a',false,6,{eligible_for_commissions:true,custom_sales_projects_rate:8}),8);
assert.equal(resolveOrderSalesRate('a','a',false,6,{eligible_for_commissions:true,custom_sales_projects_rate:0}),0);
assert.equal(resolveOrderSalesRate('a','a',false,6,{eligible_for_commissions:false,custom_sales_projects_rate:8}),0);
assert.equal(resolveOrderSalesRate('a','b',false,6,null),0);
assert.equal(resolveOrderSalesRate('a','b',true,6,null),6);
assert.equal(resolveOrderSalesRate(null,'a',true,6,null),0);
