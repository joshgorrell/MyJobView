import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

type PayrollRow = { id: string; full_name: string; sales_due: number; incentives: number };
const money = (value: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);

export function CompensationPayrollReview() {
  const [rows, setRows] = useState<PayrollRow[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setRows([]);
    setError(false);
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

  return <section className="mb-5 space-y-3 rounded-lg border border-gray-700 bg-gray-900/50 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-lg font-semibold text-white">Payroll review</h3><button type="button" disabled={busy} onClick={() => setRefresh(value => value + 1)} className="rounded border border-gray-600 px-3 py-1 text-sm text-white disabled:opacity-50">Refresh balances</button></div>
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
  </section>;
}
