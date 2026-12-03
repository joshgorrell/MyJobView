import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../../lib/supabase';

export function ProjectLaborAllowance({ orderId, organizationId, onSaved }: {
  orderId: string;
  organizationId: string;
  onSaved: () => void;
}) {
  const [current, setCurrent] = useState<number | null>(null);
  const [percentage, setPercentage] = useState('');
  const [reason, setReason] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoaded(false);
    setError('');
    void supabase.from('sales_orders').select('pm_allocation_percentage').eq('id', orderId)
      .eq('organization_id', organizationId).abortSignal(controller.signal).single().then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error || !data) { setError('Unable to load the project allowance.'); return; }
        const rate = data.pm_allocation_percentage == null ? null : Number(data.pm_allocation_percentage);
        setCurrent(rate);
        setPercentage(String(rate ?? 5));
        setLoaded(true);
      });
    return () => controller.abort();
  }, [organizationId, orderId, reload]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      const { data, error } = await supabase.rpc('set_project_pm_allowance', {
        p_order: orderId, p_percentage: Number(percentage), p_reason: reason.trim(), p_expected: current,
      });
      if (error) {
        setError(error.code === '40001' ? 'The allowance changed. Reload before saving again.' : error.message);
        return;
      }
      setCurrent(Number(data));
      setReason('');
      setSaved(true);
      onSaved();
    } finally {
      setBusy(false);
    }
  }
  return <section className="space-y-3 rounded-lg border border-gray-700 bg-gray-800 p-4">
    <h3 className="font-semibold text-white">Project PM labor allowance</h3>
    <p className="text-sm text-gray-400">Reserve a share of this order’s quoted hours for PM labor. The field target updates with the same allowance.</p>
    {error && <p role="alert" className="text-sm text-red-400">{error} <button type="button" className="underline" onClick={() => setReload(value => value + 1)}>Reload</button></p>}
    {loaded && <form onSubmit={save} className="grid items-end gap-3 text-sm text-gray-300 sm:grid-cols-[1fr_2fr_auto]">
      <label>PM allowance (%)
        <input type="number" min="0" max="50" step=".01" required value={percentage} onChange={e => setPercentage(e.target.value)}
          className="mt-1 block w-full rounded border border-gray-600 bg-gray-900 p-2" />
      </label>
      <label>Reason for change
        <input required maxLength={500} value={reason} onChange={e => setReason(e.target.value)}
          className="mt-1 block w-full rounded border border-gray-600 bg-gray-900 p-2" />
      </label>
      <button type="submit" disabled={busy || !reason.trim()} className="rounded bg-blue-600 px-4 py-2 text-white disabled:opacity-50">Save allowance</button>
    </form>}
    {saved && <p role="status" className="text-sm text-green-400">Project allowance saved</p>}
  </section>;
}
