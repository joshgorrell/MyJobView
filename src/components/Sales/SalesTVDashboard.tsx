import { useTvBuildRefresh } from '../TV/useTvBuildRefresh';
import { SalesTvView } from './SalesTvView';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { loadSalesTvSnapshot, type SalesTvSnapshot } from '../../../supabase/functions/_shared/tv-sales-snapshot';
import { Settings2, X } from 'lucide-react';

const formatSalesTvError = (error: unknown): string => {
  if (error && typeof error === 'object') {
    const e = error as Record<string, unknown>;
    const parts = ['code', 'message', 'details', 'hint']
      .filter(key => typeof e[key] === 'string' && e[key])
      .map(key => `${key}: ${e[key]}`);
    if (parts.length) return parts.join(' | ');
    try { return JSON.stringify(error); } catch { return 'Unknown structured error'; }
  }
  return error instanceof Error ? error.message : String(error);
};

export default function SalesTVDashboard() {
  useTvBuildRefresh();
  const { profile } = useAuth();
  return <SalesTVForDealer key={profile?.organization_id ?? 'none'} />;
}

function SalesTVForDealer() {
  const { profile } = useAuth();
  const [snapshot, setSnapshot] = useState<SalesTvSnapshot | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [officeOptions, setOfficeOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadingRef = useRef(false);
  const pendingRef = useRef(false);
  const activeRef = useRef(false);
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);

  useEffect(() => {
    const orgId = profile?.organization_id;
    if (!orgId) return;
    let cancelled = false;
    supabase.from('company_offices').select('id, name').eq('organization_id', orgId).order('name')
      .then(({ data: offices, error }) => {
        if (!cancelled && !error) setOfficeOptions(offices || []);
      });
    return () => { cancelled = true; };
  }, [profile?.organization_id]);

  const load = useCallback(async () => {
    if (!profile?.organization_id || !activeRef.current) return;
    if (loadingRef.current) { pendingRef.current = true; return; }
    loadingRef.current = true;
    try {
      const next = await loadSalesTvSnapshot(supabase, profile.organization_id);
      if (!activeRef.current) return;
      setSnapshot(next);
      setLoadError(null);
      setLastUpdate(new Date());
    } catch (error) {
      console.error('Sales TV refresh failed:', error);
      if (!activeRef.current) return;
      setLoadError(formatSalesTvError(error));
    } finally {
      loadingRef.current = false;
      if (pendingRef.current && activeRef.current) { pendingRef.current = false; void load(); }
    }
  }, [profile?.organization_id]);

  useEffect(() => {
    const orgId = profile?.organization_id;
    if (!orgId) return;
    activeRef.current = true;
    let pending: ReturnType<typeof setTimeout> | undefined;
    const refreshSoon = () => {
      if (pending) clearTimeout(pending);
      pending = setTimeout(() => { pending = undefined; void load(); }, 500);
    };
    void load();
    const interval = window.setInterval(() => { void load(); }, 30000);
    const channel = supabase.channel(`sales-tv-${orgId}`);
    for (const table of ['sales_orders', 'proposals', 'sales_monthly_stats', 'profiles']) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `organization_id=eq.${orgId}` }, refreshSoon);
    }
    channel.subscribe(status => {
      if (!activeRef.current) return;
      const active = status === 'SUBSCRIBED';
      setRealtimeConnected(active);
      if (active) refreshSoon();
    });
    const onFocus = () => { refreshSoon(); };
    const onVisibility = () => { if (document.visibilityState === 'visible') refreshSoon(); };
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      activeRef.current = false;
      pendingRef.current = false;
      window.clearInterval(interval);
      if (pending) clearTimeout(pending);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      void supabase.removeChannel(channel);
    };
  }, [load, profile?.organization_id]);

  return (
    <SalesTvView snapshot={snapshot} lastUpdate={lastUpdate} loadError={loadError} realtimeConnected={realtimeConnected}
      retry={() => void load()}
      actions={(
        <div className="relative">
              <button type="button" aria-label="Sales TV settings" title="Sales TV settings"
                aria-expanded={settingsOpen} onClick={() => setSettingsOpen(open => !open)}
                className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400">
                <Settings2 className="h-4 w-4" />
              </button>
              {settingsOpen && <div className="absolute right-0 top-full z-50 mt-2 w-72 rounded-xl border border-slate-700 bg-slate-900 p-4 text-sm shadow-2xl">
                <div className="mb-3 flex items-center justify-between">
                  <span className="font-bold text-slate-100">Scoreboard settings</span>
                  <button type="button" aria-label="Close settings" onClick={() => setSettingsOpen(false)} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
                </div>
                <label htmlFor="sales-tv-office" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-400">Office</label>
                <select id="sales-tv-office" value="all" onChange={() => {}}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white">
                  <option value="all">All Offices</option>
                  {officeOptions.map(office => <option key={office.id} value={office.id} disabled>{office.name} — coming soon</option>)}
                </select>
                <p className="mt-2 text-xs leading-relaxed text-amber-300">Office-specific totals are unavailable until all sales and invoice sources can be filtered reliably. Company-wide data is shown.</p>
              </div>}
            </div>
      )}
    />
  );
}
