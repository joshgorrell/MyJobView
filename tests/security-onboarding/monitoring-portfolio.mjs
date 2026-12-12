import assert from 'node:assert/strict';
import { monitoringProfitability } from '../../src/lib/monitoringProfitability.ts';
import { summarizeMonitoringRates, monitoringRmrCents, withAppliedMonitoringRates, loadMonitoringProjection } from '../../src/lib/monitoringPortfolio.ts';
const rate = (monthly_price, mail_invoice_fee = 0, agreement_type = 'monitoring') => ({monthly_price, mail_invoice_fee, agreement_type});
assert.equal(monitoringRmrCents(rate(54.95, 5)), 4995);
assert.equal(monitoringRmrCents(rate(30, 0, 'maintenance')), 0);
assert.equal(monitoringRmrCents(rate(null)), null);
assert.equal(monitoringRmrCents(rate(0)), 0);
assert.equal(monitoringRmrCents(rate(2, 5)), null);
assert.equal(monitoringRmrCents(rate(25, 0, null)), 2500);
assert.deepEqual(summarizeMonitoringRates([rate(54.95, 5),rate(30),rate(10,0,'equipment_warranty'),rate(null)]),{cents:7995,unknownCount:1,count:3});
assert.deepEqual(summarizeMonitoringRates(Array.from({length: 1200},()=>rate(49.95))),{cents:5994000,unknownCount:0,count:1200});
const signed=[{id:'a',...rate(45,5)},{id:'b',...rate(30)},{id:'c',...rate(55,5)}];
const current=withAppliedMonitoringRates(signed,[{contract_id:'a',current_monthly_cents:5000},{contract_id:'a',current_monthly_cents:5000},{contract_id:'c',current_monthly_cents:null}]);
assert.deepEqual(summarizeMonitoringRates(current),{cents:8000,unknownCount:1,count:3});
assert.equal(monitoringRmrCents(current[0]),5000);
assert.equal(current[0].monthly_price,45);
assert.equal(monitoringRmrCents(current[1]),3000);
assert.equal(monitoringRmrCents(current[2]),null);
assert.deepEqual(summarizeMonitoringRates(withAppliedMonitoringRates(signed,null)),{cents:0,unknownCount:3,count:3});
assert.equal(monitoringRmrCents(withAppliedMonitoringRates(signed,[{contract_id:'a',current_monthly_cents:5000},{contract_id:'a',current_monthly_cents:5500}])[0]),null);
assert.equal(monitoringRmrCents({...rate(40),current_monthly_cents:0}),0);
assert.equal(monitoringProfitability(monitoringRmrCents(current[0]),[{monthlyDefaultCents:1000,monthlyOverrideCents:null}],200,300).grossProfitCents,3500);
assert.equal(monitoringProfitability(monitoringRmrCents(current[2]),[{monthlyDefaultCents:1000,monthlyOverrideCents:null}],200,300).grossProfitCents,null);
console.log('Monitoring portfolio rate tests passed');

