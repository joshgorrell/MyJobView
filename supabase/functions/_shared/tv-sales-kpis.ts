import type { SupabaseClient } from '@supabase/supabase-js';
import { fromZonedTime, toZonedTime } from 'date-fns-tz';

function salesCalendar(timeZone?: string) {
  return {
    local: (date: Date) => timeZone ? toZonedTime(date, timeZone) : date,
    instant: (date: Date) => timeZone ? fromZonedTime(date, timeZone) : date,
  };
}

// Stable ID ordering prevents skipped or duplicated rows across PostgREST pages.
async function readAllRows<T>(query: { order(column: string): { range(from: number, to: number): PromiseLike<{ data: T[] | null; error: unknown }> } }): Promise<T[]> {
  const rows: T[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await query.order('id').range(offset, offset + pageSize - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) return rows;
  }
}

export type KpiScope =
  | { type: 'company'; orgId?: string }
  | { type: 'office'; officeId: string }
  | { type: 'rep'; repId: string };

export type DateRangeKey = 'this_month' | 'last_month' | 'this_quarter' | 'this_year' | 'all_time';

export interface SalesKpis {
  averageSale: number;
  averageMarginPct: number;
  salesOrderCount: number;
}

function getDateRange(key: DateRangeKey, now: Date): { start: Date; end: Date } {
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);

  switch (key) {
    case 'this_month': {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      return { start, end };
    }
    case 'last_month': {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const lastDay = new Date(now.getFullYear(), now.getMonth(), 0);
      lastDay.setHours(23, 59, 59, 999);
      return { start, end: lastDay };
    }
    case 'this_quarter': {
      const q = Math.floor(now.getMonth() / 3);
      const start = new Date(now.getFullYear(), q * 3, 1);
      return { start, end };
    }
    case 'this_year': {
      const start = new Date(now.getFullYear(), 0, 1);
      return { start, end };
    }
    case 'all_time':
    default: {
      const start = new Date(2000, 0, 1);
      return { start, end };
    }
  }
}

