import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';

import { formatCurrency } from '../../lib/utils';
import MonitoringValuationScenario from './MonitoringValuationScenario';
import { EVIDENCE_LABELS, DOCUMENTATION_FIELDS as FIELDS, hasDocument, missingFields, buildAcquisitionReport,
  acquisitionAgreementCsv, acquisitionSummaryCsv, HOLDER_LABELS, ASSIGNMENT_LABELS, EQUIPMENT_LABELS, REVIEW_LABELS, reconcileAcquisitionReviews,
  type AcquisitionReviewRow, type AcquisitionAgreement, type AcquisitionHistory, type ReadinessRow } from '../../lib/monitoringAcquisition';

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
type ReviewDraft = {
  contractId:string;token:string;revision:string|null;
  holder:keyof typeof HOLDER_LABELS;assignment:keyof typeof ASSIGNMENT_LABELS;equipment:keyof typeof EQUIPMENT_LABELS;reference:string;
};
const currency=(cents:number|null)=>cents===null?'—':formatCurrency(cents/100);
export default function MonitoringDocumentationReadiness({organizationId,activeIds,agreements,history,canExport,onOpenAgreement}: {organizationId:string;activeIds:string;agreements:AcquisitionAgreement[];history:AcquisitionHistory;canExport:boolean;onOpenAgreement?:(id:string)=>void}) {
  const [rows,setRows]=useState<ReadinessRow[]|null>(null);
  const [error,setError]=useState(false);
  const [asOf,setAsOf]=useState<Date|null>(null);
  const [exportError,setExportError]=useState(false);
  const [filter,setFilter]=useState<'gaps'|'ownership'|'all'>('gaps');
  const [search,setSearch]=useState('');
  const [reviews,setReviews]=useState<AcquisitionReviewRow[]|null>(null);
  const [reviewLoading,setReviewLoading]=useState(true);
  const [reviewError,setReviewError]=useState(false);
  const [reload,setReload]=useState(0);
  const [draft,setDraft]=useState<ReviewDraft|null>(null);
  const [saving,setSaving]=useState(false);
  const [saveError,setSaveError]=useState(false);
  const exceptionsRef=useRef<HTMLDetailsElement>(null);
  const editorRef=useRef<HTMLFormElement>(null);
  useEffect(()=>{
    let cancelled=false;
    setRows(null);setAsOf(null);setError(false);setExportError(false);
    setReviews(null);setReviewLoading(true);setReviewError(false);setDraft(null);setSaveError(false);setFilter(f=>f==='ownership'?'all':f);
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
        if(cancelled) return;
        setRows(items);setAsOf(new Date());
        try {
          const results:AcquisitionReviewRow[]=[];
          for(let offset=0;;offset+=500) {
            const {data,error}=await supabase.rpc('monitoring_acquisition_review_status',{p_organization_id:organizationId})
              .order('contract_id').range(offset,offset+499);
            if(error) throw error;
            const page=(data??[]) as AcquisitionReviewRow[];
            results.push(...page);
            if(page.length<500) break;
          }
          reconcileAcquisitionReviews(items,results);
          if(!cancelled) setReviews(results);
        } catch {if(!cancelled) setReviewError(true);}
        finally {if(!cancelled) setReviewLoading(false);}
      } catch {if(!cancelled) {setError(true);setReviewLoading(false);}}
    }
    void load();
    return ()=>{cancelled=true;};
  },[organizationId,activeIds,reload]);
  let report:ReturnType<typeof buildAcquisitionReport>|null=null;
  try {if(rows&&asOf) report=buildAcquisitionReport(agreements,rows,asOf,reviews);} catch { /* A changed or incomplete portfolio must not be exported. */ }
  function exportReport(kind:'summary'|'agreements') {
    if(!canExport||!report||reviewLoading||saving) return;
    setExportError(false);
    try {
      const csv=kind==='summary'?acquisitionSummaryCsv(report,history):acquisitionAgreementCsv(report);
      downloadCsv(csv,'monitoring-acquisition-'+kind+'-'+report.asOf.slice(0,10)+'.csv');
    } catch {setExportError(true);}
  }
  const gaps=rows?.filter(row=>!hasDocument(row)||missingFields(row).length>0)??[];
  const byReview=new Map(reviews?.map(row=>[row.contract_id,row])??[]);
  const ownershipGap=(row:ReadinessRow)=>{
    const review=byReview.get(row.contract_id);
    return !review||review.review_status!=='current'||review.holder_status==='unknown'||review.assignment_status==='unknown'||review.equipment_status==='unknown';
  };
  const displayed=(filter==='gaps'?gaps:filter==='ownership'?(rows??[]).filter(ownershipGap):rows??[])
    .filter(row=>!search.trim()||(row.contract_number??row.contract_id).toLowerCase().includes(search.trim().toLowerCase()));
  useEffect(()=>{if(draft?.contractId) editorRef.current?.scrollIntoView({block:'nearest'});},[draft?.contractId]);
  function openReview(row:ReadinessRow) {
    const review=byReview.get(row.contract_id);
    if(!canExport||!review?.evidence_token||saving||!hasDocument(row)) return;
    setSaveError(false);
    setDraft({contractId:row.contract_id,token:review.evidence_token,revision:review.review_revision,
      holder:review.holder_status??'unknown',assignment:review.assignment_status??'unknown',equipment:review.equipment_status??'unknown',reference:review.evidence_reference??''});
  }
  async function saveReview() {
    if(!draft||!canExport||saving||!reviews||!draft.reference.trim()) return;
    setSaving(true);setSaveError(false);
    try {
      const {error}=await supabase.rpc('record_monitoring_acquisition_review',{
        p_organization_id:organizationId,p_contract_id:draft.contractId,p_evidence_token:draft.token,p_expected_revision:draft.revision,
        p_holder_status:draft.holder,p_assignment_status:draft.assignment,p_equipment_status:draft.equipment,p_evidence_reference:draft.reference.trim(),
      });
      if(error) throw error;
      // Clear old findings immediately; do not allow an export before reload.
      setReviews(null);setReviewLoading(true);setDraft(null);setReload(n=>n+1);
    } catch {
      setSaveError(true);setReviews(null);setReviewError(true);
    } finally {setSaving(false);}
  }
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
            <button type="button" disabled={reviewLoading||saving} onClick={()=>exportReport('summary')} className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-primary hover:bg-gray-50">Download summary CSV</button>
            <button type="button" disabled={reviewLoading||saving} onClick={()=>exportReport('agreements')} className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-primary hover:bg-gray-50">Download redacted agreement CSV</button>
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
          {canExport && !reviewLoading && !saving && <MonitoringValuationScenario report={report} history={history} />}
          <div className="rounded-lg border p-3 space-y-2">
            <h5 className="font-medium">Contract ownership and transfer evidence</h5>
            <p className="text-sm text-gray-600">Optional internal evidence review. No changes to contract signing, onboarding, billing, or activation.</p>
            {reviewLoading ? <p role="status" className="text-sm text-gray-500">Loading ownership review…</p> : reviewError||!report.ownershipAvailable ?
              <div role="status" className="text-sm text-amber-700">Ownership review unavailable. Other portfolio reports remain available; exports label review findings unavailable. <button type="button" className="underline" disabled={saving} onClick={()=>{setReviewLoading(true);setReviews(null);setReload(n=>n+1);}}>Retry</button></div> : <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div><p className="text-sm text-gray-600">Agreements needing ownership review</p><strong className="text-xl">{report.ownershipGapCount}</strong><p className="text-xs text-gray-500">Known affected RMR: {currency(report.ownershipGapKnownRmr)} ({report.ownershipGapKnownRates} of {report.ownershipGapCount} rates known)</p></div>
                <div><p className="text-sm text-gray-600">Transfer consent or restriction recorded</p><strong className="text-xl">{report.restrictedCount}</strong><p className="text-xs text-gray-500">Known affected RMR: {currency(report.restrictedKnownRmr)} ({report.restrictedKnownRates} of {report.restrictedCount} rates known)</p></div>
              </div>
              <button type="button" onClick={()=>{setFilter('ownership');if(exceptionsRef.current) {exceptionsRef.current.open=true;exceptionsRef.current.scrollIntoView({block:'nearest'});}}} className="text-sm font-medium text-primary underline">Review outstanding agreements</button>
            </>}
          </div>
          <p className="text-xs text-gray-500">Report generated {new Date(report.asOf).toLocaleString()}. Exports are confidential, locally downloaded reports without names, locations, internal identifiers, contract numbers, provider account numbers, signatures or credentials. Redacted agreement references are specific to this snapshot; amounts may still be commercially sensitive. Share only with authorized recipients.</p>
        </>}
      </div>
      <details className="text-sm" ref={exceptionsRef}>
        <summary className="cursor-pointer font-medium text-primary">Review agreement exceptions</summary>
        <label className="block mt-3">Show <select value={filter} onChange={e=>setFilter(e.target.value==='all'?'all':e.target.value==='ownership'?'ownership':'gaps')} className="border rounded p-2 ml-2"><option value="gaps">Agreements with gaps</option>{reviews&&<option value="ownership">Ownership review needed</option>}<option value="all">All active agreements</option></select></label>
        <label className="block mt-2">Find agreement <input type="search" value={search} onChange={e=>setSearch(e.target.value)} className="border rounded p-2 ml-2" placeholder="Agreement number" /></label>
        {draft&&<form ref={editorRef} className="rounded-lg border p-4 mt-3 space-y-3" onSubmit={e=>{e.preventDefault();void saveReview();}}>
          <h4 className="font-medium">Record evidence review — {rows.find(r=>r.contract_id===draft.contractId)?.contract_number||'Selected agreement'}</h4>
          <p className="text-xs text-gray-600">Review the existing signed agreement and relevant equipment records first. Only record supported findings; use Not established for uncertain items. This records your review, not legal approval or an assignment.</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1"><span className="block">Contract holder</span><select disabled={saving} value={draft.holder} onChange={e=>setDraft({...draft,holder:e.target.value as ReviewDraft['holder']})} className="w-full border rounded p-2">{Object.entries(HOLDER_LABELS).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
            <label className="space-y-1"><span className="block">Transfer terms</span><select disabled={saving} value={draft.assignment} onChange={e=>setDraft({...draft,assignment:e.target.value as ReviewDraft['assignment']})} className="w-full border rounded p-2">{Object.entries(ASSIGNMENT_LABELS).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
            <label className="space-y-1"><span className="block">Equipment ownership</span><select disabled={saving} value={draft.equipment} onChange={e=>setDraft({...draft,equipment:e.target.value as ReviewDraft['equipment']})} className="w-full border rounded p-2">{Object.entries(EQUIPMENT_LABELS).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          </div>
          <label className="block space-y-1"><span className="block">Evidence reference (e.g. signed agreement clause and equipment schedule)</span><input required maxLength={300} disabled={saving} value={draft.reference} onChange={e=>setDraft({...draft,reference:e.target.value})} className="w-full border rounded p-2" placeholder="Document and clause reference only" /></label>
          <p className="text-xs text-gray-500">Do not enter customer identifiers, payment information, passwords, or document contents. Reference stays internal and is excluded from exports.</p>
          {saveError&&<p role="alert" className="text-sm text-amber-700">Review could not be saved reliably. Retry loading the report before making another review; the existing agreement was not edited.</p>}
          <div className="flex flex-wrap gap-2"><button type="submit" disabled={saving||!reviews||!draft.reference.trim()} className="rounded-lg bg-primary text-white px-3 py-2 disabled:opacity-50">{saving?'Recording…':'Record review'}</button><button type="button" disabled={saving} onClick={()=>setDraft(null)} className="border rounded-lg px-3 py-2">Cancel</button></div>
        </form>}
        <div className="overflow-auto max-h-96 mt-2"><table className="w-full text-left">
          <thead><tr><th className="p-2">Agreement</th><th className="p-2">Recorded evidence</th><th className="p-2">Other review gaps</th><th className="p-2">Ownership review</th></tr></thead>
          <tbody>{displayed.map(row=>{const review=byReview.get(row.contract_id);return <tr key={row.contract_id} className="border-t"><td className="p-2">{row.contract_number||row.contract_id}{onOpenAgreement&&<button type="button" disabled={saving||!!draft} className="block text-primary underline mt-1" onClick={()=>onOpenAgreement(row.contract_id)}>Open agreement</button>}</td><td className="p-2">{EVIDENCE_LABELS[row.signature_evidence]}</td><td className="p-2">{missingFields(row).join(', ')||'None recorded'}</td><td className="p-2">
            <p>{review?REVIEW_LABELS[review.review_status]:'Unavailable'}</p>
            {review?.review_status==='current'&&<p className="text-xs text-gray-500">{HOLDER_LABELS[review.holder_status!]} · {ASSIGNMENT_LABELS[review.assignment_status!]} · {EQUIPMENT_LABELS[review.equipment_status!]}{review.reviewed_at?' · '+new Date(review.reviewed_at).toLocaleDateString():''}</p>}
            {canExport&&review?.evidence_token&&hasDocument(row)&&<button type="button" disabled={saving} onClick={()=>openReview(row)} className="text-primary underline mt-1">{review.review_status==='current'?'Update review':'Record review'}</button>}
          </td></tr>})}</tbody>
        </table></div>
        {!displayed.length && <p className="text-sm text-gray-500 mt-2">No agreements match this view.</p>}
      </details>
      <p className="text-xs text-gray-500">A recorded signature, scan, or provider link does not establish enforceability, transfer rights, current monitoring status, or equipment ownership. Recorded findings reflect an internal evidence review only; they do not establish a completed transfer or legal certification. No signatures, documents, addresses, payment details, or station credentials are returned by this report.</p>
    </>}
  </section>;
}
