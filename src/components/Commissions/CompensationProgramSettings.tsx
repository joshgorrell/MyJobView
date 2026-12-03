import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';

type Policy = { sales: boolean; incentives: boolean; allowance_bps: number; revision: number };

export function CompensationProgramSettings() {
  const { profile } = useAuth();
  if (!profile?.organization_id || profile.role !== 'admin' || !profile.is_active) return null;
  return <ProgramForm key={profile.id + ':' + profile.organization_id} />;
}

function ProgramForm() {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [allowance, setAllowance] = useState('');
  const [busy, setBusy] = useState(true);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [conflict, setConflict] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setPolicy(null);
    setBusy(true);
    setError('');
    setSaved(false);
    setConflict(false);
    void supabase.rpc('get_compensation_program_settings').abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      setBusy(false);
      if (error || !data) {
        setError('Unable to load the current dealer settings.');
        return;
      }
      setPolicy(data as Policy);
      setAllowance(String(data.allowance_bps / 100));
    });
    return () => controller.abort();
  }, [reload]);

  const valid = /^\d+(\.\d{1,2})?$/.test(allowance) && Number(allowance) <= 50;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!policy || !valid || busy || conflict) return;
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      const { data, error } = await supabase.rpc('save_compensation_program_settings', {
        p_sales: policy.sales, p_incentives: policy.incentives, p_allowance_bps: Math.round(Number(allowance) * 100),
        p_expected_revision: policy.revision,
      });
      if (error || !Number.isSafeInteger(data)) {
        setConflict(error?.code === '40001');
        setError(error?.code === '40001' ? 'Another administrator saved changes. Reload the settings before editing again.' : 'Unable to save dealer settings.');
        return;
      }
      setPolicy({ ...policy, revision: data });
      setSaved(true);
    } finally {
      setBusy(false);
    }
  }

  return <section className="rounded-xl border border-gray-700 bg-gray-900/50 p-4 sm:p-5 space-y-4">
    <div>
      <h3 className="text-base font-semibold text-white">Dealer programs and PM labor</h3>
      <p className="text-sm text-gray-400">Settings apply to new eligible activity. Existing earnings and order budgets are preserved.</p>
    </div>
    {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    {busy && !policy && <p role="status" className="text-sm text-gray-400">Loading settings…</p>}
    {(!policy || conflict) && !busy && <button type="button" onClick={() => setReload(value => value + 1)} className="text-blue-400">Reload settings</button>}
    {policy && <form onSubmit={save} className="space-y-4">
      <fieldset disabled={busy || conflict} onChange={() => setSaved(false)} className="grid gap-4 sm:grid-cols-2">
        <label className="flex items-center gap-3 text-sm text-gray-300">
          <input type="checkbox" checked={policy.sales} onChange={e => setPolicy({ ...policy, sales: e.target.checked })} /> Sales Commissions
        </label>
        <label className="flex items-center gap-3 text-sm text-gray-300">
          <input type="checkbox" checked={policy.incentives} onChange={e => setPolicy({ ...policy, incentives: e.target.checked })} /> Project Incentives
        </label>
        <label className="block text-sm text-gray-300">PM labor allowance for new orders (%)
          <input type="number" min="0" max="50" step="0.01" required value={allowance} onChange={e => setAllowance(e.target.value)}
            className="block mt-1 w-full sm:w-44 rounded-lg border border-gray-600 bg-gray-800 p-2 text-white" />
        </label>
      </fieldset>
      <button type="submit" disabled={!valid || busy || conflict} className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white disabled:opacity-50">
        {busy ? 'Saving…' : 'Save Settings'}
      </button>
      {saved && <span role="status" className="ml-3 text-sm text-green-400">Dealer settings saved</span>}
    </form>}
  </section>;
}