export async function fetchSalesKpis(
  supabase: SupabaseClient,
  scope: KpiScope,
  dateRange: DateRangeKey = 'this_month',
  timeZone?: string,
): Promise<SalesKpis> {
  const { local, instant } = salesCalendar(timeZone);
  const { start, end } = getDateRange(dateRange, local(new Date()));
  const startIso = instant(start).toISOString();
  const endIso = instant(end).toISOString();

  // Build sales_orders query with scope filtering
  let ordersQuery = supabase
    .from('sales_orders')
    .select('id, contract_total, proposal_id, sales_rep_id, created_by, contact_id')
    .not('status', 'in', '("cancelled","voided")')
    .gte('created_at', startIso)
    .lte('created_at', endIso);

  if (scope.type === 'company' && scope.orgId) {
    ordersQuery = ordersQuery.eq('organization_id', scope.orgId);
  }

  if (scope.type === 'rep') {
    // Centralized sales-credit rule: sales_rep_id is primary; created_by is legacy fallback only when sales_rep_id IS NULL.
    // This avoids double-counting rows where both sales_rep_id and created_by point to the same rep.
    ordersQuery = ordersQuery.or(`sales_rep_id.eq.${scope.repId},and(sales_rep_id.is.null,created_by.eq.${scope.repId})`);
  } else if (scope.type === 'office') {
    // Offices are assigned to projects, not customer contacts. Never compare
    // an office UUID with contact_id: it silently returns incorrect totals.
    // Validate the office against the tenant's canonical office record, then
    // explicitly tenant-scope both the project lookup and the sales orders.
    // RLS remains mandatory; these filters are additional defense in depth.
    const { data: office, error: officeLookupError } = await supabase
      .from('company_offices')
      .select('id, organization_id')
      .eq('id', scope.officeId)
      .maybeSingle();
    if (officeLookupError) throw officeLookupError;
    if (!office?.organization_id) {
      throw new Error('Selected sales office was not found or is not accessible');
    }
    ordersQuery = ordersQuery.eq('organization_id', office.organization_id);
    const { data: officeProjects, error: officeError } = await supabase
      .from('projects')
      .select('sales_order_id')
      .eq('organization_id', office.organization_id)
      .eq('office_id', scope.officeId);
    if (officeError) throw officeError;
    const orderIds = [...new Set((officeProjects || [])
      .map(project => project.sales_order_id)
      .filter((id): id is string => Boolean(id)))];
    // A scoped office with no matching projects must not fall back to all offices.
    if (orderIds.length === 0) {
      return { averageSale: 0, averageMarginPct: 0, salesOrderCount: 0 };
    }
    ordersQuery = ordersQuery.in('id', orderIds);
  }

  const orders = await readAllRows(ordersQuery);
  if (orders.length === 0) {
    return { averageSale: 0, averageMarginPct: 0, salesOrderCount: 0 };
  }


  const totals = orders.reduce(
    (acc, o) => {
      const ct = parseFloat(String(o.contract_total || 0));
      acc.totalRevenue += ct;
      return acc;
    },
    { totalRevenue: 0 }
  );

  const averageSale = totals.totalRevenue / orders.length;

  // Fetch line items for margin calculation via proposal_ids
  const proposalIds = [...new Set(orders.map(order => order.proposal_id).filter((id): id is string => !!id))];
  let averageMarginPct = 0;

  if (proposalIds.length > 0) {
    const queryLines = (ids: string[]) => {
      const query = supabase.from('proposal_line_items')
        .select('proposal_id, line_total, labor_total, cost, quantity')
        .in('proposal_id', ids);
      return scope.type === 'company' && scope.orgId ? query.eq('organization_id', scope.orgId) : query;
    };
    type LineItem = NonNullable<Awaited<ReturnType<typeof queryLines>>['data']>[number];
    const lineItems: LineItem[] = [];
    for (let offset = 0; offset < proposalIds.length; offset += 100) {
      const batch = await readAllRows(queryLines(proposalIds.slice(offset, offset + 100))).catch(() => null);
      if (batch === null) {
        lineItems.length = 0;
        break;
      }
      lineItems.push(...batch);
    }

    if (lineItems.length > 0) {
      // Group line items by proposal_id
      const byProposal = new Map<string, { revenue: number; cost: number }>();
      for (const li of lineItems) {
        const pid = li.proposal_id;
        if (!pid) continue;
        const revenue = parseFloat(String(li.line_total || 0)) + parseFloat(String(li.labor_total || 0));
        const cost = parseFloat(String(li.cost || 0)) * parseFloat(String(li.quantity || 1));
        const existing = byProposal.get(pid) || { revenue: 0, cost: 0 };
        existing.revenue += revenue;
        existing.cost += cost;
        byProposal.set(pid, existing);
      }

      // Calculate margin per sales order (via its proposal_id)
      const margins: number[] = [];
      for (const order of orders) {
        const pid = order.proposal_id;
        if (!pid) continue;
        const pl = byProposal.get(pid);
        if (!pl || pl.revenue <= 0) continue;
        const margin = ((pl.revenue - pl.cost) / pl.revenue) * 100;
        margins.push(margin);
      }

      if (margins.length > 0) {
        averageMarginPct = margins.reduce((a, b) => a + b, 0) / margins.length;
      }
    }
  }

  return {
    averageSale,
    averageMarginPct,
    salesOrderCount: orders.length,
  };
}

export interface RepGoalProgress {
  repId: string;
  repName: string;
  annualQuota: number;
  ytdSales: number;
  quotaProgress: number;
  monthlyQuota: number;
  thisMonthSales: number;
}