const {summarizeRevenueMovement}=await import('../../src/lib/monitoringRevenueMovement.ts');
const rNow=new Date('2026-12-11T16:00:00Z');
const rc=(id,start,price=50,end=null)=>({id,activated_at:start,cancelled_at:end,status:end?'cancelled':'active',...rate(price,5)});
const ra=(id,contract_id,period_start,current_monthly_cents)=>({proposal_id:id,contract_id,period_start,applied_at:period_start+'T16:00:00Z',current_monthly_cents});
const rp=(id,contract_id,original_monthly_cents,proposed_monthly_cents)=>({id,contract_id,original_monthly_cents,proposed_monthly_cents});
const rContracts=[rc('old','2024-01-01',55),rc('lost','2025-01-01',45,'2026-07-10'),rc('new','2026-03-02',35),rc('new-lost','2026-05-02',25,'2026-08-03'),rc('mtd','2026-12-01',65),rc('old-cancelled','2024-01-01',40,'2025-11-30'),{...rc('other','2026-01-01'),agreement_type:'maintenance'},{...rc('pending','2026-01-01'),status:'approved'}];
const rApps=[ra('a','old','2025-10-01',6500),ra('b','old','2026-02-01',6500),ra('c','lost','2026-04-01',4500),ra('d','old','2026-12-01',6500)];
const rProposals=[rp('a','old',5000,5500),rp('b','old',5500,6000),rp('c','lost',4000,4500),rp('d','old',6000,6500),rp('unapplied','new',3000,5000)];
const revenue=summarizeRevenueMovement(rContracts,rApps,rProposals,rNow);
assert.deepEqual(revenue.totals,{newRmr:5000,lostRmr:6500,rateIncrease:1000});
assert.equal(revenue.opening,9500);
assert.equal(revenue.closing,9000);
assert.equal(revenue.net,-500);
assert.equal(revenue.current.newRmr,6000);
assert.equal(revenue.current.rateIncrease,500);
assert.equal(revenue.current.closing,15500);
assert.equal(revenue.verified,6);
assert.equal(revenue.unverified,0);
for(const m of [...revenue.months,revenue.current]) assert.equal(m.opening+m.newRmr+m.rateIncrease-m.lostRmr,m.closing);
assert.equal(revenue.months.length,12);
assert.equal(revenue.months[0].month,'2025-12');
assert.equal(summarizeRevenueMovement([rc('boundary','2026-12-01T02:00:00Z')],[],[],rNow).months.at(-1).newRmr,4500);
assert.equal(summarizeRevenueMovement([rc('zero','2026-04-01',5)],[],[],rNow).verified,1);
for(const [contracts,apps,proposals] of [
  [[rc('bad',null)],[],[]],
  [[rc('bad','2026-02-30')],[],[]],
  [[rc('bad','2026-02-30T15:00:00Z')],[],[]],
  [[rc('bad','2026-12-20')],[],[]],
  [[rc('bad','2026-04-01',null)],[],[]],
  [[rc('bad','2026-04-01',3)],[],[]],
  [[rc('bad','2026-04-01'),rc('bad','2026-08-01')],[],[]],
  [[rc('bad','2026-01-01')],[ra('a','bad','2026-02-01',5000)],[]],
  [[rc('bad','2026-01-01')],[ra('a','bad','2026-02-01',5000)],[rp('a','other',4500,5000)]],
  [[rc('bad','2026-01-01')],[ra('a','bad','2026-02-01',5000)],[rp('a','bad',4000,5000)]],
  [[rc('bad','2026-01-01')],[ra('a','bad','2026-02-01',null)],[rp('a','bad',4500,5000)]],
  [[rc('bad','2026-01-01')],[ra('a','bad','2026-02-01',5000),ra('a','bad','2026-02-01',5000)],[rp('a','bad',4500,5000)]],
  [[rc('bad','2026-01-01',50,'2026-02-01')],[ra('a','bad','2026-02-01',5000)],[rp('a','bad',4500,5000)]],
  [[rc('bad','2026-01-01')],[ra('a','bad','2027-01-01',5000)],[rp('a','bad',4500,5000)]],
  [[],[ra('a','unknown','2026-01-01',5000)],[rp('a','unknown',4500,5000)]],
]) {
  const result=summarizeRevenueMovement(contracts,apps,proposals,rNow);
  assert.equal(result.unverified,1);
  assert.equal(result.verified,0);
  assert.deepEqual(result.totals,{newRmr:0,lostRmr:0,rateIncrease:0});
}
console.log('Monitoring recurring revenue movement regression passed');



const optional=['monthly_default_cost_cents'];
const normalize=row=>({...row,cost:null});
let calls=[];
const missing={code:'42703',message:'column provider.monthly_default_cost_cents does not exist'};
const result=await loadMonitoringProjection(async (full,offset)=>{
  calls.push([full,offset]);
  if(full && offset===0) return {data:Array.from({length:500},(_,id)=>({id,cost:100})),error:null};
  if(full) return {data:null,error:missing};
  return {data:[{id:42}],error:null};
},optional,normalize);
assert.deepEqual(calls,[[true,0],[true,500],[false,0]]);
assert.deepEqual(result,{rows:[{id:42,cost:null}],extended:false});
for(const err of [{code:'42501',message:'permission denied monthly_default_cost_cents'},{code:'42703',message:'column organization_id does not exist'},{code:'PGRST201',message:'ambiguous relationship'}]) {
  let retries=0;
  await assert.rejects(loadMonitoringProjection(async()=>{retries++;return {data:null,error:err}},optional,normalize),e=>e===err);
  assert.equal(retries,1);
}
assert.deepEqual(await loadMonitoringProjection(async()=>({data:[{id:1,cost:200}],error:null}),optional,normalize),{rows:[{id:1,cost:200}],extended:true});
assert.deepEqual(await loadMonitoringProjection(async(full)=>full?{data:null,error:{code:'PGRST204',message:"Could not find the 'monthly_default_cost_cents' column in the schema cache"}}:{data:[],error:null},optional,normalize),{rows:[],extended:false});
const baseError={code:'42501',message:'base permission denied'};
await assert.rejects(loadMonitoringProjection(async(full)=>({data:null,error:full?missing:baseError}),optional,normalize),e=>e===baseError);
console.log('Monitoring optional-schema compatibility tests passed');

