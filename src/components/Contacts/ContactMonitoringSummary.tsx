import { lazy, Suspense, useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatCurrency } from '../../lib/utils';

const SecurityContractDetail = lazy(() => import('../Finance/SecurityContractDetail'));

type Agreement = {
  id: string; contract_number: string | null; status: string;
  monthly_price: number | null; mail_invoice_fee: number | null;
  term_months: number | null; renewal_term_months: number | null;
  start_date: string | null; initial_term_end: string | null;
  signed_at: string | null; billing_mode: string | null; autopay_paused: boolean | null; autopay_revoked: boolean | null; latest_billing_status: string | null; legacy_cycle_balance: number | null;
  billing_frequency: string | null; next_billing_date: string | null;
};
const dateLabel = (value: string | null) => value ? new Date(value.slice(0,10)+'T12:00:00').toLocaleDateString() : 'Not recorded';
export default function ContactMonitoringSummary({contactId}:{contactId:string}) {
  const [selected,setSelected]=useState<string|null>(null);
  const [revision,setRevision]=useState(0);
  const [result,setResult]=useState<{contactId:string;rows:Agreement[];error:boolean}|null>(null);
  useEffect(()=>{
    let active=true;
    void (async()=>{
      try {
        const {data,error}=await supabase.rpc('contact_monitoring_summary',{p_contact_id:contactId});
        if(error) throw error;
        if(active) setResult({contactId,rows:(data??[]) as Agreement[],error:false});
      } catch {
        if(active) setResult({contactId,rows:[],error:true});
      }
    })();
    return ()=>{active=false;};
  },[contactId,revision]);
  if(result?.contactId!==contactId) return <p className="text-xs text-gray-500">Checking monitoring agreements…</p>;
  if(result.error) return <p role="status" className="text-sm text-gray-600">Monitoring information unavailable.</p>;
  if(!result.rows.length) return null;
  return <section className="rounded-lg border border-gray-200 bg-white p-4 space-y-3">
    <h3 className="flex items-center gap-2 font-semibold text-gray-900"><ShieldCheck className="w-5 h-5 text-green-600"/>Security Monitoring</h3>
    {selected && result.rows.some(a=>a.id===selected) ? <div className="min-w-0 overflow-x-auto">
      <button type="button" className="text-sm font-medium text-primary underline" onClick={()=>{setSelected(null);setRevision(v=>v+1);}}>Back to monitoring summary</button>
      <Suspense fallback={<p role="status">Loading agreement…</p>}><SecurityContractDetail key={selected} contractId={selected} onClose={()=>{setSelected(null);setRevision(v=>v+1);}} /></Suspense>
    </div> : result.rows.map(a=><article key={a.id} className="rounded-lg border p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><button type="button" className="font-semibold text-primary underline text-left" onClick={()=>setSelected(a.id)}>{a.contract_number??'Monitoring agreement'}</button><span className="rounded-full bg-gray-100 px-2 py-1 text-xs capitalize">{a.status.replace(/_/g,' ')}</span></div>
      <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
        {[
          ['Monthly monitoring rate',a.monthly_price==null?'Not recorded':formatCurrency(a.monthly_price-(a.mail_invoice_fee??0))],
          ['Initial term ends',dateLabel(a.initial_term_end)],
          ['Contract start',dateLabel(a.start_date)],
          ['Initial term',a.term_months==null?'Not recorded':a.term_months+' months'],
          ['Renewal term',a.renewal_term_months==null?'Not recorded':a.renewal_term_months+' months'],
          ['Billing frequency',a.billing_frequency??'Not recorded'],
          ['Next billing date',dateLabel(a.next_billing_date)],
          ['Agreement signed',dateLabel(a.signed_at)],
          ['Recorded billing method',a.billing_mode?.replace(/_/g,' ')??'Not recorded'],
          ['Automatic payment status',a.autopay_revoked?'Revoked':a.autopay_paused?'Paused':'Not verified'],
          ['Latest legacy billing status',a.latest_billing_status?.replace(/_/g,' ')??'Not recorded'],
          ['Legacy security invoice balance',a.legacy_cycle_balance==null?'Not recorded':formatCurrency(a.legacy_cycle_balance)]
        ].map(([label,value])=><div key={label}><dt className="text-gray-500">{label}</dt><dd className="font-medium text-gray-900">{value}</dd></div>)}
      </dl>
      <p className="text-xs text-gray-500">Initial term expiration does not mean monitoring service has ended. Monthly monitoring rate excludes recorded paper statement fees. Legacy security invoice balance does not include all MJVpay invoices.</p>
    </article>)}
  </section>;
}
