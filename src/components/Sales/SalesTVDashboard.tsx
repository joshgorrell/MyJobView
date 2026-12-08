import { TvChannelHeader, tvPanelClass, tvPanelHeaderClass, tvPanelTitleClass } from '../Shared/TvChannelHeader';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { fetchAllRepGoalProgress, fetchTvDashboardData, type RepGoalProgress, type TvDashboardData } from '../../lib/salesKpis';
import { Award, DollarSign, FileCheck2, Target, Settings2, X } from 'lucide-react';

interface RecentSale {
  id: string;
  repId: string | null;
  creator: string | null;
  bookedAt: string;
}

const EMPTY: TvDashboardData = {
  averageSale: 0,
  averageMarginPct: 0,
  salesOrderCount: 0,
  monthlyRevenue: 0,
  pipelineValue: 0,
  proposalsOut: 0,
  proposalsCreated: 0,
  winRate: 0,
  conversionRate: 0,
  averageDealSize: 0,
  ytdTotal: 0,
  prevYearSamePeriod: 0,
  prevYearFull: 0,
  yoyPct: null,
  yoyDir: 'flat',
  monthlyTrend: [],
  yearlyBreakdown: [],
};

const money = (v: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(v || 0);
const compact = (v: number) => v >= 1000000 ? `$${(v / 1000000).toFixed(2)}M` : v >= 1000 ? `$${Math.round(v / 1000)}K` : money(v);
const pct = (v: number) => `${Math.round(v || 0)}%`;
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
  const { profile } = useAuth();
  return <SalesTVForDealer key={profile?.organization_id ?? 'none'} />;
}