const {summarizeMonitoringMovement}=await import('../../src/lib/monitoringMovement.ts');
const active=(id,start,agreement_type='monitoring')=>({id,status:'active',agreement_type,activated_at:start,cancelled_at:null});
const cancelled=(id,start,end)=>({...active(id,start),status:'cancelled',cancelled_at:end});
const now=new Date('2026-12-11T16:00:00Z');
const records=[
  active('old','2024-11-01'),cancelled('old-lost','2024-11-01','2026-06-15'),
  cancelled('before','2024-11-01','2025-11-30'),active('new','2026-04-01'),
  cancelled('new-lost','2026-07-01','2026-10-01'),active('current','2026-12-01'),
  cancelled('current-lost','2024-11-01','2026-12-01'),active('maintenance','2026-02-01','maintenance'),
  {...active('pending','2026-02-01'),status:'approved'},
];
const movement=summarizeMonitoringMovement(records,now);
assert.deepEqual(movement.totals,{activated:2,cancelled:2});
assert.equal(movement.opening,3);
assert.equal(movement.openingCohortLost,1);
assert.ok(Math.abs(movement.openingCohortLossPercent-100/3)<1e-8);
assert.equal(movement.net,0);
assert.equal(movement.months.length,12);
assert.deepEqual(movement.months[0],{month:'2025-12',activated:0,cancelled:0});
assert.deepEqual(movement.current,{month:'2026-12',activated:1,cancelled:1});
const incomplete=summarizeMonitoringMovement([...records,active('missing',null),cancelled('reversed','2026-06-01','2026-05-01'),cancelled('future','2026-06-01','2027-01-01'),{...active('inconsistent','2024-01-01'),cancelled_at:'2026-05-01'}],now);
assert.equal(incomplete.unverified,4);
assert.equal(incomplete.openingCohortLossPercent,null);
assert.deepEqual(incomplete.totals,movement.totals);
assert.equal(summarizeMonitoringMovement([],now).openingCohortLossPercent,null);
// 02:00 UTC on Dec 1 is still Nov 30 in the reporting timezone.
const boundary=summarizeMonitoringMovement([active('boundary','2026-12-01T02:00:00Z')],now);
assert.equal(boundary.months.at(-1).activated,1);
assert.equal(boundary.current.activated,0);
assert.equal(summarizeMonitoringMovement([active('bad','2026-02-30')],now).unverified,1);
assert.equal(summarizeMonitoringMovement([active('future','2026-12-20')],now).unverified,1);
console.log('Monitoring growth and attrition regression passed');


