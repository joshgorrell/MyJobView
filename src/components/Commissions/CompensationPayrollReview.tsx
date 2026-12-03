import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

type PayrollRow = { id: string; full_name: string; sales_due: number; incentives: number };
type Award = { id: string; project_id: string; sales_order_id: string; amount_cents: number; recipients: {employee_id: string; name: string; amount_cents: number}[] };
const money = (value: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);

export function CompensationPayrollReview() {
  const [awards, setAwards] = useState<Award[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [reference, setReference] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [awardError, setAwardError] = useState('');
  const [rows, setRows] = useState<PayrollRow[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setRows([]);
    setAwards([]); setAwardError('');
    setError(false);
    void supabase.rpc('get_fixed_incentive_payroll_awards').abortSignal(controller.signal).then(({data,error}) => {
      if (controller.signal.aborted) return;
      if (error || !Array.isArray(data)) setAwardError('Unable to load approved awards. Refresh balances to retry.');
      else setAwards(data);
    }, () => { if (!controller.signal.aborted) setAwardError('Unable to load approved awards. Refresh balances to retry.'); });
    void supabase.rpc('get_compensation_payroll_review').abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error || !Array.isArray(data)) { setRows([]); setError(true); }
      else setRows(data);
      setBusy(false);
    }, () => {
      if (controller.signal.aborted) return;
      setRows([]); setError(true); setBusy(false);
    });
    return () => controller.abort();
  }, [refresh]);

  async function record(award: Award) {
    if (saving || !confirmed || !reference.trim() || selected !== award.id) return;
    setSaving(true); setAwardError('');
    try {
      const {error} = await supabase.rpc('record_fixed_incentive_payroll',{p_calculation:award.id,p_reference:reference.trim(),p_expected_cents:Number(award.amount_cents)});
      if (error) throw error;
      setSelected(null); setReference(''); setConfirmed(false); setRefresh(v=>v+1);
    } catch { setAwardError('Unable to record payroll. Refresh and verify the award before retrying.'); }
    finally { setSaving(false); }
  }
  return <section className="mb-5 space-y-3 rounded-lg border border-gray-700 bg-gray-900/50 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-lg font-semibold text-white">Payroll review</h3><button type="button" disabled={busy || saving} onClick={() => setRefresh(value => value + 1)} className="rounded border border-gray-600 px-3 py-1 text-sm text-white disabled:opacity-50">Refresh balances</button></div>
    <p className="text-sm text-gray-400">Unpaid sales balances ready to pay and approved project incentives awaiting payroll review.</p>
    {busy && <p role="status" className="text-sm text-gray-400">Loading payroll balances…</p>}
    {error && <p role="alert" className="text-sm text-red-400">Unable to load payroll balances. <button type="button" className="underline" onClick={() => setRefresh(value => value + 1)}>Retry</button></p>}
    {!busy && !error && rows.length === 0 && <p className="text-sm text-gray-400">No approved unpaid earnings to review.</p>}
    {!busy && !error && rows.length > 0 && <><div className="grid gap-2 text-sm text-gray-300 sm:grid-cols-2"><p>Total sales ready to pay: <strong>{money(rows.reduce((sum,row) => sum + Number(row.sales_due),0))}</strong></p><p>Total incentives for review: <strong>{money(rows.reduce((sum,row) => sum + Number(row.incentives),0))}</strong></p></div><ul className="space-y-2">
      {rows.map(row => <li key={row.id} className="grid gap-2 rounded border border-gray-700 p-3 text-sm text-gray-300 sm:grid-cols-3">
        <strong className="break-words text-white">{row.full_name}</strong>
        <span>{money(row.sales_due)} sales ready to pay</span>
        <span>{money(row.incentives)} incentives for review</span>
      </li>)}
    </ul></>}
    <h4 className="font-semibold text-white">Approved fixed project awards</h4>
    <p className="text-sm text-gray-400">Record payment only after every recipient in the award has been paid through payroll. This does not send money.</p>
    {awardError && <p role="alert" className="text-sm text-red-400">{awardError}</p>}
    {awards.map(award => <div key={award.id} className="space-y-2 rounded border border-gray-700 p-3 text-sm text-gray-300">
      <p className="break-all">Sales order: {award.sales_order_id}</p><strong>{money(Number(award.amount_cents)/100)}</strong>
      <ul>{award.recipients?.map(person => <li key={person.employee_id} className="flex flex-wrap justify-between gap-2"><span>{person.name}</span><span>{money(Number(person.amount_cents)/100)}</span></li>)}</ul>
      {selected === award.id ? <div className="space-y-2"><label className="block">Payroll reference<input maxLength={200} value={reference} disabled={saving} onChange={e=>setReference(e.target.value)} className="block w-full rounded border border-gray-600 bg-gray-800 p-2 text-white" /></label><label className="flex gap-2"><input type="checkbox" checked={confirmed} disabled={saving} onChange={e=>setConfirmed(e.target.checked)}/>All listed recipients have been paid.</label><div className="flex flex-wrap gap-2"><button type="button" disabled={saving || !confirmed || !reference.trim()} onClick={()=>void record(award)} className="rounded bg-blue-600 px-3 py-2 text-white disabled:opacity-50">Record completed payroll</button><button type="button" disabled={saving} onClick={()=>setSelected(null)}>Cancel</button></div></div> : <button type="button" disabled={saving} onClick={()=>{setSelected(award.id);setReference('');setConfirmed(false);}} className="rounded border border-gray-600 px-3 py-2">Review payment</button>}
    </div>)}
  </section>;
}
