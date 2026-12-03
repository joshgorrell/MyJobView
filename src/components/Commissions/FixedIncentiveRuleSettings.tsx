import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';

export type FixedIncentiveRule = { amountCents: number; delay: number; finalPayment: boolean; revision: number };

export function FixedIncentiveRuleSettings() {
  const { profile } = useAuth();
  if (profile?.role !== 'admin' || !profile.is_active || !profile.organization_id) return null;
  return <RuleForm key={profile.id + ':' + profile.organization_id} />;
}

function RuleForm() {
  const [revision, setRevision] = useState<number | null>(null);
  const [amount, setAmount] = useState('');
  const [delay, setDelay] = useState('0');
  const [finalPayment, setFinalPayment] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setRevision(null);
    setError('');
    void supabase.rpc('get_fixed_project_incentive').abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error || !data) { setError('Unable to load the project incentive rule.'); return; }
      const rule: FixedIncentiveRule | null = data.rule;
      setRevision(rule?.revision ?? 0);
      setAmount(rule ? String(rule.amountCents / 100) : '');
      setDelay(String(rule?.delay ?? 0));
      setFinalPayment(rule?.finalPayment ?? false);
    });
    return () => controller.abort();
  }, [reload]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (revision === null || busy) return;
    setBusy(true); setMessage(''); setError('');
    try {
      const { data, error } = await supabase.rpc('save_fixed_project_incentive_rule', {
        p_cents: Math.round(Number(amount) * 100), p_delay: Number(delay), p_final: finalPayment, p_revision: revision,
      });
      if (error || !Number.isInteger(data)) {
        setError(error?.code === '40001' ? 'The rule changed. Reload before saving again.' : 'Unable to save the incentive rule.');
        return;
      }
      setRevision(data);
      setMessage('Incentive rule saved for new evaluations.');
    } finally {
      setBusy(false);
    }
  }

  const input = 'mt-1 block w-full rounded border border-gray-600 bg-gray-800 p-2 text-white';
  return <section className="space-y-3 rounded-xl border border-gray-700 bg-gray-900/50 p-4">
    <h3 className="font-semibold text-white">Fixed project incentive</h3>
    <p className="text-sm text-gray-400">Set the approved pool for new evaluations. Each award requires approved project hours, quality review, and a separate reviewer.</p>
    {error && <p role="alert" className="text-sm text-red-400">{error} <button type="button" className="underline" onClick={() => setReload(value => value + 1)}>Reload</button></p>}
    {message && <p role="status" className="text-sm text-green-400">{message}</p>}
    {revision !== null && <form onSubmit={save} className="grid items-end gap-3 text-sm text-gray-300 sm:grid-cols-2">
      <label>Approved award pool ($)
        <input type="number" min=".01" max="100000" step=".01" required value={amount} onChange={e => setAmount(e.target.value)} className={input} />
      </label>
      <label>Quality review delay after completion (days)
        <input type="number" min="0" max="365" required value={delay} onChange={e => setDelay(e.target.value)} className={input} />
      </label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={finalPayment} onChange={e => setFinalPayment(e.target.checked)} /> Require final payment</label>
      <button type="submit" disabled={busy} className="justify-self-start rounded bg-blue-600 px-4 py-2 text-white disabled:opacity-50">Save incentive rule</button>
    </form>}
  </section>;
}