const {summarizeCancellationRetention}=await import('../../src/lib/monitoringCancellationRetention.ts');
const tNow=new Date('2026-12-11T16:00:00Z');
const tc=(id,start='2024-01-01',end=null,monthly_price=55)=>({id,status:end?'cancelled':'active',activated_at:start,cancelled_at:end,agreement_type:'monitoring',monthly_price,mail_invoice_fee:5});
const td=(id,status='active',final_billing_date=null,cancellation_reason=null)=>({id,status,final_billing_date,cancellation_reason});
const tf=(id,contract_id,status,requested_end_date,cancellation_reason='moving',contract_end_date=null)=>({id,contract_id,status,requested_end_date,cancellation_reason,contract_end_date});
const tContracts=[
  tc('pending'),{...tc('approved'),current_monthly_cents:7500},tc('scheduled'),tc('past-due'),tc('later'),
  {...tc('unknown-rate'),current_monthly_cents:null},tc('clean'),tc('rejected'),
  tc('early','2024-01-01','2026-04-15'),tc('late','2024-01-01','2026-08-01'),
  tc('legacy','2024-01-01','2026-11-30'),tc('mtd','2023-01-01','2026-12-01'),
  tc('old','2023-01-01','2025-11-30'),{...tc('other'),agreement_type:'maintenance'},{...tc('draft'),status:'approved'},
];
const tDetails=[
  ...['pending','approved','unknown-rate','clean','rejected'].map(id=>td(id)),
  td('scheduled','active','2026-12-25'),td('past-due','active','2026-12-10'),td('later','active','2027-02-01'),
  td('early','cancelled','2026-04-15','some custom reason'),td('late','cancelled','2026-08-01','other'),
  td('legacy','cancelled',null,'found_better_price'),td('mtd','cancelled',null,'free text'),
  td('old','cancelled',null,'moving'),td('other'),td('draft','approved'),
];
const tForms=[
  tf('p','pending','pending','2027-01-01'),tf('a','approved','approved','2027-01-01'),
  tf('s','scheduled','completed','2026-12-25'),tf('past','past-due','completed','2026-12-10'),
  tf('later','later','completed','2027-02-01'),tf('unknown','unknown-rate','pending','2027-01-01'),
  tf('reject','rejected','rejected','2027-01-01'),tf('e','early','completed','2026-04-15','moving','2027-01-01'),
  tf('l','late','completed','2026-08-01','other','2025-08-01'),tf('n','other','pending','2027-01-01'),
];
const retention=summarizeCancellationRetention(tContracts,tDetails,tForms,tNow);
assert.deepEqual(retention.stages,{pending:2,approved:1,scheduled:3,review:0});
assert.equal(retention.atRisk,6);
assert.equal(retention.knownRiskRmr,27500);
assert.equal(retention.unknownRiskRates,1);
assert.equal(retention.dueNext30,1);
assert.equal(retention.pastDue,1);
assert.equal(retention.completed,3);
assert.equal(retention.currentCompleted,1);
assert.deepEqual(retention.breakdown.moving,{last12:1,mtd:0});
assert.deepEqual(retention.breakdown.other,{last12:1,mtd:1});
assert.equal(retention.breakdown.found_better_price.last12,1);
assert.deepEqual(retention.term,{early:1,atOrAfter:1,unknown:1});
assert.equal(retention.unverified,0);
assert.equal(retention.through,'2027-01-10');
const ambiguous=summarizeCancellationRetention(
  [tc('dup'),tc('dup'),tc('missing-detail'),tc('review'),tc('bad-schedule'),tc('multiple'),tc('bad-date','2026-02-30T14:00:00Z'),tc('bad-reason','2024-01-01','2026-11-01')],
  [td('dup'),td('review'),td('bad-schedule','active','2026-02-30'),td('multiple'),td('bad-date'),td('bad-reason','cancelled','2026-11-01','moving')],
  [tf('completed','review','completed','2026-12-25'),tf('1','multiple','pending','2026-12-25'),tf('2','multiple','approved','2026-12-25'),tf('3','bad-reason','completed','2026-11-01','moving'),tf('4','bad-reason','completed','2026-11-01','other')],
  tNow);
assert.equal(ambiguous.atRisk,3);
assert.equal(ambiguous.stages.review,3);
assert.equal(ambiguous.unverified,7);
assert.equal(ambiguous.breakdown.unknown.last12,1);
assert.equal(ambiguous.term.unknown,1);
const boundaryRetention=summarizeCancellationRetention(
  [tc('boundary','2024-01-01','2026-12-01T02:00:00Z'),tc('today'),tc('horizon'),tc('beyond')],
  [td('boundary','cancelled',null,'moving'),td('today','active','2026-12-11'),td('horizon','active','2027-01-10'),td('beyond','active','2027-01-11')],[],tNow);
