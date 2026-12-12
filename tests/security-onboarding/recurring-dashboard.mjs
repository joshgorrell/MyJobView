import assert from 'node:assert/strict';
import { subscriptionEstimate } from '../../src/lib/recurringDashboardMetrics.ts';
const plan = { amount: 120, billing_frequency: 'monthly' };
const sub = (extra = {}) => ({ custom_amount: null, recurring_plans: plan, ...extra });
assert.equal(subscriptionEstimate(sub({custom_amount: 0})).mrr, 0);
assert.equal(subscriptionEstimate(sub({calendar_billing_months: 3})).mrr, 40);
assert.equal(subscriptionEstimate(sub({calendar_billing_months: 12})).mrr, 10);
assert.equal(subscriptionEstimate(sub({calendar_billing_months: 2})), null);
assert.equal(subscriptionEstimate(sub({custom_amount: -1})), null);
assert.equal(subscriptionEstimate(sub({recurring_plans: null})), null);
assert.equal(subscriptionEstimate(sub({billing_interval_days: 0})), null);
assert.equal(Array.from({length: 1201}, () => subscriptionEstimate(sub()).mrr).reduce((a,b)=>a+b,0),144120);
console.log('Recurring dashboard estimate tests passed');

const { summarizeMonitoringBillingLinks } = await import('../../src/lib/recurringDashboardMetrics.ts');
const { loadAppliedMonitoringRates, summarizeMonitoringRates, withAppliedMonitoringRates } = await import('../../src/lib/monitoringPortfolio.ts');
const { readFileSync } = await import('node:fs');
const agreement = (id, subscription_id, extra = {})=>({
  id, subscription_id, contact_id:'customer', agreement_type:'monitoring', monthly_price:45, mail_invoice_fee:5, ...extra,
});
const securitySub = (id, extra = {})=>({id,contact_id:'customer',recurring_plans:{plan_type:'security_contract'},...extra});
const contracts = [
  agreement('a','sa'), agreement('b','sb'), agreement('c',null),
  agreement('d','missing'), agreement('e','wrong_customer'),
  agreement('f','vip'), agreement('g','shared'), agreement('h','shared'),
  agreement('i','unknown_plan'), agreement('j','no_customer',{contact_id:null}),
  agreement('non-monitoring','maintenance',{agreement_type:'maintenance'}),
  agreement('legacy','legacy',{agreement_type:null}),
];
const subscriptions = [
  securitySub('sa'),securitySub('sb'),securitySub('legacy'),
  securitySub('wrong_customer',{contact_id:'other'}),
  securitySub('vip',{recurring_plans:{plan_type:'vip_plan'}}),
  securitySub('shared'),securitySub('unknown_plan',{recurring_plans:null}),
  securitySub('no_customer',{contact_id:null}),securitySub('maintenance'),
];
assert.deepEqual(summarizeMonitoringBillingLinks(contracts,subscriptions),{linked:3,unverified:8});
assert.equal(summarizeMonitoringBillingLinks(contracts,subscriptions).linked+summarizeMonitoringBillingLinks(contracts,subscriptions).unverified,summarizeMonitoringRates(contracts).count);
assert.deepEqual(summarizeMonitoringBillingLinks([],subscriptions),{linked:0,unverified:0});
assert.deepEqual(summarizeMonitoringBillingLinks([agreement('a','sa'),agreement('non-monitoring','sa',{agreement_type:'maintenance'})],subscriptions),{linked:0,unverified:1});
const manyContracts = Array.from({length:1201},(_,i)=>agreement(String(i),String(i)));
const manySubs = manyContracts.map(c=>securitySub(c.id));
assert.deepEqual(summarizeMonitoringBillingLinks(manyContracts,manySubs),{linked:1201,unverified:0});

// Rate history spans pages; the current amount must replace the signed amount
// only for actually applied changes. The monthly fee is already excluded by RPC.
const rows = manyContracts.map(c=>({contract_id:c.id,current_monthly_cents:5000}));
const offsets = [];
const applications = await loadAppliedMonitoringRates(async offset=>{
  offsets.push(offset);
  return {data:rows.slice(offset,offset+500),error:null};
});
assert.deepEqual(offsets,[0,500,1000]);
assert.deepEqual(summarizeMonitoringRates(withAppliedMonitoringRates(manyContracts,applications)),{cents:6005000,count:1201,unknownCount:0});
assert.deepEqual(summarizeMonitoringRates(withAppliedMonitoringRates(contracts.slice(0,2),[{contract_id:'a',current_monthly_cents:5000}])),{cents:9000,count:2,unknownCount:0});
assert.deepEqual(summarizeMonitoringRates(withAppliedMonitoringRates(contracts.slice(0,2),[{contract_id:'a',current_monthly_cents:5000},{contract_id:'a',current_monthly_cents:5500}])),{cents:4000,count:2,unknownCount:1});
await assert.rejects(loadAppliedMonitoringRates(async()=>({data:null,error:null})),/Unexpected applied monitoring rate history/);
await assert.rejects(loadAppliedMonitoringRates(async()=>({data:{},error:null})),/Unexpected applied monitoring rate history/);
assert.deepEqual(await loadAppliedMonitoringRates(async()=>({data:[],error:null})),[]);
const denied = new Error('Rate history unavailable');
await assert.rejects(loadAppliedMonitoringRates(async offset=>offset===0?{data:rows.slice(0,500),error:null}:{data:null,error:denied}),e=>e===denied);
assert.deepEqual(summarizeMonitoringRates(withAppliedMonitoringRates(contracts.slice(0,2),null)),{cents:0,count:2,unknownCount:2});
const dashboard = readFileSync(new URL('../../src/components/Recur/RecurringDashboard.tsx',import.meta.url),'utf8');
assert.match(dashboard,/monitoring_rate_application_history',\{p_organization_id:organizationId\}/);
assert.match(dashboard,/\.order\('period_start'\)\.order\('proposal_id'\)\.range\(offset,offset\+499\)/);
assert.match(dashboard,/summarizeMonitoringRates\(withAppliedMonitoringRates\(contracts,applications\)\)/);
assert.match(dashboard,/rateError \|\| \(contracted\.count>0 && contracted\.unknownCount===contracted\.count\)\?'—'/);
assert.match(dashboard,/summarizeMonitoringBillingLinks\(contracts,subscriptions\)/);
console.log('Recurring dashboard applied rate and active billing link regressions passed');