export async function fetchAllRepGoalProgress(supabase: SupabaseClient, orgId: string, timeZone?: string): Promise<RepGoalProgress[]> {
  // Resolve contributors from attributed records, not proposal-creation permissions.
  const reps = await readAllRows(supabase
    .from('profiles')
    .select('id, full_name, first_name, last_name, current_annual_quota, monthly_sales_target')
    .eq('organization_id', orgId)
    .order('first_name', { ascending: true }));
  if (!reps || reps.length === 0) return [];

  const { local, instant } = salesCalendar(timeZone);
  const actualNow = new Date();
  const now = local(actualNow);
  const yearStart = instant(new Date(now.getFullYear(), 0, 1));
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthStartIso = instant(monthStart).toISOString();
  const nowIso = actualNow.toISOString();

  const results: RepGoalProgress[] = [];

  const [allMonthlyStats, creditedOrders, creditedProposals, approvedProposals] = await Promise.all([
    readAllRows(supabase.from('sales_monthly_stats').select('user_id, year, month, total_sales').eq('organization_id', orgId)),
    readAllRows(supabase.from('sales_orders').select('sales_rep_id, created_by, contract_total, booked_at, created_at').eq('organization_id', orgId).not('status', 'in', '("cancelled","voided")')),
    readAllRows(supabase.from('proposals').select('created_by').eq('organization_id', orgId)),
    readAllRows(supabase.from('proposals').select('created_by, total').eq('organization_id', orgId).in('status', ['approved', 'approved_pending_action']).gte('created_at', monthStartIso).lte('created_at', nowIso)),
  ]);

  const contributorIds = new Set<string>();
  for (const stat of allMonthlyStats || []) {
    if (stat.user_id) contributorIds.add(stat.user_id);
  }
  for (const order of creditedOrders || []) {
    const id = order.sales_rep_id || order.created_by;
    if (id) contributorIds.add(id);
  }
  for (const proposal of creditedProposals || []) {
    if (proposal.created_by) contributorIds.add(proposal.created_by);
  }

  for (const rep of reps.filter(rep => contributorIds.has(rep.id) || Number(rep.current_annual_quota || 0) > 0 || Number(rep.monthly_sales_target || 0) > 0)) {
    const annualQuota = parseFloat(String(rep.current_annual_quota || 0));
    const legacyMonthly = parseFloat(String(rep.monthly_sales_target || 0)) * 12;
    const effectiveQuota = annualQuota > 0 ? annualQuota : legacyMonthly;

    // YTD sales from sales_monthly_stats (includes manual uploads)
    const repYtdStats = (allMonthlyStats || []).filter(
      (r: any) => r.user_id === rep.id && r.year === now.getFullYear() && r.month <= (now.getMonth() + 1)
    );
    const ytdStatsTotal = repYtdStats.reduce(
      (sum: number, r: any) => sum + parseFloat(String(r.total_sales || 0)), 0
    );
    // Track which months already have stats coverage to avoid double-counting sales orders
    const statsMonthsCovered = new Set<number>();
    repYtdStats.forEach((r: any) => statsMonthsCovered.add(r.month));

    const monthStats = repYtdStats.filter(row => row.month === now.getMonth() + 1);
    const salesOrdersByMonth = new Map<number, number>();
    for (const order of creditedOrders) {
      if ((order.sales_rep_id || order.created_by) !== rep.id) continue;
      const date = new Date(order.booked_at || order.created_at);
      if (date.getTime() < yearStart.getTime() || date.getTime() > actualNow.getTime()) continue;
      const month = local(date).getMonth() + 1;
      salesOrdersByMonth.set(month, (salesOrdersByMonth.get(month) || 0) + Number(order.contract_total || 0));
    }
    let ytdSupplement = 0;
    salesOrdersByMonth.forEach((total, month) => {
      if (!statsMonthsCovered.has(month)) ytdSupplement += total;
    });
    const ytdSales = ytdStatsTotal + ytdSupplement;
    const monthOrderTotal = salesOrdersByMonth.get(now.getMonth() + 1) || 0;
    const thisMonthSales = monthStats.length
      ? monthStats.reduce((sum, row) => sum + Number(row.total_sales || 0), 0)
      : salesOrdersByMonth.has(now.getMonth() + 1) ? monthOrderTotal
      : approvedProposals.filter(row => row.created_by === rep.id).reduce((sum, row) => sum + Number(row.total || 0), 0);

    const quotaProgress = effectiveQuota > 0 ? Math.round((ytdSales / effectiveQuota) * 100) : 0;
    const monthlyQuota = effectiveQuota > 0 ? effectiveQuota / 12 : 0;

    const repName = rep.first_name && rep.last_name
      ? `${rep.first_name} ${rep.last_name}`
      : rep.full_name || 'Unknown';

    results.push({
      repId: rep.id,
      repName,
      annualQuota: effectiveQuota,
      ytdSales,
      quotaProgress,
      monthlyQuota,
      thisMonthSales,
    });
  }

  // Sort by YTD sales descending
  results.sort((a, b) => b.ytdSales - a.ytdSales);
  return results;
}

