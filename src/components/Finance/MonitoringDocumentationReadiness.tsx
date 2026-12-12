import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

import { formatCurrency } from '../../lib/utils';
import { EVIDENCE_LABELS, DOCUMENTATION_FIELDS as FIELDS, hasDocument, missingFields, buildAcquisitionReport,
  acquisitionAgreementCsv, acquisitionSummaryCsv, type AcquisitionAgreement, type AcquisitionHistory, type ReadinessRow } from '../../lib/monitoringAcquisition';

function downloadCsv(csv: string, filename:string) {
  const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8;'}));
  const link=document.createElement('a');
  try {
    link.href=url;link.download=filename;
    document.body.appendChild(link);link.click();
  } finally {
    link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
}
const currency=(cents:number|null)=>cents===null?'—':formatCurrency(cents/100);
export default function MonitoringDocumentationReadiness({organizationId,activeIds,agreements,history,canExport}: {organizationId:string;activeIds:string;agreements:AcquisitionAgreement[];history:AcquisitionHistory;canExport:boolean}) {
  const [rows,setRows]=useState<ReadinessRow[]|null>(null);
  const [error,setError]=useState(false);
  const [asOf,setAsOf]=useState<Date|null>(null);
  const [exportError,setExportError]=useState(false);
  const [filter,setFilter]=useState<'gaps'|'all'>('gaps');
  useEffect(()=>{
    let cancelled=false;
    setRows(null);setAsOf(null);setError(false);setExportError(false);
    async function load() {
      try {
        const items:ReadinessRow[]=[];
        for(let offset=0;;offset+=500) {
          const {data,error}=await supabase.rpc('monitoring_documentation_readiness',{p_organization_id:organizationId})
            .order('contract_id').range(offset,offset+499);
          if(error) throw error;
          const page=(data??[]) as ReadinessRow[];
          items.push(...page);
          if(page.length<500) break;
        }
        const expected=activeIds?new Set(activeIds.split(',')):new Set<string>();
        if(new Set(items.map(row=>row.contract_id)).size!==items.length || items.length!==expected.size ||
          items.some(row=>!expected.has(row.contract_id)) ||
          items.some(row=>!Object.prototype.hasOwnProperty.call(EVIDENCE_LABELS,row.signature_evidence))) throw new Error('Portfolio changed or incomplete response');
        if(!cancelled) {setRows(items);setAsOf(new Date());}
      } catch {if(!cancelled) setError(true);}
    }
    void load();
    return ()=>{cancelled=true;};
  },[organizationId,activeIds]);
  let report:ReturnType<typeof buildAcquisitionReport>|null=null;
  try {if(rows&&asOf) report=buildAcquisitionReport(agreements,rows,asOf);} catch { /* A changed or incomplete portfolio must not be exported. */ }
  function exportReport(kind:'summary'|'agreements') {
    if(!canExport||!report) return;
    setExportError(false);
    try {
      const csv=kind==='summary'?acquisitionSummaryCsv(report,history):acquisitionAgreementCsv(report);
      downloadCsv(csv,'monitoring-acquisition-'+kind+'-'+report.asOf.slice(0,10)+'.csv');
    } catch {setExportError(true);}
  }
  const gaps=rows?.filter(row=>!hasDocument(row)||missingFields(row).length>0)??[];
  const displayed=filter==='gaps'?gaps:rows??[];
  return <section className="rounded-xl border border-gray-200 bg-white p-5 space-y-3">
    <h3 className="font-semibold text-gray-900">Acquisition documentation readiness</h3>
    <p className="text-sm text-gray-600">Automatically identifies recorded agreement evidence and operational documentation gaps in active monitoring agreements. Evidence presence is not legal certification.</p>
    {error ? <p role="status" className="text-sm text-amber-700">Documentation report unavailable. Refresh Account Stats to retry; other reports are unaffected.</p> : rows===null ? <p role="status" className="text-sm text-gray-500">Checking documented agreement evidence…</p> : <>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-lg border p-3"><p className="text-sm text-gray-600">Active agreements reviewed</p><strong className="text-xl">{rows.length}</strong></div>
        <div className="rounded-lg border p-3"><p className="text-sm text-gray-600">Signed document evidence recorded</p><strong className="text-xl">{rows.filter(hasDocument).length}</strong></div>
        <div className="rounded-lg border p-3"><p className="text-sm text-gray-600">Agreements with review gaps</p><strong className="text-xl">{gaps.length}</strong></div>
      </div>
      <div className="grid sm:grid-cols-2 gap-3 text-sm">
        <div className="rounded-lg border p-3 space-y-2">
          <h4 className="font-medium">Agreement evidence</h4>
          {Object.entries(EVIDENCE_LABELS).map(([key,label])=><div key={key} className="flex justify-between gap-3"><span>{label}</span><strong>{rows.filter(row=>row.signature_evidence===key).length}</strong></div>)}
        </div>
        <div className="rounded-lg border p-3 space-y-2">
          <h4 className="font-medium">Missing or unverified records</h4>
          {FIELDS.map(([key,label])=><div key={key} className="flex justify-between gap-3"><span>{label}</span><strong>{rows.filter(row=>row[key]!==true).length}</strong></div>)}
        </div>
      </div>
      <div className="rounded-lg border border-gray-200 p-4 space-y-3">
        <div className="flex flex-wrap justify-between items-start gap-3">
          <div>
            <h4 className="font-semibold text-gray-900">Portfolio acquisition snapshot</h4>
            <p className="text-sm text-gray-600">Recorded recurring revenue, document coverage, and complete-cost profitability. Not an appraisal or audited income statement.</p>
          </div>
          {canExport && report && <div className="flex flex-wrap gap-2">
            <button type="button" onClick={()=>exportReport('summary')} className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-primary hover:bg-gray-50">Download summary CSV</button>
            <button type="button" onClick={()=>exportReport('agreements')} className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-primary hover:bg-gray-50">Download redacted agreement CSV</button>
          </div>}
        </div>
        {exportError && <p role="alert" className="text-sm text-red-700">Could not prepare the export. Refresh Account Stats and retry.</p>}
        {!report ? <p role="status" className="text-sm text-amber-700">Portfolio and documentation records could not be reconciled. Refresh before exporting.</p> : <>
          {report.knownRates<report.rows.length && <p role="status" className="text-sm text-amber-700">{report.rows.length-report.knownRates} current rates are unavailable. Known amounts are partial; concentration is unavailable.</p>}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <div className="rounded-lg border p-3"><p className="text-sm text-gray-600">Known monthly RMR</p><strong className="text-xl">{currency(report.knownRmr)}</strong><p className="text-xs text-gray-500">{report.knownRates} of {report.rows.length} rates known</p></div>
            <div className="rounded-lg border p-3"><p className="text-sm text-gray-600">Known RMR with recorded document evidence</p><strong className="text-xl">{currency(report.documentKnownRmr)}</strong><p className="text-xs text-gray-500">{report.documentKnownRates} of {report.documentCount} evidence-bearing agreements have known rates</p></div>
            <div className="rounded-lg border p-3"><p className="text-sm text-gray-600">Gross profit on complete-cost agreements</p><strong className="text-xl">{currency(report.grossProfit)}</strong><p className="text-xs text-gray-500">{report.completeCostCount} of {report.rows.length} agreements; {report.grossMargin===null?'margin unavailable':report.grossMargin.toFixed(1)+'% margin on same cohort'}</p></div>
            <div className="rounded-lg border p-3"><p className="text-sm text-gray-600">Top 10 agreement RMR share</p><strong className="text-xl">{report.top10Share===null?'—':report.top10Share.toFixed(1)+'%'}</strong><p className="text-xs text-gray-500">Agreement concentration, not distinct customer concentration</p></div>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <span>Known provider-linked RMR: <strong>{currency(report.providerKnownRmr)}</strong> ({report.providerKnownRates} of {report.providerCount} linked rates known)</span>
            <span>Known RMR with documentation gaps: <strong>{currency(report.gapKnownRmr)}</strong> ({report.gapKnownRates} of {report.gapCount} affected rates known)</span>
          </div>
          <p className="text-xs text-gray-500">Report generated {new Date(report.asOf).toLocaleString()}. Exports are confidential, locally downloaded reports without names, locations, internal identifiers, contract numbers, provider account numbers, signatures or credentials. Redacted agreement references are specific to this snapshot; amounts may still be commercially sensitive. Share only with authorized recipients.</p>
        </>}
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-primary">Review agreement exceptions</summary>
        <label className="block mt-3">Show <select value={filter} onChange={e=>setFilter(e.target.value==='all'?'all':'gaps')} className="border rounded p-2 ml-2"><option value="gaps">Agreements with gaps</option><option value="all">All active agreements</option></select></label>
        <div className="overflow-auto max-h-96 mt-2"><table className="w-full text-left">
          <thead><tr><th className="p-2">Agreement</th><th className="p-2">Recorded evidence</th><th className="p-2">Other review gaps</th></tr></thead>
          <tbody>{displayed.map(row=><tr key={row.contract_id} className="border-t"><td className="p-2">{row.contract_number||row.contract_id}</td><td className="p-2">{EVIDENCE_LABELS[row.signature_evidence]}</td><td className="p-2">{missingFields(row).join(', ')||'None recorded'}</td></tr>)}</tbody>
        </table></div>
        {!displayed.length && <p className="text-sm text-gray-500 mt-2">No agreements match this view.</p>}
      </details>
      <p className="text-xs text-gray-500">A recorded signature, scan, or provider link does not establish enforceability, transfer rights, current monitoring status, or equipment ownership. Assignability and ownership need separate evidence review. No signatures, documents, addresses, payment details, or station credentials are returned by this report.</p>
    </>}
  </section>;
}
