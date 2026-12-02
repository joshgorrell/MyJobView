import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

type Version = { effective_at: string; published_at: string; sales_commissions_enabled: boolean; project_incentives_enabled: boolean; pm_allowance_bps: number };

export function CompensationVersionHistory({ organizationId, draftExists, draftBusy }: { organizationId: string; draftExists: boolean; draftBusy: boolean }) {
  const [versions, setVersions] = useState<Version[]>([]);
  const [effective, setEffective] = useState('');
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setReady(false);
    setError('');
    void (async () => {
      try {
        const { data, error } = await supabase.from('compensation_program_versions')
          .select('effective_at,published_at,sales_commissions_enabled,project_incentives_enabled,pm_allowance_bps')
          .eq('organization_id', organizationId).order('effective_at', { ascending: false }).limit(50);
        if (!current) return;
        if (error) throw error;
        setVersions(data || []);
        setReady(true);
      } catch {
        if (current) setError('Unable to load version history.');
      } finally {
        if (current) setLoading(false);
      }
    })();
    return () => { current = false; };
  }, [organizationId, refresh]);
  const date = new Date(effective);
  const valid = Number.isFinite(date.getTime()) && date.getTime() > Date.now();
  async function publish() {
    if (!ready || !draftExists || draftBusy || publishing || !valid) return;
    setPublishing(true);
    setError('');
    setNotice('');
    try {
      const { error } = await supabase.rpc('publish_compensation_program_preview', { p_effective_at: date.toISOString() });
      if (error) throw error;
      setEffective('');
      setNotice('Preview version recorded. No compensation changes are active.');
      setRefresh(n => n + 1);
    } catch {
      setError('Unable to record preview version. Verify the future date and check for an existing version.');
    } finally {
      setPublishing(false);
    }
  }
  return <section className="border-t border-gray-700 pt-4 space-y-3">
    <div><h4 className="font-semibold text-white">Program version history</h4><p className="text-sm text-gray-400">Record a future-dated copy of the saved draft for review. Versions are permanent previews, not active payout rules.</p></div>
    <div className="flex flex-wrap items-end gap-3">
      <label className="block text-sm text-gray-300 min-w-0">Effective date and time (your local time)
        <input type="datetime-local" value={effective} onChange={e => setEffective(e.target.value)} disabled={publishing} className="block mt-1 max-w-full rounded-lg border border-gray-600 bg-gray-800 p-2 text-white" />
      </label>
      <button type="button" disabled={!ready || !draftExists || draftBusy || !valid || publishing} onClick={() => void publish()} className="rounded-lg border border-blue-500 px-3 py-2 text-sm text-blue-300 disabled:opacity-50">{publishing ? 'Recording…' : 'Record saved draft version'}</button>
    </div>
    {!draftExists && <p className="text-xs text-gray-400">Save a draft before recording a version.</p>}
    {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    {notice && <p role="status" className="text-sm text-green-400">{notice}</p>}
    {loading ? <p role="status" className="text-sm text-gray-400">Loading versions…</p> : ready ? <>
      {versions.length === 0 ? <p className="text-sm text-gray-400">No preview versions recorded.</p> : <div className="space-y-2">{versions.map(version => <div key={version.effective_at} className="rounded-lg border border-gray-700 p-3">
        <div className="flex flex-wrap justify-between gap-2"><strong className="text-sm text-white">{new Date(version.effective_at).toLocaleString()}</strong><span className="text-xs text-gray-400">Preview only</span></div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-2 text-sm text-gray-300"><span>Sales: {version.sales_commissions_enabled ? 'Enabled' : 'Disabled'}</span><span>Incentives: {version.project_incentives_enabled ? 'Enabled' : 'Disabled'}</span><span>PM allowance: {version.pm_allowance_bps / 100}%</span></div>
        <p className="text-xs text-gray-400 mt-2">Recorded {new Date(version.published_at).toLocaleString()}</p>
      </div>)}</div>}
      {versions.length === 50 && <p className="text-xs text-gray-400">Showing the latest 50 effective dates.</p>}
    </> : <button type="button" onClick={() => setRefresh(n => n + 1)} className="text-sm text-blue-400">Retry history</button>}
  </section>;
}
