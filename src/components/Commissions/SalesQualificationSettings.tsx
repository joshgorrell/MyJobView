import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';

type Qualification = { period: string; fiscalStart: string; booked: number; goal: number | null; retailRate: number | null };
type Employee = { id: string; full_name: string };
const money = (amount: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);

export function SalesQualificationSettings() {
  const { profile } = useAuth();
  if (profile?.role !== 'admin' || !profile.is_active || !profile.organization_id) return null;
  return <SalesRules key={profile.id + ':' + profile.organization_id} organizationId={profile.organization_id} />;
}

function SalesRules({ organizationId }: { organizationId: string }) {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employee, setEmployee] = useState('');
  const [evidence, setEvidence] = useState<Qualification | null>(null);
  const [goal, setGoal] = useState('');
  const [retailRate, setRetailRate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void supabase.from('profiles').select('id,full_name').eq('organization_id', organizationId)
      .eq('is_active', true).is('contact_id', null).order('full_name').abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) { setError('Unable to load employees.'); return; }
        setEmployees((data || []) as Employee[]);
      });
    return () => controller.abort();
  }, [organizationId]);
  useEffect(() => {
    const controller = new AbortController();
    setEvidence(null);
    setGoal('');
    setError('');
    void supabase.rpc('get_sales_qualification', { p_employee: employee || null }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error || !data) { setError('Unable to verify sales qualification.'); return; }
      setEvidence(data as Qualification);
      setRetailRate(data.retailRate === null ? '' : String(data.retailRate));
    });
    return () => controller.abort();
  }, [employee, reload]);

  async function save(event: FormEvent<HTMLFormElement>, kind: 'service' | 'retail') {
    event.preventDefault();
    if (!evidence || busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { error } = kind === 'service'
        ? await supabase.rpc('save_service_sales_goal', { p_employee: employee, p_period: evidence.period, p_goal: Number(goal) })
        : await supabase.rpc('save_compensation_retail_rate', { p_rate: Number(retailRate), p_expected: evidence.retailRate });
      if (error) {
        setError(error.code === '23505' || error.code === '40001' ? 'Another administrator has saved this setting. Reload before retrying.' : 'Unable to save this sales setting.');
        return;
      }
      setMessage(kind === 'service' ? 'Approved goal recorded for new service invoices.' : 'Retail rate saved for new invoices.');
      setReload(value => value + 1);
    } finally {
      setBusy(false);
    }
  }

  const label = 'block text-sm text-gray-300';
  const input = 'mt-1 block w-full rounded border border-gray-600 bg-gray-800 p-2 text-white';
  const button = 'rounded bg-blue-600 px-3 py-2 text-sm text-white disabled:opacity-50';
  return <section className="space-y-4 rounded-xl border border-gray-700 bg-gray-900/50 p-4">
    <h3 className="font-semibold text-white">Standalone sales commissions</h3>
    <p className="text-sm text-gray-400">Applies when a new service or retail invoice is posted with a salesperson assignment and Sales Commissions is enabled.</p>
    {error && <p role="alert" className="text-sm text-red-400">{error} <button type="button" onClick={() => setReload(value => value + 1)} className="underline">Reload</button></p>}
    {message && <p role="status" className="text-sm text-green-400">{message}</p>}
    <div className="grid gap-4 lg:grid-cols-2">
      <form onSubmit={event => void save(event,'service')} className="space-y-3 rounded border border-gray-700 p-3">
        <h4 className="font-medium text-white">Service goal qualification</h4>
        <label className={label}>Employee
          <select value={employee} disabled={busy} onChange={event => { setEmployee(event.target.value); setMessage(''); }} className={input}>
            <option value="">Choose an employee</option>
            {employees.map(person => <option key={person.id} value={person.id}>{person.full_name}</option>)}
          </select>
        </label>
        {employee && evidence && <>
          <p className="text-sm text-gray-300">Booked from {evidence.fiscalStart} through {evidence.period} <strong className="text-white">{money(evidence.booked)}</strong></p>
          {evidence.goal === null ? <>
            <label className={label}>Approved fiscal YTD goal through {evidence.period} ($)
              <input required type="number" min="0.01" step="0.01" value={goal} onChange={event => setGoal(event.target.value)} className={input} />
            </label>
            <button type="submit" disabled={busy || !(Number(goal) > 0)} className={button}>Save approved goal</button>
          </> : <p className="text-sm text-gray-300">Approved goal <strong>{money(evidence.goal)}</strong> · Qualification <strong>{Math.min(100, 100 * evidence.booked / evidence.goal).toFixed(1)}%</strong> of the service rate, capped at 3%.</p>}
        </>}
      </form>
      <form onSubmit={event => void save(event,'retail')} className="space-y-3 rounded border border-gray-700 p-3">
        <h4 className="font-medium text-white">Retail rate</h4>
        <label className={label}>Approved rate on collected revenue (%)
          <input required type="number" min="0" max="100" step="0.01" value={retailRate} onChange={event => setRetailRate(event.target.value)} className={input} />
        </label>
        <button type="submit" disabled={busy || !evidence || retailRate === ''} className={button}>Save retail rate</button>
      </form>
    </div>
  </section>;
}