assert.equal(boundaryRetention.completed,1);
assert.equal(boundaryRetention.currentCompleted,0);
assert.equal(boundaryRetention.dueNext30,2);
assert.equal(boundaryRetention.pastDue,0);
assert.equal(boundaryRetention.atRisk,3);
const duplicateForm=summarizeCancellationRetention([tc('x')],[td('x')],[tf('same','x','pending','2027-01-01'),tf('same','x','pending','2027-01-01')],tNow);
assert.equal(duplicateForm.atRisk,1);assert.equal(duplicateForm.stages.review,1);assert.equal(duplicateForm.unverified,1);
assert.equal(summarizeCancellationRetention([tc('x')],[td('x','cancelled')],[],tNow).unverified,1);
assert.equal(summarizeCancellationRetention([],[],[],tNow).atRisk,0);
console.log('Monitoring cancellation retention regression passed');


const {buildAcquisitionReport,acquisitionSummaryCsv,acquisitionAgreementCsv}=await import('../../src/lib/monitoringAcquisition.ts');
const expNow=new Date('2026-12-11T16:00:00Z');
const expAgreement=(id,revenueCents,grossProfitCents,accountType='residential')=>({id,revenueCents,grossProfitCents,accountType,account_number:'SECRET_PROVIDER_ID',signature:'SECRET_SIGNATURE',customer:'PRIVATE_NAME'});
const expDoc=(contract_id,signature_evidence='electronic_document_recorded',overrides={})=>({contract_id,contract_number:'=PRIVATE_CONTRACT_'+contract_id,signature_evidence,customer_linked:true,property_recorded:true,term_recorded:true,activation_recorded:true,provider_linked:true,financing_recorded:true,signed_agreement_path:'PRIVATE_PATH',...overrides});
const expInput=[expAgreement('SECRET-A',5000,3200),expAgreement('SECRET-B',7500,null,'commercial'),expAgreement('SECRET-C',null,null,'=PRIVATE_FORMULA'),expAgreement('SECRET-D',0,-100)];
const expEvidence=[expDoc('SECRET-A'),expDoc('SECRET-B','paper_attachment_recorded',{provider_linked:false}),expDoc('SECRET-C','signature_only'),expDoc('SECRET-D','paper_original_recorded',{financing_recorded:false})];
const expReport=buildAcquisitionReport(expInput,expEvidence,expNow);
assert.equal(expReport.knownRmr,12500);
assert.equal(expReport.knownRates,3);
assert.equal(expReport.documentCount,2);
assert.equal(expReport.documentKnownRmr,12500);
assert.equal(expReport.documentKnownRates,2);
assert.equal(expReport.providerCount,3);
assert.equal(expReport.providerKnownRmr,5000);
assert.equal(expReport.gapCount,3);
assert.equal(expReport.gapKnownRmr,7500);
assert.equal(expReport.completeCostCount,2);
assert.equal(expReport.grossProfit,3100);
assert.equal(expReport.costCoveredRevenue,5000);
assert.equal(expReport.grossMargin,62);
assert.equal(expReport.top10Share,null);
assert.equal(expReport.rows[2].accountType,'unclassified');
assert.equal(expReport.rows[2].revenueCents,null);
assert.equal(expReport.rows[3].grossProfitCents,-100);
const many=Array.from({length:12},(_,i)=>expAgreement('many-'+i,1000*(i+1),0));
const manyReport=buildAcquisitionReport(many,many.map(x=>expDoc(x.id)),expNow);
assert.ok(Math.abs(manyReport.top10Share-(78000-3000)/78000*100)<1e-9);
assert.equal(buildAcquisitionReport([],[],expNow).knownRmr,0);
assert.equal(buildAcquisitionReport([expAgreement('x',null,100)],[expDoc('x')],expNow).knownRmr,null);
assert.equal(buildAcquisitionReport([expAgreement('x',null,100)],[expDoc('x')],expNow).grossProfit,null);
assert.equal(buildAcquisitionReport([expAgreement('x',1000,1200)],[expDoc('x')],expNow).grossProfit,null);
assert.equal(buildAcquisitionReport([expAgreement('x',1000,-50)],[expDoc('x')],expNow).grossProfit,-50);
assert.throws(()=>buildAcquisitionReport(expInput,expEvidence.slice(1),expNow),/do not match/);
assert.throws(()=>buildAcquisitionReport([expInput[0],expInput[0]],[expEvidence[0],expEvidence[0]],expNow),/do not match/);
assert.throws(()=>buildAcquisitionReport([expAgreement('x',1000,10)],[expDoc('x','unexpected')],expNow),/Unknown documentation evidence/);
const expHistory={movement:summarizeMonitoringMovement([],expNow),revenue:summarizeRevenueMovement([],[],[],expNow),retention:summarizeCancellationRetention([],[],[],expNow)};
const expDetailCsv=acquisitionAgreementCsv(expReport);
const expSummaryCsv=acquisitionSummaryCsv(expReport,expHistory);
for(const csv of [expDetailCsv,expSummaryCsv,JSON.stringify(expReport)]) {
  for(const secret of ['SECRET-','SECRET_PROVIDER_ID','SECRET_SIGNATURE','PRIVATE_NAME','PRIVATE_CONTRACT','PRIVATE_FORMULA','PRIVATE_PATH']) assert.ok(!csv.includes(secret));
}
assert.ok(expDetailCsv.includes('"Agreement 0001"'));
assert.ok(expDetailCsv.includes('"Review data unavailable","not verified","not verified","not verified"'));
assert.ok(expDetailCsv.includes('"-1.00"'));
assert.ok(expDetailCsv.includes('"unclassified",,'));
assert.ok(expSummaryCsv.includes('"Known monitoring RMR","125.00","USD/month"'));
assert.ok(expSummaryCsv.includes('"Gross margin on complete agreements","62.00","percent"'));
assert.ok(expSummaryCsv.includes('"Top 10 agreement RMR share",,"percent"'));
assert.ok(expSummaryCsv.includes('"2026-12 MTD","Recorded activations"'));
assert.ok(expSummaryCsv.includes('"2026-12 MTD","Closing RMR"'));
assert.ok(acquisitionSummaryCsv(expReport,{...expHistory,revenue:null,retention:null}).includes('"Recurring revenue history",,"","Unavailable"'));
assert.throws(()=>acquisitionSummaryCsv(expReport,{...expHistory,movement:{...expHistory.movement,months:[{...expHistory.movement.months[0],month:'=PRIVATE_FORMULA'}]}}),/Invalid reporting month/);
console.log('Monitoring acquisition snapshot and redacted export regression passed');