// ── TV Dashboard aggregated data ─────────────────────────────────────────────

export interface TvDashboardData {
  averageSale: number;
  averageMarginPct: number;
  salesOrderCount: number;
  monthlyRevenue: number;
  pipelineValue: number;
  proposalsOut: number;
  proposalsCreated: number;
  winRate: number;
  conversionRate: number;
  averageDealSize: number;
  ytdTotal: number;
  prevYearSamePeriod: number;
  prevYearFull: number;
  yoyPct: number | null;
  yoyDir: 'up' | 'down' | 'flat';
  monthlyTrend: Array<{ label: string; total: number; isCurrentMonth: boolean }>;
  yearlyBreakdown: Array<{ year: number; total: number; yoy: number | null; dir: 'up' | 'down' | 'neutral' }>;
}

function monthLabel(month: number): string {
  const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return names[month - 1] || '';
}

export async function fetchTvDashboardData(supabase: SupabaseClient, orgId: string, timeZone?: string): Promise<TvDashboardData> {
  const { local, instant } = salesCalendar(timeZone);
  const actualNow = new Date();
  const now = local(actualNow);
  const curYear = now.getFullYear();
  const curMonth = now.getMonth() + 1;
  const prevYear = curYear - 1;

  const monthStart = instant(new Date(curYear, now.getMonth(), 1)).toISOString();
  const monthEnd = instant(new Date(curYear, now.getMonth() + 1, 0, 23, 59, 59, 999)).toISOString();
  const yearStartIso = instant(new Date(curYear, 0, 1)).toISOString();
  const nowIso = actualNow.toISOString();

  // A failed source must not silently become zero revenue on the TV.
  // Propagate both PostgREST errors and rejected requests to the dashboard's
  // existing DATA ERROR state; its last successful snapshot stays visible.
  const safe = async <T>(q: Parameters<typeof readAllRows<T>>[0]) => ({ data: await readAllRows<T>(q), error: null });

  const companyKpisPromise = fetchSalesKpis(supabase, { type: 'company', orgId }, 'this_month', timeZone)
    .then((data): { data: SalesKpis | null; error: null } => ({ data, error: null }));

  const [
    companyKpisResult,
    ytdStatsResult,
    prevYearSamePeriodStatsResult,
    prevYearFullStatsResult,
    allStatsResult,
    activePipelineResult,
    proposalsThisMonthResult,
    allTimeProposalsResult,
    approvedProposalsThisMonthResult,
    ytdSalesOrdersResult,
    importedHistResult,
  ] = await Promise.all([
    companyKpisPromise,
    safe(supabase
      .from('sales_monthly_stats')
      .select('user_id, month, total_sales')
      .eq('organization_id', orgId)
      .eq('year', curYear)
      .lte('month', curMonth)),
    safe(supabase
      .from('sales_monthly_stats')
      .select('total_sales')
      .eq('organization_id', orgId)
      .eq('year', prevYear)
      .lte('month', curMonth)),
    safe(supabase
      .from('sales_monthly_stats')
      .select('total_sales')
      .eq('organization_id', orgId)
      .eq('year', prevYear)),
    safe(supabase
      .from('sales_monthly_stats')
      .select('year, month, total_sales')
      .eq('organization_id', orgId)
      .order('year', { ascending: true })
      .order('month', { ascending: true })),
    safe(supabase
      .from('proposals')
      .select('id, status, total')
      .eq('organization_id', orgId)
      .in('status', ['designing', 'ready_to_submit', 'sent', 'portal'])),
    safe(supabase
      .from('proposals')
      .select('id, status, total')
      .eq('organization_id', orgId)
      .gte('created_at', monthStart)
      .lte('created_at', monthEnd)),
    safe(supabase
      .from('proposals')
      .select('id, status')
      .eq('organization_id', orgId)
      .in('status', ['approved', 'approved_pending_action', 'declined', 'cancelled', 'expired'])),
    safe(supabase
      .from('proposals')
      .select('id, total')
      .eq('organization_id', orgId)
      .in('status', ['approved', 'approved_pending_action'])
      .gte('created_at', monthStart)
      .lte('created_at', monthEnd)),
    safe(supabase
      .from('sales_orders')
      .select('contract_total, created_at, booked_at, sales_rep_id, created_by')
      .eq('organization_id', orgId)
      .not('status', 'in', '("cancelled","voided")')
      .or(`and(booked_at.gte.${yearStartIso},booked_at.lte.${nowIso}),and(booked_at.is.null,created_at.gte.${yearStartIso},created_at.lte.${nowIso})`)),
    safe(supabase
      .from('sales_history_monthly')
      .select('stat_year, invoice_total')
      .eq('organization_id', orgId)
      .eq('source_type', 'historical_import')
      .order('stat_year', { ascending: true })),
  ]);

  const companyKpis: SalesKpis = companyKpisResult.data || { averageSale: 0, averageMarginPct: 0, salesOrderCount: 0 };

  // Imported totals are authoritative per employee/month, not for the entire dealer.
  const ytdStatsRows = ytdStatsResult.data || [];
  const covered = new Set(ytdStatsRows.map(row => `${row.user_id ?? ''}:${row.month}`));
  const ytdFromStats = ytdStatsRows.reduce((sum, row) => sum + Number(row.total_sales || 0), 0);
  const monthlyStatsTotal = ytdStatsRows.filter(row => row.month === curMonth)
    .reduce((sum, row) => sum + Number(row.total_sales || 0), 0);
  let ytdSupplement = 0;
  let monthSupplement = 0;
  for (const order of ytdSalesOrdersResult.data || []) {
    const month = local(new Date(order.booked_at || order.created_at)).getMonth() + 1;
    const rep = order.sales_rep_id || order.created_by || '';
    if (covered.has(`${rep}:${month}`)) continue;
    const amount = Number(order.contract_total || 0);
    ytdSupplement += amount;
    if (month === curMonth) monthSupplement += amount;
  }
  const monthlyRevenue = monthlyStatsTotal + monthSupplement;
  const ytdTotal = ytdFromStats + ytdSupplement;
  const approvedProposalsThisMonth = approvedProposalsThisMonthResult.data || [];

  // Previous year same period
  const prevYearSamePeriodRows = prevYearSamePeriodStatsResult.data || [];
  const prevYearSamePeriod = prevYearSamePeriodRows.reduce(
    (sum: number, r: any) => sum + parseFloat(String(r.total_sales || 0)), 0
  );

  // Previous year full
  const prevYearFullRows = prevYearFullStatsResult.data || [];
  const prevYearFull = prevYearFullRows.reduce(
    (sum: number, r: any) => sum + parseFloat(String(r.total_sales || 0)), 0
  );

  // YoY
  const yoyPct = prevYearSamePeriod > 0
    ? Math.round(((ytdTotal - prevYearSamePeriod) / prevYearSamePeriod) * 100)
    : null;
  const yoyDir: 'up' | 'down' | 'flat' =
    yoyPct === null ? 'flat' : yoyPct > 0 ? 'up' : yoyPct < 0 ? 'down' : 'flat';

  // Pipeline
  const activePipeline = activePipelineResult.data || [];
  const pipelineValue = activePipeline.reduce(
    (sum: number, p: any) => sum + parseFloat(String(p.total || 0)), 0
  );
  const proposalsOut = activePipeline.filter((p: any) =>
    ['sent', 'portal'].includes(p.status)
  ).length;

  // Proposals this month
  const proposalsThisMonth = proposalsThisMonthResult.data || [];
  const proposalsCreated = proposalsThisMonth.length;

  // Win rate from all-time proposals
  const allTimeProposals = allTimeProposalsResult.data || [];
  const approvedCount = allTimeProposals.filter((p: any) =>
    ['approved', 'approved_pending_action'].includes(p.status)
  ).length;
  const declinedCount = allTimeProposals.filter((p: any) => p.status === 'declined').length;
  const cancelledCount = allTimeProposals.filter((p: any) => p.status === 'cancelled').length;
  const expiredCount = allTimeProposals.filter((p: any) => p.status === 'expired').length;
  const closedUniverse = approvedCount + declinedCount + cancelledCount + expiredCount;
  const winRate = closedUniverse > 0 ? Math.round((approvedCount / closedUniverse) * 100) : 0;

  // Conversion rate: approved proposals created this month / total proposals created this month
  const approvedThisMonth = proposalsThisMonth.filter((p: any) =>
    ['approved', 'approved_pending_action'].includes(p.status)
  ).length;
  const conversionRate = proposalsCreated > 0
    ? Math.round((approvedThisMonth / proposalsCreated) * 100)
    : 0;

  // Average deal size: fall back to approved proposals count when no sales orders
  const dealCount = companyKpis.salesOrderCount > 0
    ? companyKpis.salesOrderCount
    : approvedProposalsThisMonth.length;
  const averageDealSize = dealCount > 0 ? monthlyRevenue / dealCount : 0;

  // 24-month trend from all sales_monthly_stats
  const allStats = allStatsResult.data || [];
  const monthlyTrend: Array<{ label: string; total: number; isCurrentMonth: boolean }> = [];
  for (let i = 23; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const yr = d.getFullYear();
    const mo = d.getMonth() + 1;
    const total = allStats.filter(r => r.year === yr && r.month === mo).reduce((sum, r) => sum + Number(r.total_sales || 0), 0);
    monthlyTrend.push({
      label: `${monthLabel(mo)} ${yr}`,
      total,
      isCurrentMonth: i === 0,
    });
  }

  // Yearly breakdown: derive from sales_monthly_stats (authoritative, includes manual uploads),
  // then supplement with imported historical for years not covered
  const byYear = new Map<number, number>();
  allStats.forEach((r: any) => {
    const prev = byYear.get(r.year) || 0;
    byYear.set(r.year, prev + parseFloat(String(r.total_sales || 0)));
  });
  // Merge imported historical for years not in live data
  const importedHist = importedHistResult.data || [];
  const importedByYear = new Map<number, number>();
  importedHist.forEach((r: any) => {
    const yr = r.stat_year;
    const prev = importedByYear.get(yr) || 0;
    importedByYear.set(yr, prev + parseFloat(String(r.invoice_total || 0)));
  });
  importedByYear.forEach((total, year) => {
    if (!byYear.has(year)) byYear.set(year, total);
  });

  const sortedYears = Array.from(byYear.entries()).sort((a, b) => a[0] - b[0]);
  const yearlyBreakdown = sortedYears.map(([year, total], idx) => {
    if (idx === 0) return { year, total, yoy: null as number | null, dir: 'neutral' as const };
    const prev = sortedYears[idx - 1][1];
    const pct = prev > 0 ? Math.round(((total - prev) / prev) * 100 * 10) / 10 : null;
    return {
      year,
      total,
      yoy: pct,
      dir: pct === null ? 'neutral' as const : pct > 0 ? 'up' as const : 'down' as const,
    };
  });

  return {
    averageSale: companyKpis.averageSale,
    averageMarginPct: companyKpis.averageMarginPct,
    salesOrderCount: companyKpis.salesOrderCount,
    monthlyRevenue,
    pipelineValue,
    proposalsOut,
    proposalsCreated,
    winRate,
    conversionRate,
    averageDealSize,
    ytdTotal,
    prevYearSamePeriod,
    prevYearFull,
    yoyPct,
    yoyDir,
    monthlyTrend,
    yearlyBreakdown,
  };
}
