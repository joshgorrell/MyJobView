import type { summarizeMonitoringMovement } from './monitoringMovement.ts';
import type { summarizeRevenueMovement } from './monitoringRevenueMovement.ts';
import type { summarizeCancellationRetention } from './monitoringCancellationRetention.ts';

export const EVIDENCE_LABELS = {
  electronic_document_recorded: 'Electronic signature and archived terms recorded',
  paper_attachment_recorded: 'Paper original and linked attachment recorded',
  paper_original_recorded: 'Paper original recorded; linked attachment or terms incomplete',
  signature_only: 'Signature/date only; archived terms unverified',
  missing: 'No signature evidence recorded',
} as const;
export type Evidence = keyof typeof EVIDENCE_LABELS;
export const DOCUMENTATION_FIELDS = [
  ['customer_linked','Customer link'],
  ['property_recorded','Service property'],
  ['term_recorded','Term and renewal'],
  ['activation_recorded','Activation date'],
  ['provider_linked','Provider link'],
  ['financing_recorded','Financing cost'],
] as const;
type DocumentationFlags = Record<typeof DOCUMENTATION_FIELDS[number][0],boolean>;
export interface ReadinessRow extends DocumentationFlags {
  contract_id: string;
  contract_number: string | null;
  signature_evidence: Evidence;
}
export interface AcquisitionAgreement {
  id:string;
  accountType:string|null;
  revenueCents:number|null;
  grossProfitCents:number|null;
}
export interface AcquisitionHistory {
  movement:ReturnType<typeof summarizeMonitoringMovement>;
  revenue:ReturnType<typeof summarizeRevenueMovement>|null;
  retention:ReturnType<typeof summarizeCancellationRetention>|null;
}
type Cell = string|number|null;
function money(cents:number|null):Cell {return cents===null?null:(cents/100).toFixed(2);}
function pct(n:number|null):Cell {return n===null?null:n.toFixed(2);}
function cents(value:number|null):number|null {return value!==null && Number.isSafeInteger(value) && value>=0?value:null;}
function profit(value:number|null,revenue:number|null):number|null {
  return value!==null && revenue!==null && Number.isSafeInteger(value) && value<=revenue?value:null;
}
function sum(values:number[]):number {
  const result=values.reduce((a,b)=>a+b,0);
  if(!Number.isSafeInteger(result)) throw new Error('Portfolio amount exceeds safe precision');
  return result;
}
export function hasDocument(row:Pick<ReadinessRow,'signature_evidence'>) {
  return ['electronic_document_recorded','paper_attachment_recorded'].includes(row.signature_evidence);
}
export function missingFields(row:DocumentationFlags) {
  return DOCUMENTATION_FIELDS.filter(([key])=>row[key]!==true).map(([,label])=>label);
}
function knownAmount(values:(number|null)[]):number|null {
  const known=values.filter((v):v is number=>v!==null);
  return values.length && !known.length?null:sum(known);
}