const ownershipReview=(contract_id,review_status,values={})=>({contract_id,review_status,
  evidence_token:'PRIVATE_REVISION_TOKEN',review_revision:'PRIVATE_REVISION_ID',holder_status:null,assignment_status:null,equipment_status:null,reviewed_at:null,
  evidence_reference:'PRIVATE_EVIDENCE_REFERENCE',...values});
const ownership=[ownershipReview('SECRET-A','current',{holder_status:'dealer',assignment_status:'consent_required',equipment_status:'third_party'}),
  ownershipReview('SECRET-B','current',{holder_status:'unknown',assignment_status:'restricted',equipment_status:'mixed'}),
  ownershipReview('SECRET-C','stale'),ownershipReview('SECRET-D','missing_evidence')];
const reviewedReport=buildAcquisitionReport(expInput,expEvidence,expNow,ownership);
assert.equal(reviewedReport.ownershipAvailable,true);
assert.equal(reviewedReport.ownershipGapCount,3);
assert.equal(reviewedReport.ownershipGapKnownRmr,7500);
assert.equal(reviewedReport.ownershipGapKnownRates,2);
assert.equal(reviewedReport.restrictedCount,2);
assert.equal(reviewedReport.restrictedKnownRmr,12500);
assert.equal(reviewedReport.restrictedKnownRates,2);
assert.equal(reviewedReport.rows[2].holder,null);
assert.equal(expReport.ownershipAvailable,false);
assert.equal(expReport.ownershipGapCount,null);
assert.equal(buildAcquisitionReport([],[],expNow,[]).ownershipGapCount,0);
assert.equal(buildAcquisitionReport([expAgreement('x',null,null)],[expDoc('x')],expNow,[ownershipReview('x','unreviewed')]).ownershipGapKnownRmr,null);
assert.throws(()=>buildAcquisitionReport(expInput,expEvidence,expNow,ownership.slice(1)),/do not match/);
assert.throws(()=>buildAcquisitionReport(expInput,expEvidence,expNow,[ownership[0],ownership[0],...ownership.slice(2)]),/do not match/);
assert.throws(()=>buildAcquisitionReport(expInput,expEvidence,expNow,[{...ownership[0],holder_status:'=PRIVATE_FORMULA'},...ownership.slice(1)]),/do not match/);
assert.throws(()=>buildAcquisitionReport(expInput,expEvidence,expNow,[...ownership.slice(0,2),{...ownership[0],contract_id:'SECRET-C'},ownership[3]]),/do not match/);
assert.throws(()=>buildAcquisitionReport(expInput,expEvidence,expNow,[...ownership.slice(0,2),{...ownership[2],assignment_status:'permitted'},ownership[3]]),/do not match/);
assert.throws(()=>buildAcquisitionReport(expInput,expEvidence,expNow,[{...ownership[0],review_status:'unavailable'},...ownership.slice(1)]),/do not match/);
const reviewDetail=acquisitionAgreementCsv(reviewedReport);
const reviewSummary=acquisitionSummaryCsv(reviewedReport,expHistory);
for(const report of [reviewDetail,reviewSummary,JSON.stringify(reviewedReport)]) {
  for(const secret of ['PRIVATE_REVISION_TOKEN','PRIVATE_REVISION_ID','PRIVATE_EVIDENCE_REFERENCE','SECRET-','PRIVATE_NAME','PRIVATE_CONTRACT','PRIVATE_PATH']) assert.ok(!report.includes(secret));
}
assert.ok(reviewDetail.includes('"Current recorded review","Dealer","Consent required","Third party"'));
assert.ok(reviewDetail.includes('"Current recorded review","Not established","Restricted","Mixed ownership"'));
assert.ok(reviewDetail.includes('"Evidence changed — review again","not verified","not verified","not verified"'));
assert.ok(reviewSummary.includes('"Known RMR with ownership review gaps","75.00","USD/month"'));
assert.ok(reviewSummary.includes('"Known RMR with recorded transfer consent or restriction","125.00","USD/month"'));
assert.ok(expSummaryCsv.includes('"Ownership and transfer review",,"","Unavailable; no findings inferred"'));
console.log('Monitoring acquisition ownership review and redacted export regression passed');

