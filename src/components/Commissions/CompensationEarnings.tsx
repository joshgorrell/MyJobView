import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

type Earning = {
  id: string;
  employee: string;
  employee_id: string;
  program: 'sale' | 'project_incentive';
  earning_type: string;
  earned_at: string;
  status: string;
  approval_status: string;
  amount: number | null;
  paid: number | null;
  missed_potential?: number | null;
};

const dollars = (amount: number | null) => amount === null ? '—' :
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);

const statuses: Record<string, string> = {
  provisional: 'Provisional', approved: 'Approved', denied: 'Denied',
  pending: 'Pending collection', accruing: 'Accruing', ready_to_pay: 'Ready to pay',
  paid: 'Paid', pending_approval: 'Approval pending', auto_approved: 'Approved',
  rejected: 'Rejected', on_hold: 'On hold',
};

export function CompensationEarnings({ incentivesOnly = false, employees = [] }: {
  incentivesOnly?: boolean;
  employees?: { id: string; full_name: string }[];
}) {
  const [employee, setEmployee] = useState('');
  const [rows, setRows] = useState<Earning[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setRows([]);
    setError(false);
    void supabase.rpc('get_compensation_earnings', {
      p_employee: employee || null, p_incentives_only: incentivesOnly,
    }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error || !Array.isArray(data)) setError(true);
      else setRows(data);
      setBusy(false);
    }, () => {
      if (controller.signal.aborted) return;
      setRows([]); setError(true); setBusy(false);
    });
    return () => controller.abort();
  }, [employee, incentivesOnly, refresh]);

  return <section className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold text-white">{incentivesOnly ? 'Project incentives' : 'Employee earnings'}</h2>
        <p className="text-sm text-gray-400">Latest 100 earning entries{incentivesOnly ? ', including historical Test & Tune bonuses' : ''}.</p>
      </div>
      <button type="button" disabled={busy} onClick={() => setRefresh(v=>v+1)} className="rounded border border-gray-600 px-3 py-2 text-sm text-white disabled:opacity-50">Refresh earnings</button>
      {employees.length > 0 && <label className="text-sm text-gray-300">Employee
        <select value={employee} onChange={e => setEmployee(e.target.value)}
          className="mt-1 block w-full max-w-64 rounded border border-gray-600 bg-gray-800 p-2 text-white">
          <option value="">All employees</option>
          {employees.map(person => <option key={person.id} value={person.id}>{person.full_name}</option>)}
        </select>
      </label>}
    </div>
    {busy && <p role="status" className="text-sm text-gray-400">Loading earnings…</p>}
    {error && <p role="alert" className="text-sm text-red-400">Unable to load earnings. <button type="button" className="underline" onClick={() => setRefresh(value => value + 1)}>Retry</button></p>}
    {!busy && !error && rows.length === 0 && <p className="text-sm text-gray-400">No earnings match this selection.</p>}
    <ul className="space-y-2">{rows.map(row => <li key={[row.program,row.id,row.employee_id,row.earning_type].join(':')}
      className="grid min-w-0 gap-3 rounded-lg border border-gray-700 bg-gray-800 p-3 text-sm text-gray-200 sm:grid-cols-3 lg:grid-cols-4">
      <div><p className="break-words font-semibold text-white">{row.employee}</p>
        <p className="text-gray-400">{row.program === 'project_incentive' ? 'Project incentive' : 'Commission'} · {row.earning_type.replace(/_/g, ' ')}</p></div>
      <div><p>{statuses[row.status] ?? row.status}</p>{row.program === 'sale' && <p className="text-gray-400">{statuses[row.approval_status] ?? row.approval_status}</p>}</div>
      <div><p>{dollars(row.amount)} calculated</p><p className="text-gray-400">{dollars(row.paid)} paid</p>{row.missed_potential != null && row.missed_potential > 0 && <p className="text-amber-300">{dollars(row.missed_potential)} missed potential at full goal (invoice basis)</p>}</div>
      <time className="text-gray-400" dateTime={row.earned_at}>{new Date(row.earned_at).toLocaleDateString()}</time>
    </li>)}</ul>
  </section>;
}