/** Explicit field allowlist. No internal IDs, contract numbers, provider identifiers, names or raw evidence survive this projection. */
export function buildAcquisitionReport(agreements:AcquisitionAgreement[],readiness:ReadinessRow[],asOf=new Date()) {
  const evidence=new Map(readiness.map(row=>[row.contract_id,row]));
  if(evidence.size!==readiness.length || agreements.length!==readiness.length || new Set(agreements.map(row=>row.id)).size!==agreements.length ||
    agreements.some(row=>!evidence.has(row.id))) throw new Error('Portfolio and documentation records do not match');
  const rows=[...agreements].sort((a,b)=>a.id.localeCompare(b.id)).map((agreement,index)=>{
    const doc=evidence.get(agreement.id)!;
    if(!Object.prototype.hasOwnProperty.call(EVIDENCE_LABELS,doc.signature_evidence)) throw new Error('Unknown documentation evidence');
    const revenueCents=cents(agreement.revenueCents);
    const grossProfitCents=profit(agreement.grossProfitCents,revenueCents);
    return {
      reference:'Agreement '+String(index+1).padStart(4,'0'),
      accountType:agreement.accountType==='residential'?'residential':agreement.accountType==='commercial'?'commercial':'unclassified',
      revenueCents,grossProfitCents,
      signatureEvidence:doc.signature_evidence,
      customerLinked:doc.customer_linked===true,
      propertyRecorded:doc.property_recorded===true,
      termRecorded:doc.term_recorded===true,
      activationRecorded:doc.activation_recorded===true,
      providerLinked:doc.provider_linked===true,
      financingRecorded:doc.financing_recorded===true,
      reviewGap:!hasDocument(doc)||missingFields(doc).length>0,
    };
  });
  const knownRmr=knownAmount(rows.map(row=>row.revenueCents));
  const knownRates=rows.filter(row=>row.revenueCents!==null).length;
  const documentRows=rows.filter(row=>hasDocument({signature_evidence:row.signatureEvidence}));
  const providerRows=rows.filter(row=>row.providerLinked);
  const gapRows=rows.filter(row=>row.reviewGap);
  const completeCost=rows.filter(row=>row.grossProfitCents!==null);
  const costCoveredRevenue=knownAmount(completeCost.map(row=>row.revenueCents));
  const grossProfit=completeCost.length||!rows.length?knownAmount(completeCost.map(row=>row.grossProfitCents)):null;
  const top10Share=knownRates===rows.length && knownRmr!==null && knownRmr>0
    ? sum(rows.map(row=>row.revenueCents!).sort((a,b)=>b-a).slice(0,10))/knownRmr*100:null;
  return {
    asOf:asOf.toISOString(),rows,knownRmr,knownRates,
    documentCount:documentRows.length,documentKnownRmr:knownAmount(documentRows.map(r=>r.revenueCents)),
    documentKnownRates:documentRows.filter(r=>r.revenueCents!==null).length,
    providerCount:providerRows.length,providerKnownRmr:knownAmount(providerRows.map(r=>r.revenueCents)),
    providerKnownRates:providerRows.filter(r=>r.revenueCents!==null).length,
    gapCount:gapRows.length,gapKnownRmr:knownAmount(gapRows.map(r=>r.revenueCents)),
    gapKnownRates:gapRows.filter(r=>r.revenueCents!==null).length,
    completeCostCount:completeCost.length,costCoveredRevenue,grossProfit,
    grossMargin:costCoveredRevenue!==null&&costCoveredRevenue>0&&grossProfit!==null?grossProfit/costCoveredRevenue*100:null,
    top10Share,
  };
}
export type AcquisitionReport=ReturnType<typeof buildAcquisitionReport>;
function csv(rows:Cell[][]) {
  // Every string is generated from fixed labels or a validated period/number.
  // Escaping is still applied defensively to prevent delimiter and formula injection.
  return rows.map(row=>row.map(value=>{
    if(value===null) return '';
    const str=String(value);
    const safe=/^[\s]*[=+@\-]/.test(str) && !/^-?\d+(?:\.\d+)?$/.test(str)?"'"+str:str;
    return '"'+safe.replace(/"/g,'""')+'"';
  }).join(',')).join('\r\n')+'\r\n';
}
const recorded=(value:boolean)=>value?'recorded':'not recorded';
export function acquisitionAgreementCsv(report:AcquisitionReport):string {
  return csv([
    ['Snapshot UTC','Agreement reference (snapshot only)','Account type','Monthly RMR USD','Monthly gross profit USD','Signature evidence','Customer link','Property','Term','Activation','Provider link','Financing record','Documentation review gap','Transfer rights','Equipment ownership'],
    ...report.rows.map(row=>[
      report.asOf,row.reference,row.accountType,money(row.revenueCents),money(row.grossProfitCents),EVIDENCE_LABELS[row.signatureEvidence],
      recorded(row.customerLinked),recorded(row.propertyRecorded),recorded(row.termRecorded),recorded(row.activationRecorded),recorded(row.providerLinked),recorded(row.financingRecorded),
      row.reviewGap?'review required':'no recorded documentation gap','not verified','not verified',
    ]),
  ]);
}
export function acquisitionSummaryCsv(report:AcquisitionReport,history:AcquisitionHistory):string {
  const total=report.rows.length;
  const all:Cell[][]=[['Snapshot UTC','Period','Metric','Value','Unit','Qualification']];
  const add=(period:string,label:string,value:Cell,unit:string,qualification:string)=>all.push([report.asOf,period,label,value,unit,qualification]);
  const current='Current';
  add(current,'Active monitoring agreements',total,'agreements','Retained active agreement records; not unique customers');
  add(current,'Known monitoring RMR',money(report.knownRmr),'USD/month',report.knownRates+' of '+total+' rates known; not cash collected');
  add(current,'Annualized known RMR',money(report.knownRmr===null?null:report.knownRmr*12),'USD/year','Run rate only; not valuation or collected revenue');
  add(current,'Unknown rates',total-report.knownRates,'agreements','Excluded from known RMR');
  for(const type of ['residential','commercial','unclassified'] as const) {
    const segment=report.rows.filter(row=>row.accountType===type);
    add(current,type+' agreements',segment.length,'agreements','Agreement classification recorded in MJV');
    add(current,type+' known RMR',money(knownAmount(segment.map(row=>row.revenueCents))),'USD/month',segment.filter(row=>row.revenueCents!==null).length+' of '+segment.length+' rates known');
  }
  add(current,'Document evidence recorded',report.documentCount,'agreements','Archived electronic terms or a recorded paper attachment; not legal certification');
  add(current,'Known RMR with recorded document evidence',money(report.documentKnownRmr),'USD/month',report.documentKnownRates+' of '+report.documentCount+' evidence-bearing agreements have known rates');
  add(current,'Provider link recorded',report.providerCount,'agreements','Linked provider record; service and roster status not independently verified');
  add(current,'Known provider-linked RMR',money(report.providerKnownRmr),'USD/month',report.providerKnownRates+' of '+report.providerCount+' linked agreements have known rates');
  add(current,'Documentation review gaps',report.gapCount,'agreements','Missing recorded evidence or operational documentation');
  add(current,'Known RMR with documentation gaps',money(report.gapKnownRmr),'USD/month',report.gapKnownRates+' of '+report.gapCount+' affected agreements have known rates');
  add(current,'Complete-cost agreements',report.completeCostCount,'agreements','Complete direct-cost and verified-rate inputs only');
  add(current,'Gross profit on complete agreements',money(report.grossProfit),'USD/month','Only agreements with complete rate and direct-cost inputs');
  add(current,'RMR on complete-cost agreements',money(report.costCoveredRevenue),'USD/month','Same cohort as gross profit');
  add(current,'Gross margin on complete agreements',pct(report.grossMargin),'percent','Not portfolio-wide margin when inputs are incomplete');
  add(current,'Top 10 agreement RMR share',pct(report.top10Share),'percent','All rates required; not unique-customer concentration');
  add(current,'Transfer rights verified',null,'','Not assessed by this report');
  add(current,'Equipment ownership verified',null,'','Not assessed by this report');
  const movement=history.movement;
  add('Last 12 complete months','Recorded opening cohort loss',pct(movement.openingCohortLossPercent),'percent','Agreement cohort; unavailable for incomplete history');
  const movementReportable=movement.verified>0||movement.unverified===0;
  add('Last 12 complete months','Recorded activations',movementReportable?movement.totals.activated:null,'agreements',movement.unverified+' agreements have unverified lifecycle dates');
  add('Last 12 complete months','Recorded cancellations',movementReportable?movement.totals.cancelled:null,'agreements',movement.unverified+' agreements have unverified lifecycle dates');
  for(const m of [...movement.months,movement.current]) {
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(m.month)) throw new Error('Invalid reporting month');
    const period=m.month+(m===movement.current?' MTD':'');
    add(period,'Recorded activations',movementReportable?m.activated:null,'agreements',movement.unverified+' unverified agreements excluded; retained records only');
    add(period,'Recorded cancellations',movementReportable?m.cancelled:null,'agreements',movement.unverified+' unverified agreements excluded; retained records only');
  }
  if(history.revenue) {
    for(const m of [...history.revenue.months,history.revenue.current]) {
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(m.month)) throw new Error('Invalid reporting month');
      const period=m.month+(m===history.revenue.current?' MTD':'');
      const note=history.revenue.unverified+' unverified agreements excluded; recorded RMR, not cash';
      const reportable=history.revenue.verified>0||history.revenue.unverified===0;
      for(const [metric,amount] of [['Opening RMR',m.opening],['New agreement RMR',m.newRmr],['Applied rate increases',m.rateIncrease],['Cancelled agreement RMR',m.lostRmr],['Closing RMR',m.closing]] as const) {
        add(period,metric,reportable?money(amount):null,'USD/month',note);
      }
    }
  } else add('Last 12 complete months','Recurring revenue history',null,'','Unavailable');
  if(history.retention) {
    const r=history.retention;
    const reportable=r.verified>0||r.unverified===0;
    add(current,'Active agreements with cancellation activity',reportable?r.atRisk:null,'agreements',r.unverified+' unverified records; not completed losses');
    add(current,'Known RMR at risk',reportable&&(r.atRisk===0||r.unknownRiskRates<r.atRisk)?money(r.knownRiskRmr):null,'USD/month',r.unknownRiskRates+' at-risk rates unavailable; '+r.unverified+' unverified records; not lost revenue');
  } else add(current,'Cancellation risk data',null,'','Unavailable');
  return csv(all);
}