const {valuationCohort,calculateMonitoringScenario}=await import('../../src/lib/monitoringValuation.ts');
assert.deepEqual(valuationCohort(expReport,'known'),{count:4,knownRates:3,unknownRates:1,rmr:12500,completeCosts:2,costCoveredRmr:5000,grossProfit:3100,outsideCohort:0});
assert.equal(valuationCohort(expReport,'reviewed'),null);
assert.deepEqual(valuationCohort(reviewedReport,'reviewed'),{count:0,knownRates:0,unknownRates:0,rmr:0,completeCosts:0,costCoveredRmr:null,grossProfit:null,outsideCohort:4});
const transferable=buildAcquisitionReport(expInput,expEvidence,expNow,[{...ownership[0],assignment_status:'permitted'},...ownership.slice(1)]);
assert.deepEqual(valuationCohort(transferable,'reviewed'),{count:1,knownRates:1,unknownRates:0,rmr:5000,completeCosts:1,costCoveredRmr:5000,grossProfit:3200,outsideCohort:3});
assert.equal(valuationCohort(buildAcquisitionReport([expAgreement('x',null,null)],[expDoc('x')],expNow),'known').rmr,null);
assert.deepEqual(calculateMonitoringScenario(3500000,'30','5'),{adjustedRmr:3325000,value:99750000,baseline:105000000,reductionImpact:5250000});
assert.deepEqual(calculateMonitoringScenario(1,'1.5','50'),{adjustedRmr:1,value:1,baseline:2,reductionImpact:1});
assert.deepEqual(calculateMonitoringScenario(100,'0','100'),{adjustedRmr:0,value:0,baseline:0,reductionImpact:0});
for(const input of ['', 'NaN','Infinity','1e3','-1','1.001','1001','35abc']) assert.equal(calculateMonitoringScenario(100,input,'0'),null);
for(const input of ['', 'NaN','-1','101','5.001']) assert.equal(calculateMonitoringScenario(100,'30',input),null);
assert.equal(calculateMonitoringScenario(null,'30','0'),null);
assert.equal(calculateMonitoringScenario(Number.MAX_SAFE_INTEGER,'1000','0'),null);
console.log('Monitoring valuation scenario regression passed');