function SalesTVForDealer() {
  const { profile } = useAuth();
  const [data, setData] = useState<TvDashboardData>(EMPTY);
  const [reps, setReps] = useState<RepGoalProgress[]>([]);
  const [recentSales, setRecentSales] = useState<RecentSale[]>([]);
  const [orgName, setOrgName] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [officeOptions, setOfficeOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [orgLogo, setOrgLogo] = useState('');
  const [connected, setConnected] = useState(false);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadingRef = useRef(false);
  const pendingRef = useRef(false);
  const activeRef = useRef(false);
  const [lastUpdate, setLastUpdate] = useState(new Date());
  const [now, setNow] = useState(new Date());
  const [leaderboardPage, setLeaderboardPage] = useState(0);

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

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const loadRecentSales = useCallback(async (orgId: string): Promise<RecentSale[]> => {
    const { data, error } = await supabase.from('sales_orders')
      .select('id, sales_rep_id, created_by_name, booked_at')
      .eq('organization_id', orgId)
      .not('status', 'in', '("cancelled","voided")')
      .not('booked_at', 'is', null)
      .order('booked_at', { ascending: false })
      .limit(7);
    if (error) throw error;
    return (data || []).map(row => ({
      id: row.id,
      repId: row.sales_rep_id,
      creator: row.created_by_name,
      bookedAt: row.booked_at,
    }));
  }, []);

  const load = useCallback(async () => {
    if (!profile?.organization_id || !activeRef.current) return;
    if (loadingRef.current) { pendingRef.current = true; return; }
    loadingRef.current = true;
    try {
      const orgId = profile.organization_id;
      const [{ data: org, error: orgError }, tv, repData, recent] = await Promise.all([
        supabase.from('organizations').select('name, logo_url').eq('id', orgId).maybeSingle(),
        fetchTvDashboardData(orgId).catch(error => { throw new Error(`Dashboard KPI query: ${formatSalesTvError(error)}`); }),
        fetchAllRepGoalProgress(orgId).catch(error => { throw new Error(`Leaderboard query: ${formatSalesTvError(error)}`); }),
        loadRecentSales(orgId).catch(error => { throw new Error(`Recent bookings query: ${formatSalesTvError(error)}`); }),
      ]);
      if (!activeRef.current) return;
      if (orgError) throw new Error(`Organization query: ${formatSalesTvError(orgError)}`);
      // Publish one complete refresh only after every source succeeds.
      // A failed query must not mix fresh lists with stale KPI/leaderboard data.
      setRecentSales(recent);
      setOrgName(org?.name || '');
      setOrgLogo(org?.logo_url || '');
      setData(tv);
      setReps(repData);
      setLoadError(null);
      setConnected(true);
      setHasLoaded(true);
      setLastUpdate(new Date());
    } catch (error) {
      console.error('Sales TV refresh failed:', error);
      if (!activeRef.current) return;
      setLoadError(formatSalesTvError(error));
      setConnected(false);
    } finally {
      loadingRef.current = false;
      if (pendingRef.current && activeRef.current) { pendingRef.current = false; void load(); }
    }
  }, [loadRecentSales, profile?.organization_id]);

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

  // Rotate leaderboard pages automatically so every qualifying employee appears
  // on the unattended TV. Keep global ranks across pages.
  const leaderboardPages = Math.max(1, Math.ceil(reps.length / 7));
  const visibleLeaderboardPage = leaderboardPage % leaderboardPages;
  useEffect(() => {
    const interval = window.setInterval(() => setLeaderboardPage(page => page + 1), 15000);
    return () => window.clearInterval(interval);
  }, []);
  useEffect(() => { setLeaderboardPage(0); }, [profile?.organization_id]);

  const totals = useMemo(() => {
    const annualGoal = reps.reduce((s, r) => s + (r.annualQuota || 0), 0);
    const monthlyGoal = reps.reduce((s, r) => s + (r.monthlyQuota || 0), 0);
    const ytd = data.ytdTotal;
    const month = data.monthlyRevenue;
    return {
      annualGoal,
      monthlyGoal,
      ytd,
      month,
      annualProgress: annualGoal > 0 ? (ytd / annualGoal) * 100 : 0,
      monthProgress: monthlyGoal > 0 ? (month / monthlyGoal) * 100 : 0,
    };
  }, [data.monthlyRevenue, data.ytdTotal, reps]);

  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const expectedMonthPace = (now.getDate() / daysInMonth) * 100;
  const daysInYear = (new Date(now.getFullYear() + 1, 0, 1).getTime() - new Date(now.getFullYear(), 0, 1).getTime()) / 86400000;
  const dayOfYear = ((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(now.getFullYear(), 0, 1).getTime()) / 86400000) + 1;
  const expectedAnnualPace = (dayOfYear / daysInYear) * 100;

  return (
    <div data-type-scale="display" className="fixed inset-0 overflow-hidden bg-slate-950 text-white">
      <div className="mx-auto flex h-full w-full max-w-[3840px] flex-col">
        {loadError && <div role="alert" className="absolute left-1/2 top-[9vh] z-50 w-[min(90vw,1500px)] -translate-x-1/2 rounded-xl border border-red-500/60 bg-slate-950/95 px-5 py-4 text-[clamp(14px,.8vw,30px)] shadow-xl">
          <div className="font-bold text-red-300">Sales TV data could not load — figures may be unavailable or outdated</div>
          <div className="mt-2 break-words text-slate-200">{loadError}</div>
          <button type="button" onClick={() => void load()} className="mt-3 rounded-md bg-sky-700 px-4 py-2 font-semibold text-white hover:bg-sky-600">Retry data load</button>
        </div>}

        <TvChannelHeader
          title="Sales Scoreboard"
          dealerName={orgName}
          dealerLogo={orgLogo}
          now={now}
          status={loadError || (hasLoaded && (!connected || now.getTime() - lastUpdate.getTime() > 90000)) ? 'DATA ERROR' : !hasLoaded ? 'LOADING' : realtimeConnected ? 'LIVE' : 'POLLING'}
          refreshAge={hasLoaded ? `${Math.max(0, Math.floor((Date.now() - lastUpdate.getTime()) / 1000))}s` : '—'}
          actions={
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
          }
        />

        <section className="grid h-[13.5vh] min-h-[132px] shrink-0 grid-cols-3 gap-[.65vw] p-[.65vw] pb-0">
          <TopKpi label="Reported Sales · MTD" value={hasLoaded ? compact(totals.month) : '—'} sub={totals.monthlyGoal > 0 ? `${pct(totals.monthProgress)} of ${compact(totals.monthlyGoal)} goal` : `${data.salesOrderCount} sales orders`} tone={totals.monthProgress >= expectedMonthPace ? 'green' : 'amber'} icon={<DollarSign />} />
          <TopKpi label="Reported Sales · YTD" value={hasLoaded ? compact(totals.ytd) : '—'} sub={totals.annualGoal > 0 ? `${pct(totals.annualProgress)} of annual goal` : 'Year to date'} tone="green" icon={<DollarSign />} />
          <TopKpi label="Pipeline" value={hasLoaded ? compact(data.pipelineValue) : '—'} sub={`${data.proposalsOut} proposals out`} tone="blue" icon={<Target />} />
        </section>

        <main className="grid min-h-0 flex-1 grid-cols-[1.25fr_1fr] grid-rows-1 gap-[.65vw] p-[.65vw]">
          <section className={tvPanelClass}>
            <PanelHeader title="Sales Team Leaderboard" icon={<Award />} right={`${reps.length} CONTRIBUTORS${leaderboardPages > 1 ? ` · PAGE ${visibleLeaderboardPage + 1}/${leaderboardPages}` : ""}`} />
            <div className="grid h-[3vh] min-h-[32px] shrink-0 grid-cols-[.4fr_2fr_1fr_1fr] items-center border-b border-slate-800 px-[.75vw] text-[clamp(10px,.68vw,26px)] font-black uppercase tracking-wider text-slate-400">
              <span>#</span><span>Rep</span><span>Monthly Goal</span><span>Annual Goal</span>
            </div>
            <div className="min-h-0 flex-1">
              {reps.length ? reps.slice(visibleLeaderboardPage * 7, (visibleLeaderboardPage + 1) * 7).map((rep, index) => {
                const globalRank = visibleLeaderboardPage * 7 + index;
                const monthPct = rep.monthlyQuota > 0 ? (rep.thisMonthSales / rep.monthlyQuota) * 100 : 0;
                const onMonthPace = monthPct >= expectedMonthPace;
                const onAnnualPace = rep.quotaProgress >= expectedAnnualPace;
                return <div key={rep.repId} className="grid h-[calc(100%/7)] grid-cols-[.4fr_2fr_1fr_1fr] items-center border-b border-slate-800/70 px-[.75vw] text-[clamp(12px,.91vw,35px)]">
                  <span className={`font-black ${globalRank === 0 ? 'text-amber-300' : globalRank === 1 ? 'text-slate-300' : globalRank === 2 ? 'text-orange-300' : 'text-slate-400'}`}>{globalRank + 1}</span>
                  <div className="min-w-0"><div className="truncate font-black">{rep.repName}</div><div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800"><div className={`h-full rounded-full ${onMonthPace ? 'bg-emerald-400' : 'bg-amber-400'}`} style={{ width: `${Math.min(100, monthPct)}%` }} /></div></div>
                  <b className={onMonthPace ? 'text-emerald-400' : 'text-amber-400'}>{rep.monthlyQuota > 0 ? pct(monthPct) : '—'}</b><b className={onAnnualPace ? 'text-emerald-400' : 'text-amber-400'}>{rep.annualQuota > 0 ? pct(rep.quotaProgress) : '—'}</b>
                </div>;
              }) : <Empty text={hasLoaded ? "No sales contributors or goals configured" : "Waiting for sales data"} />}
            </div>
          </section>

          <section className={tvPanelClass}>
            <PanelHeader title="Recent Wins" icon={<FileCheck2 />} />
            <div className="grid h-[3vh] min-h-[32px] shrink-0 grid-cols-[2fr_1fr] items-center border-b border-slate-800 px-[.75vw] text-[clamp(10px,.68vw,26px)] font-black uppercase tracking-wider text-slate-400">
              <span>Sales Rep</span><span>Booked</span>
            </div>
            <div className="min-h-0 flex-1">
              {recentSales.length ? recentSales.map(sale => (
                <div key={sale.id} className="grid h-[calc(100%/7)] grid-cols-[2fr_1fr] items-center border-b border-slate-800/70 px-[.75vw] text-[clamp(12px,.91vw,35px)]">
                  <b className="truncate">{sale.repId ? reps.find(rep => rep.repId === sale.repId)?.repName || 'Sales team' : sale.creator || 'Sales team'}</b>
                  <span className="text-slate-400">{new Date(sale.bookedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                </div>
              )) : <Empty text={hasLoaded ? 'No recent bookings' : 'Waiting for sales data'} />}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

function TopKpi({ label, value, sub, tone, icon }: { label: string; value: string; sub: string; tone: 'green' | 'amber' | 'red' | 'blue'; icon: React.ReactNode }) {
  const map = { green: 'border-emerald-500/30 text-emerald-400', amber: 'border-amber-500/30 text-amber-400', red: 'border-red-500/30 text-red-400', blue: 'border-sky-500/30 text-sky-400' };
  return <div className={`flex items-center gap-[.85vw] rounded-xl border bg-slate-900/60 px-[.9vw] ${map[tone]}`}><div className="[&>svg]:h-[2vw] [&>svg]:w-[2vw]">{icon}</div><div><div className="text-[clamp(11px,.65vw,24px)] font-black uppercase tracking-wide text-slate-400">{label}</div><div className="text-[clamp(28px,1.8vw,68px)] font-black leading-none">{value}</div><div className="mt-1 text-[clamp(10px,.57vw,21px)] font-bold text-slate-400">{sub}</div></div></div>;
}

function PanelHeader({ title, icon, right, warning = false }: { title: string; icon: React.ReactNode; right?: string; warning?: boolean }) {
  return <div className={tvPanelHeaderClass}><span className={`${warning ? 'text-amber-400' : 'text-sky-400'} [&>svg]:h-[1.05vw] [&>svg]:w-[1.05vw]`}>{icon}</span><h2 className={tvPanelTitleClass}>{title}</h2>{right ? <span className={`ml-auto text-[clamp(9px,.5vw,19px)] font-black tracking-wider ${warning ? 'text-amber-400' : 'text-slate-400'}`}>{right}</span> : null}</div>;
}

function Empty({ text }: { text: string }) {
  return <div className="flex h-full items-center justify-center px-6 text-center text-[clamp(11px,.62vw,23px)] font-semibold text-slate-400">{text}</div>;
}
