import { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';
import { CompensationVersionHistory } from './CompensationVersionHistory';

export function CompensationProgramDraftSettings() {
  const { profile } = useAuth();
  if (!profile?.organization_id || profile.role !== 'admin' || !profile.is_active) return null;
  return <DraftForm key={profile.id + ':' + profile.organization_id} organizationId={profile.organization_id} />;
}

function DraftForm({ organizationId }: { organizationId: string }) {
  const [sales, setSales] = useState<boolean | null>(null);
  const [incentives, setIncentives] = useState(false);
  const [allowance, setAllowance] = useState('');
  const [exists, setExists] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setLoaded(false);
    setError('');
    setSaved(false);
    void (async () => {
      try {
        const { data, error } = await supabase.from('compensation_program_drafts')
          .select('sales_commissions_enabled,project_incentives_enabled,pm_allowance_bps')
          .eq('organization_id', organizationId).maybeSingle();
        if (!current) return;
        if (error) throw error;
        setExists(!!data);
        setSales(data?.sales_commissions_enabled ?? null);
        setIncentives(data?.project_incentives_enabled ?? false);
        setAllowance(data ? String(data.pm_allowance_bps / 100) : '');
        setLoaded(true);
      } catch {
        if (current) setError('Unable to load draft settings. No changes have been made.');
      } finally {
        if (current) setLoading(false);
      }
    })();
    return () => { current = false; };
  }, [organizationId, retry]);

  const valid = sales !== null && /^\d+(\.\d{1,2})?$/.test(allowance) && Number(allowance) <= 100;
  async function save() {
    if (!loaded || !valid || saving || sales === null) return;
    setSaving(true);
    setSaved(false);
    setError('');
    const payload = { sales_commissions_enabled: sales, project_incentives_enabled: incentives, pm_allowance_bps: Math.round(Number(allowance) * 100) };
    try {
      const query = exists
        ? supabase.from('compensation_program_drafts').update(payload).eq('organization_id', organizationId)
        : supabase.from('compensation_program_drafts').insert({ organization_id: organizationId, ...payload });
      const { data, error } = await query.select('organization_id').single();
      if (error || data?.organization_id !== organizationId) throw error || new Error('Draft not saved');
      setExists(true);
      setSaved(true);
    } catch {
      setError('Unable to save draft. Reload before retrying if another administrator created it.');
    } finally {
      setSaving(false);
    }
  }

  return <section className="rounded-xl border border-gray-700 bg-gray-900/50 p-4 sm:p-5 space-y-4">
    <div><h3 className="text-base font-semibold text-white">Compensation programs</h3><p className="text-sm text-gray-400">Draft configuration only. Saving does not activate programs or change existing earnings or labor budgets.</p></div>
    {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    {loading ? <p role="status" className="text-sm text-gray-400">Loading draft…</p> : !loaded ? <button type="button" onClick={() => setRetry(n => n + 1)} className="text-blue-400">Retry</button> : <>
      <fieldset disabled={saving} className="space-y-4">
        <label className="block text-sm text-gray-300">Sales Commissions
          <select value={sales === null ? '' : String(sales)} onChange={e => { setSales(e.target.value === '' ? null : e.target.value === 'true'); setSaved(false); }} className="block mt-1 w-full sm:w-64 rounded-lg border border-gray-600 bg-gray-800 p-2 text-white">
            <option value="">Choose a draft setting</option><option value="true">Enabled</option><option value="false">Disabled</option>
          </select>
        </label>
        <label className="flex items-center gap-3 text-sm text-gray-300"><input type="checkbox" checked={incentives} onChange={e => { setIncentives(e.target.checked); setSaved(false); }} /> Enable Project Incentives in draft</label>
        <label className="block text-sm text-gray-300">PM labor allowance (%)
          <input type="number" min="0" max="100" step="0.01" value={allowance} onChange={e => { setAllowance(e.target.value); setSaved(false); }} className="block mt-1 w-full sm:w-40 rounded-lg border border-gray-600 bg-gray-800 p-2 text-white" />
        </label>
        <p className="text-xs text-gray-400">The allowance is separate from incentive participation and incentive shares.</p>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3"><button type="button" disabled={!valid || saving} onClick={() => void save()} className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save draft'}</button><button type="button" disabled={saving} onClick={() => setRetry(n => n + 1)} className="text-sm text-gray-300">Reload draft</button>{saved && <span role="status" className="text-sm text-green-400">Draft saved</span>}</div>
      <CompensationVersionHistory organizationId={organizationId} draftExists={exists} draftBusy={saving} />
    </>}
  </section>;
}
