import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Award, DollarSign, FileCheck2, Target } from 'lucide-react';
import { TvChannelHeader, tvPanelClass, tvPanelHeaderClass, tvPanelTitleClass } from '../Shared/TvChannelHeader';
import type { SalesTvSnapshot } from '../../../supabase/functions/_shared/tv-sales-snapshot';

const emptyData: SalesTvSnapshot['data'] = {
  monthlyRevenue: 0, ytdTotal: 0, pipelineValue: 0, proposalsOut: 0, salesOrderCount: 0,
};

const money = (v: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(v || 0);
const compact = (v: number) => v >= 1000000 ? `$${(v / 1000000).toFixed(2)}M` : v >= 1000 ? `$${Math.round(v / 1000)}K` : money(v);
const pct = (v: number) => `${Math.round(v || 0)}%`;
export function SalesTvView({ snapshot, lastUpdate, loadError, realtimeConnected = false, dedicated = false, actions, retry }: {
  snapshot: SalesTvSnapshot | null;
  lastUpdate: Date | null;
  loadError: string | null;
  realtimeConnected?: boolean;
  dedicated?: boolean;
  actions?: ReactNode;
  retry?: () => void;
}) {
  const [now, setNow] = useState(new Date());
  const [leaderboardPage, setLeaderboardPage] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const hasLoaded = !!snapshot;
  const officeName = snapshot?.officeName;
  const { data = emptyData, reps = [], recentSales = [], dealerName: orgName = '', dealerLogo: orgLogo = '' } = snapshot ?? {};

  // Rotate leaderboard pages automatically so every qualifying employee appears
  // on the unattended TV. Keep global ranks across pages.
  const rankedReps = reps.filter(rep => rep.thisMonthSales !== 0 || rep.ytdSales !== 0);
  const leaderboardPages = Math.max(1, Math.ceil(rankedReps.length / 7));
  const visibleLeaderboardPage = leaderboardPage % leaderboardPages;
  useEffect(() => {
    const interval = window.setInterval(() => setLeaderboardPage(page => page + 1), 15000);
    return () => window.clearInterval(interval);
  }, []);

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
          {retry && <button type="button" onClick={retry} className="mt-3 rounded-md bg-sky-700 px-4 py-2 font-semibold text-white hover:bg-sky-600">Retry data load</button>}
        </div>}

        <TvChannelHeader
          title={officeName ? `Sales TV · ${officeName}` : 'Sales TV'}
          dealerName={orgName}
          dealerLogo={orgLogo}
          now={now}
          status={loadError || (lastUpdate && now.getTime() - lastUpdate.getTime() > 90000) ? 'DATA ERROR' : !hasLoaded ? 'LOADING' : (realtimeConnected || dedicated) ? 'LIVE' : 'POLLING'}
          refreshAge={lastUpdate ? `${Math.max(0, Math.floor((Date.now() - lastUpdate.getTime()) / 1000))}s` : '—'}
          actions={actions}
        />

        <section className="grid h-[13.5vh] min-h-[132px] shrink-0 grid-cols-3 gap-[.65vw] p-[.65vw] pb-0">
          <TopKpi label={officeName ? 'Office Bookings · MTD' : 'Reported Sales · MTD'} value={hasLoaded ? compact(totals.month) : '—'} sub={!hasLoaded ? '' : totals.monthlyGoal > 0 ? `${pct(totals.monthProgress)} of ${compact(totals.monthlyGoal)} goal` : `${data.salesOrderCount} sales orders`} tone={totals.monthProgress >= expectedMonthPace ? 'green' : 'amber'} icon={<DollarSign />} />
          <TopKpi label={officeName ? 'Office Bookings · YTD' : 'Reported Sales · YTD'} value={hasLoaded ? compact(totals.ytd) : '—'} sub={!hasLoaded ? '' : totals.annualGoal > 0 ? `${pct(totals.annualProgress)} of annual goal` : 'Year to date'} tone="green" icon={<DollarSign />} />
          <TopKpi label="Awaiting Approval" value={hasLoaded ? compact(data.pipelineValue) : '—'} sub={hasLoaded ? `${data.proposalsOut} active proposals` : ''} tone="blue" icon={<Target />} />
        </section>

        {snapshot?.aging && (
          <section aria-label="Proposal aging" className="grid shrink-0 grid-cols-3 gap-[.65vw] px-[.65vw] pt-[.65vw]">
            <AgingStat label="Created to submitted · 90d" days={snapshot.aging.toSubmissionDays} />
            <AgingStat label="Active since first submission" days={snapshot.aging.activeDays} />
            <AgingStat label="Created to approved · 90d" days={snapshot.aging.toApprovalDays} />
          </section>
        )}

        <main className="grid min-h-0 flex-1 grid-cols-[1.25fr_1fr] grid-rows-1 gap-[.65vw] p-[.65vw]">
          <section className={tvPanelClass}>
            <PanelHeader title="Sales Leaderboard" icon={<Award />} right={`${rankedReps.length} CONTRIBUTORS${leaderboardPages > 1 ? ` · PAGE ${visibleLeaderboardPage + 1}/${leaderboardPages}` : ""}`} />
            <div className="grid h-[3vh] min-h-[32px] shrink-0 grid-cols-[.4fr_2fr_1fr_1fr] items-center border-b border-slate-800 px-[.75vw] text-[clamp(10px,.68vw,26px)] font-black uppercase tracking-wider text-slate-400">
              <span>#</span><span>Rep</span><span>MTD Sales</span><span>YTD Sales</span>
            </div>
            <div className="min-h-0 flex-1">
              {rankedReps.length ? rankedReps.slice(visibleLeaderboardPage * 7, (visibleLeaderboardPage + 1) * 7).map((rep, index) => {
                const globalRank = visibleLeaderboardPage * 7 + index;
                const monthPct = rep.monthlyQuota > 0 ? (rep.thisMonthSales / rep.monthlyQuota) * 100 : 0;
                const onMonthPace = monthPct >= expectedMonthPace;
                const onAnnualPace = rep.quotaProgress >= expectedAnnualPace;
                return <div key={rep.repId} className="grid h-[calc(100%/7)] grid-cols-[.4fr_2fr_1fr_1fr] items-center border-b border-slate-800/70 px-[.75vw] text-[clamp(12px,.91vw,35px)]">
                  <span className={`font-black ${globalRank === 0 ? 'text-amber-300' : globalRank === 1 ? 'text-slate-300' : globalRank === 2 ? 'text-orange-300' : 'text-slate-400'}`}>{globalRank + 1}</span>
                  <div className="min-w-0"><div className="truncate font-black">{rep.repName}</div><div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800"><div className={`h-full rounded-full ${onMonthPace ? 'bg-emerald-400' : 'bg-amber-400'}`} style={{ width: `${Math.min(100, monthPct)}%` }} /></div></div>
                  <b className={onMonthPace ? 'text-emerald-400' : 'text-amber-400'}>{money(rep.thisMonthSales)}{!officeName && rep.monthlyQuota > 0 && <span className="block text-[.75em] text-slate-400">{pct(monthPct)} of goal</span>}</b><b className={onAnnualPace ? 'text-emerald-400' : 'text-amber-400'}>{money(rep.ytdSales)}{!officeName && rep.annualQuota > 0 && <span className="block text-[.75em] text-slate-400">{pct(rep.quotaProgress)} of goal</span>}</b>
                </div>;
              }) : <Empty text={hasLoaded ? "No sales recorded this year" : "Waiting for sales data"} />}
            </div>
          </section>

          <section className={tvPanelClass}>
            <PanelHeader title="Recent Wins" icon={<FileCheck2 />} />
            <div className="grid h-[3vh] min-h-[32px] shrink-0 grid-cols-[minmax(0,2fr)_minmax(0,1fr)] items-center border-b border-slate-800 px-[.75vw] text-[clamp(10px,.68vw,26px)] font-black uppercase tracking-wider text-slate-400">
              <span>Customer / Sales Order</span><span className="text-right">Amount</span>
            </div>
            <div className="min-h-0 flex-1">
              {recentSales.length ? recentSales.map(sale => (
                <div key={sale.id} className="grid h-[calc(100%/7)] grid-cols-[minmax(0,2fr)_minmax(0,1fr)] items-center border-b border-slate-800/70 px-[.75vw] text-[clamp(12px,.91vw,35px)]">
                  <div className="min-w-0 pr-2"><b className="block truncate">{sale.customerName || 'Customer unavailable'}</b><span className="block truncate text-slate-300">{sale.orderName || 'Order name unavailable'}</span><span className="block truncate text-[.75em] text-slate-400">{sale.repId ? reps.find(rep => rep.repId === sale.repId)?.repName || 'Sales team' : sale.creator || 'Sales team'} · {new Date(sale.bookedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span></div>
                  <b className="text-right tabular-nums text-emerald-400">{sale.amount == null ? '—' : money(sale.amount)}</b>
                </div>
              )) : <Empty text={hasLoaded ? 'No recent bookings' : 'Waiting for sales data'} />}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

function AgingStat({ label, days }: { label: string; days: number | null }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 px-[.85vw] py-2">
      <span className="text-[clamp(12px,.75vw,26px)] text-slate-300">Avg. {label.toLowerCase()}</span>
      <strong className="whitespace-nowrap text-[clamp(14px,.95vw,34px)]">{days === null ? '—' : `${days.toFixed(1)} d`}</strong>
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
