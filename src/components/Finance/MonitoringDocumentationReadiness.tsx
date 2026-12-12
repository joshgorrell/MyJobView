import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

const EVIDENCE_LABELS = {
  electronic_document_recorded: 'Electronic signature and archived terms recorded',
  paper_attachment_recorded: 'Paper original and linked attachment recorded',
  paper_original_recorded: 'Paper original recorded; linked attachment or terms incomplete',
  signature_only: 'Signature/date only; archived terms unverified',
  missing: 'No signature evidence recorded',
} as const;
type Evidence = keyof typeof EVIDENCE_LABELS;
interface ReadinessRow {
  contract_id: string;
  contract_number: string | null;
  signature_evidence: Evidence;
  customer_linked: boolean;
  property_recorded: boolean;
  term_recorded: boolean;
  activation_recorded: boolean;
  provider_linked: boolean;
  financing_recorded: boolean;
}
const FIELDS = [
  ['customer_linked','Customer link'],
  ['property_recorded','Service property'],
  ['term_recorded','Term and renewal'],
  ['activation_recorded','Activation date'],
  ['provider_linked','Provider link'],
  ['financing_recorded','Financing cost'],
] as const;
const hasDocument = (row: ReadinessRow) => ['electronic_document_recorded','paper_attachment_recorded'].includes(row.signature_evidence);
const missingFields = (row: ReadinessRow) => FIELDS.filter(([key])=>row[key]!==true).map(([,label])=>label);
export default function MonitoringDocumentationReadiness({organizationId,activeIds}: {organizationId:string;activeIds:string}) {
  const [rows,setRows]=useState<ReadinessRow[]|null>(null);
  const [error,setError]=useState(false);
  const [filter,setFilter]=useState<'gaps'|'all'>('gaps');
  useEffect(()=>{
    let cancelled=false;
    setRows(null);setError(false);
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
        if(!cancelled) setRows(items);
      } catch {if(!cancelled) setError(true);}
    }
    void load();
    return ()=>{cancelled=true;};
  },[organizationId,activeIds]);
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
