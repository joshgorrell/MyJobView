import { isMonitoringAgreement, monitoringRmrCents, type MonitoringContractRate, type AppliedMonitoringRate } from './monitoringPortfolio.ts';

export interface RevenueMovementContract extends MonitoringContractRate {
  id: string;
  status: string;
  activated_at: string | null;
  cancelled_at: string | null;
}
export interface RevenueApplication extends AppliedMonitoringRate {
  proposal_id: string;
  period_start: string;
  applied_at: string;
}
export interface RevenueProposal {
  id: string;
  contract_id: string;
  original_monthly_cents: number;
  proposed_monthly_cents: number;
}
type Month = { month: string; opening: number; newRmr: number; lostRmr: number; rateIncrease: number; closing: number };
const centralDate = new Intl.DateTimeFormat('en-CA', {timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'});
function dateKey(value: string | null): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const d = new Date(value+'T00:00:00Z');
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === value ? value : null;
  }
  // Unzoned timestamps cannot be assigned to a business date reliably.
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return null;
  if (!dateKey(value.slice(0,10))) return null;
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return null;
  const parts = centralDate.formatToParts(d);
  return ['year','month','day'].map(key=>parts.find(p=>p.type===key)?.value).join('-');
}
function monthShift(month: string, delta: number): string {
  const [y,m]=month.split('-').map(Number);
  return new Date(Date.UTC(y,m-1+delta,1)).toISOString().slice(0,7);
}
function emptyMonth(month: string): Month {
  return {month, opening:0, newRmr:0, lostRmr:0, rateIncrease:0, closing:0};
}
function validCents(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Reconstruct recorded contracted RMR, not cash or a complete ledger.
 * Applied history supplies the effective billing period; immutable proposal
 * snapshots supply monthly rates, never cycle totals or unapplied proposals.
 * Exclude an agreement's entire movement when its history cannot be reconciled.
 */
export function summarizeRevenueMovement(
  contracts: RevenueMovementContract[],
  applications: RevenueApplication[],
  proposals: RevenueProposal[],
  now = new Date(),
) {
  const today=dateKey(now.toISOString())!;
  const currentMonth=today.slice(0,7);
  const firstMonth=monthShift(currentMonth,-12);
  const months=Array.from({length:13},(_,i)=>emptyMonth(monthShift(firstMonth,i)));
  const indexed=new Map(months.map(m=>[m.month,m]));
  const byContract=new Map<string,RevenueApplication[]>();
  const proposalById=new Map<string,RevenueProposal>();
  const ambiguousProposals=new Set<string>();
  for(const p of proposals) {
    if(proposalById.has(p.id)) ambiguousProposals.add(p.id);
    proposalById.set(p.id,p);
  }
  for(const a of applications) {
    const rows=byContract.get(a.contract_id)??[];
    rows.push(a); byContract.set(a.contract_id,rows);
  }
  const relevant=contracts.filter(c=>isMonitoringAgreement(c) && ['active','cancelled'].includes(c.status));
  const duplicates=new Set<string>(),seen=new Set<string>();
  for(const c of relevant) {
    if(seen.has(c.id)) duplicates.add(c.id);
    seen.add(c.id);
  }
  let verified=0,unverified=0,opening=0;
  for(const c of relevant) {
    // Count duplicated agreements once, without including any ambiguous amounts.
    if(duplicates.has(c.id)) {if(seen.delete(c.id)) unverified++;continue;}
    const start=dateKey(c.activated_at),end=dateKey(c.cancelled_at);
    const signed=monitoringRmrCents({...c,current_monthly_cents:undefined});
    if(!start || start>today || !validCents(signed) ||
      (c.status==='cancelled' && (!end || end<start || end>today)) ||
      (c.status==='active' && c.cancelled_at!==null)) {unverified++;continue;}
    const history=[...(byContract.get(c.id)??[])].sort((a,b)=>a.period_start.localeCompare(b.period_start));
    let rate=signed,previousDate='',bad=false;
    const events:{date:string;delta:number}[]=[];
    for(const a of history) {
      const p=proposalById.get(a.proposal_id);
      const when=dateKey(a.period_start),applied=dateKey(a.applied_at);
      if(!p || ambiguousProposals.has(a.proposal_id) || p.contract_id!==c.id ||
        !when || !/^\d{4}-\d{2}-01$/.test(a.period_start) || when<=previousDate ||
        when<=start || when>today || (end && when>=end) ||
        !applied || !a.applied_at.includes('T') || applied<when || applied>today || new Date(a.applied_at)>now ||
        !validCents(p.original_monthly_cents) || !validCents(p.proposed_monthly_cents) ||
        p.original_monthly_cents!==rate || p.proposed_monthly_cents<=rate) {bad=true;break;}
      events.push({date:when,delta:p.proposed_monthly_cents-rate});
      rate=p.proposed_monthly_cents; previousDate=when;
    }
    if(bad || history.some(a=>a.current_monthly_cents!==rate)) {unverified++;continue;}
    verified++;
    const firstDay=firstMonth+'-01';
    if(start<firstDay && (!end || end>=firstDay)) {
      opening+=signed+events.filter(e=>e.date<firstDay).reduce((sum,e)=>sum+e.delta,0);
    }
    const added=indexed.get(start.slice(0,7));
    if(added) added.newRmr+=signed;
    for(const e of events) {
      const month=indexed.get(e.date.slice(0,7));
      if(month) month.rateIncrease+=e.delta;
    }
    const removed=end && indexed.get(end.slice(0,7));
    if(removed) removed.lostRmr+=rate;
  }
  // An application missing its retained monitoring agreement is not silently ignored.
  const allIds=new Set(contracts.map(c=>c.id));
  for(const id of byContract.keys()) if(!allIds.has(id)) unverified++;
  let running=opening;
  for(const m of months) {
    m.opening=running;
    running+=m.newRmr+m.rateIncrease-m.lostRmr;
    m.closing=running;
  }
  const current=months.pop()!;
  const totals=months.reduce((sum,m)=>({
    newRmr:sum.newRmr+m.newRmr,lostRmr:sum.lostRmr+m.lostRmr,rateIncrease:sum.rateIncrease+m.rateIncrease,
  }),{newRmr:0,lostRmr:0,rateIncrease:0});
  return {months,current,totals,opening,closing:current.opening,net:current.opening-opening,verified,unverified};
}
