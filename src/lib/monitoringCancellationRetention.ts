import { dateKey, shiftMonth, type MonitoringMovementRecord } from './monitoringMovement.ts';
import { isMonitoringAgreement, monitoringRmrCents, type MonitoringContractRate } from './monitoringPortfolio.ts';

export interface RetentionContract extends MonitoringMovementRecord, MonitoringContractRate {}
export interface CancellationDetails {
  id: string;
  status: string;
  final_billing_date: string | null;
  cancellation_reason: string | null;
}
export interface CancellationForm {
  id: string;
  contract_id: string;
  status: string;
  cancellation_reason: string | null;
  requested_end_date: string | null;
  contract_end_date: string | null;
}
export const CANCELLATION_REASON_LABELS = {
  found_better_company: 'Chose another provider',
  moving: 'Moving',
  not_using_enough: 'Insufficient use',
  found_better_price: 'Better price',
  financial_reasons: 'Financial reasons',
  switching_to_self_monitoring: 'Self-monitoring',
  other: 'Other recorded reason',
  unknown: 'Missing or conflicting reason',
} as const;
type Reason = keyof typeof CANCELLATION_REASON_LABELS;
type Stage = 'pending' | 'approved' | 'scheduled' | 'review';
const reasons = Object.keys(CANCELLATION_REASON_LABELS) as Reason[];
function reasonKey(value: string | null): Reason {
  const key=value?.trim();
  if(!key) return 'unknown';
  return Object.prototype.hasOwnProperty.call(CANCELLATION_REASON_LABELS,key) ? key as Reason : 'other';
}
function validDate(value: string | null) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? dateKey(value) : null;
}
function uniqueMap<T extends {id:string}>(rows:T[]) {
  const map=new Map<string,T>(),duplicates=new Set<string>();
  for(const row of rows) {
    if(map.has(row.id)) duplicates.add(row.id);
    map.set(row.id,row);
  }
  for(const id of duplicates) map.delete(id);
  return {map,duplicates};
}

/** Counts recorded agreement risk, not predictions, saved accounts or billing instructions. */
export function summarizeCancellationRetention(
  contracts: RetentionContract[], details: CancellationDetails[], forms: CancellationForm[], now=new Date(),
) {
  const today=dateKey(now.toISOString())!;
  const currentMonth=today.slice(0,7);
  const firstDay=shiftMonth(currentMonth,-12)+'-01',currentStart=currentMonth+'-01';
  const horizon=new Date(today+'T00:00:00Z');
  horizon.setUTCDate(horizon.getUTCDate()+30);
  const through=horizon.toISOString().slice(0,10);
  const eligible=contracts.filter(c=>isMonitoringAgreement(c) && ['active','cancelled'].includes(c.status));
  const {map:contractMap,duplicates}=uniqueMap(eligible);
  const {map:detailMap}=uniqueMap(details);
  const {map:formMap,duplicates:duplicatedForms}=uniqueMap(forms);
  const byContract=new Map<string,CancellationForm[]>();
  const duplicateFormContracts=new Set(forms.filter(f=>duplicatedForms.has(f.id)).map(f=>f.contract_id));
  for(const f of formMap.values()) {
    const group=byContract.get(f.contract_id)??[];
    group.push(f);byContract.set(f.contract_id,group);
  }
  const breakdown=Object.fromEntries(reasons.map(key=>[key,{last12:0,mtd:0}])) as Record<Reason,{last12:number;mtd:number}>;
  const term={early:0,atOrAfter:0,unknown:0};
  const stages:Record<Stage,number>={pending:0,approved:0,scheduled:0,review:0};
  let verified=0,atRisk=0,knownRiskRmr=0,unknownRiskRates=0,dueNext30=0,pastDue=0,unverified=duplicates.size,completed=0,currentCompleted=0;
  for(const c of contractMap.values()) {
    const d=detailMap.get(c.id);
    const requests=byContract.get(c.id)??[];
    const start=dateKey(c.activated_at),end=dateKey(c.cancelled_at);
    if(!d || d.status!==c.status || !start || start>today ||
      (c.status==='cancelled' && (!end || end<start || end>today)) ||
      (c.status==='active' && c.cancelled_at!==null)) {unverified++;continue;}
    verified++;
    const scheduled=validDate(d.final_billing_date);
    const hasInvalidScheduled=d.final_billing_date!==null && (!scheduled || scheduled<start);
    const duplicateForm=duplicateFormContracts.has(c.id);
    if(c.status==='cancelled') {
      if(!end || end<firstDay) continue;
      const inCurrent=end>=currentStart;
      const matches=scheduled && !hasInvalidScheduled?requests.filter(f=>f.status==='completed' && f.requested_end_date===scheduled):[];
      // Never guess which of multiple completed forms caused a termination.
      const ambiguous=duplicateForm || matches.length>1 || hasInvalidScheduled;
      const matched=!ambiguous && matches.length===1?matches[0]:null;
      const key=ambiguous?'unknown':reasonKey(matched?.cancellation_reason??d.cancellation_reason);
      if(inCurrent) {breakdown[key].mtd++;currentCompleted++;}
      else {
        breakdown[key].last12++;completed++;
        const termEnd=matched?validDate(matched.contract_end_date):null;
        if(matched && scheduled && termEnd && termEnd>=start) {
          if(scheduled<termEnd) term.early++;else term.atOrAfter++;
        } else term.unknown++;
      }
      if(ambiguous) unverified++;
      continue;
    }
    const open=requests.filter(f=>['pending','approved'].includes(f.status));
    const completedForms=requests.filter(f=>f.status==='completed');
    let stage:Stage|null=null;
    if(hasInvalidScheduled || duplicateForm || (completedForms.length>0 && !scheduled)) stage='review';
    else if(scheduled) {
      stage='scheduled';
      if(scheduled<today) pastDue++;
      else if(scheduled<=through) dueNext30++;
      if(open.length || (completedForms.length && !completedForms.some(f=>f.requested_end_date===scheduled))) unverified++;
    } else if(open.length>1 || open.some(f=>{const requested=validDate(f.requested_end_date);return !requested || requested<start;})) stage='review';
    else if(open.length===1) stage=open[0].status==='pending'?'pending':'approved';
    if(!stage) continue;
    if(stage==='review') unverified++;
    atRisk++;stages[stage]++;
    const cents=monitoringRmrCents(c);
    if(cents===null || !Number.isSafeInteger(cents) || cents<0) unknownRiskRates++;
    else knownRiskRmr+=cents;
  }
  return {breakdown,term,stages,verified,atRisk,knownRiskRmr,unknownRiskRates,dueNext30,pastDue,unverified,completed,currentCompleted,through};
}
