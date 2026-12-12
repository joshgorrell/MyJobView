/** Snapshot-based monitoring movement. No historical events are invented. */
export interface MonitoringMovementRecord {
  id:string;
  status:string;
  agreement_type:string|null;
  activated_at:string|null;
  cancelled_at:string|null;
}

const businessDate = new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'});
export function dateKey(value:string|null):string|null {
  if(!value) return null;
  if(/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed=new Date(value+'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10)===value?value:null;
  }
  if(!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value) || !dateKey(value.slice(0,10))) return null;
  const parsed=new Date(value);
  if(!Number.isFinite(parsed.getTime())) return null;
  const parts=businessDate.formatToParts(parsed);
  const get=(name:string)=>parts.find(part=>part.type===name)?.value??'';
  return get('year')+'-'+get('month')+'-'+get('day');
}
export function shiftMonth(month:string,delta:number) {
  const [year,m]=month.split('-').map(Number);
  return new Date(Date.UTC(year,m-1+delta,1)).toISOString().slice(0,7);
}

export function summarizeMonitoringMovement(records:MonitoringMovementRecord[],now:Date=new Date()) {
  const today=dateKey(now.toISOString())!;
  const currentMonth=today.slice(0,7);
  const firstMonth=shiftMonth(currentMonth,-12);
  const firstDay=firstMonth+'-01',currentStart=currentMonth+'-01';
  const months=Array.from({length:13},(_,i)=>({month:shiftMonth(firstMonth,i),activated:0,cancelled:0}));
  let opening=0,openingCohortLost=0,unverified=0,verified=0;
  const seen=new Set<string>();
  for(const row of records) {
    if((row.agreement_type??'monitoring')!=='monitoring' || !['active','cancelled'].includes(row.status)) continue;
    if(seen.has(row.id)) {unverified++;continue;}
    seen.add(row.id);
    const start=dateKey(row.activated_at),end=dateKey(row.cancelled_at);
    if(!start || start>today || (row.status==='cancelled' && (!end || end<start || end>today)) || (row.status==='active' && row.cancelled_at!==null)) {
      unverified++;continue;
    }
    verified++;
    if(start<firstDay && (!end || end>=firstDay)) {
      opening++;
      if(end && end<currentStart) openingCohortLost++;
    }
    const added=months.find(m=>m.month===start.slice(0,7));
    if(added) added.activated++;
    if(end) {
      const removed=months.find(m=>m.month===end.slice(0,7));
      if(removed) removed.cancelled++;
    }
  }
  const current=months.pop()!;
  const totals=months.reduce((sum,row)=>({activated:sum.activated+row.activated,cancelled:sum.cancelled+row.cancelled}),{activated:0,cancelled:0});
  return {
    months,current,totals,opening,openingCohortLost,verified,unverified,
    net:totals.activated-totals.cancelled,
    openingCohortLossPercent:unverified===0 && opening>0?openingCohortLost/opening*100:null,
  };
}
