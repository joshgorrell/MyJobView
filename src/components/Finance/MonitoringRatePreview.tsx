import { useState } from 'react';
import { formatCurrency } from '../../lib/utils';
import { previewRateAdjustment, type RateCandidate } from '../../lib/monitoringRateAdjustments';

export default function MonitoringRatePreview({ accounts }: { accounts: (RateCandidate & { label: string })[] }) {
  const [amount,setAmount] = useState('2');
  const [kind,setKind] = useState<'fixed'|'percentage'>('fixed');
  const [date,setDate] = useState('');
  const [excluded,setExcluded] = useState<string[]>([]);
  const [query,setQuery] = useState('');
  const [termFilter,setTermFilter] = useState('all');
  const input = /^\d+(\.\d{1,2})?$/.test(amount) ? Math.round(Number(amount)*100) : 0;
  const adjustment = kind === 'fixed' ? {kind, cents:input} as const : {kind,basisPoints:input} as const;
  const rows = accounts.filter(a=>a.label.toLowerCase().includes(query.toLowerCase()) && (termFilter==='all' || (termFilter==='expired' && date && a.initialTermEnd && a.initialTermEnd < date) || (termFilter==='unknown' && !a.initialTermEnd))).map(a=>{
    const skip = excluded.includes(a.id);
    const result = previewRateAdjustment({...a,excluded:skip},adjustment,date);
    const delta = a.monthlyRateCents === null || !Number.isSafeInteger(input) || input <= 0 ? null : kind==='fixed'?input:Math.round(a.monthlyRateCents*input/10000);
    return {...a,...result,skip,delta};
  });
  const scenario = rows.reduce((sum,a)=>sum+(!a.skip && a.delta!==null?a.delta:0),0);
  const eligible = rows.filter(a=>a.proposedRateCents!==null);
  return <section className="rounded-xl border border-gray-200 bg-white p-5 space-y-3">
    <h3 className="font-semibold text-gray-900">Bulk monitoring rate preview</h3>
    <p className="text-sm text-gray-600">Planning only. Scenario totals are not approved increases. Contract eligibility, notice and prepaid periods must be verified before scheduling.</p>
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <label>Increase type<select className="block border rounded p-2 w-full" value={kind} onChange={e=>setKind(e.target.value==='fixed'?'fixed':'percentage')}><option value="fixed">Monthly dollars</option><option value="percentage">Percentage</option></select></label>
      <label>Increase<input className="block border rounded p-2 w-full" inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
      <label>Proposed effective date<input className="block border rounded p-2 w-full" type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
    </div>
    <label>Initial term status<select className="block border rounded p-2 w-full" value={termFilter} onChange={e=>setTermFilter(e.target.value)}><option value="all">All active agreements</option><option value="expired">Estimated term ended before effective date</option><option value="unknown">Missing term information</option></select></label>
    <label>Search agreements<input className="block border rounded p-2 w-full" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
      <div>Scenario monthly increase: <strong>{formatCurrency(scenario/100)}</strong></div>
      <div>Scenario annual increase: <strong>{formatCurrency(scenario*12/100)}</strong></div>
      <div>Verified eligible: <strong>{eligible.length} / {rows.length}</strong></div>
    </div>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Include','Agreement','Estimated term end','Current monthly','Scenario monthly','Eligibility exceptions'].map(x=><th key={x} className="p-2">{x}</th>)}</tr></thead><tbody>
      {rows.map(a=><tr key={a.id} className="border-t"><td className="p-2"><input type="checkbox" aria-label={'Include '+a.label} checked={!a.skip} onChange={e=>setExcluded(old=>e.target.checked?old.filter(id=>id!==a.id):[...old,a.id])}/></td><td className="p-2">{a.label}</td><td className="p-2">{a.initialTermEnd ?? "Unknown"}</td><td className="p-2">{a.monthlyRateCents===null?'—':formatCurrency(a.monthlyRateCents/100)}</td><td className="p-2">{a.skip||a.delta===null||a.monthlyRateCents===null?'—':formatCurrency((a.monthlyRateCents+a.delta)/100)}</td><td className="p-2">{a.reasons.join('; ')||'Verified'}</td></tr>)}
    </tbody></table></div>
  </section>;
}
