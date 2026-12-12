import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { knownMonitoringRmr, loadMonitoringApplications, summarizeMonitoringRates, withAppliedMonitoringRates, type AppliedMonitoringRate, type MonitoringContractRate } from '../../lib/monitoringPortfolio';
import { subscriptionEstimate } from '../../lib/recurringDashboardMetrics';
import { formatCurrency } from '../../lib/utils';
import { DollarSign, Users, TrendingUp, Calendar, Shield, Award, Receipt } from 'lucide-react';

interface DashboardStats {
  totalActiveSubscriptions: number;
  monthlyRecurringRevenue: number;
  upcomingBillings: number;
  overdueInvoices: number;
  avgSubscriptionValue: number;
  newThisMonth: number;
  recurringInvoices: number;
  combinedInvoices: number;
}

interface TypeStats {
  activeSubscriptions: number;
  monthlyRecurringRevenue: number;
  avgSubscriptionValue: number;
}

type DashboardTab = 'vip' | 'security' | 'history' | 'cancellations';

export default function RecurringDashboard({ onNavigate }: { onNavigate?: (tab: DashboardTab) => void }) {
  const { profile } = useAuth();
  const organizationId = profile?.organization_id;
  if (!organizationId) return null;
  return <DealerRecurringDashboard key={organizationId} organizationId={organizationId} onNavigate={onNavigate} />;
}

function DealerRecurringDashboard({ organizationId, onNavigate }: { organizationId: string; onNavigate?: (tab: DashboardTab) => void }) {
  const [breakdown, setBreakdown] = useState<{ frequency: string; count: number; amount: number; mrr: number }[]>([]);
  const [unknown, setUnknown] = useState(0);
  const [error, setError] = useState(false);
  const [contracted, setContracted] = useState<ReturnType<typeof summarizeMonitoringRates> | null>(null);
  const [stats, setStats] = useState<DashboardStats>({
    totalActiveSubscriptions: 0,
    monthlyRecurringRevenue: 0,
    upcomingBillings: 0,
    overdueInvoices: 0,
    avgSubscriptionValue: 0,
    newThisMonth: 0,
    recurringInvoices: 0,
    combinedInvoices: 0,
  });
  const [securityStats, setSecurityStats] = useState<TypeStats>({
    activeSubscriptions: 0,
    monthlyRecurringRevenue: 0,
    avgSubscriptionValue: 0,
  });
  const [vipStats, setVipStats] = useState<TypeStats>({
    activeSubscriptions: 0,
    monthlyRecurringRevenue: 0,
    avgSubscriptionValue: 0,
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadDashboardStats();
  }, []);

  async function loadDashboardStats() {
    try {
      setLoading(true);
      setError(false);
      setContracted(null);
      const subscriptions = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await supabase.from('recurring_subscriptions')
          .select('*, recurring_plans(billing_frequency, amount, plan_type)')
          .eq('organization_id', organizationId).eq('status', 'active')
          .order('id').range(offset, offset + 499);
        if (error) throw error;
        subscriptions.push(...(data ?? []));
        if (!data || data.length < 500) break;
      }
      // Monitoring history requires security staff permission. A missing migration,
      // denied access, or failed page must not hide subscription/invoice statistics
      // or present signed prices as verified current prices.
      try {
        const applications = await loadMonitoringApplications<AppliedMonitoringRate>(offset =>
          supabase.rpc('monitoring_rate_application_history', { p_organization_id: organizationId })
            .order('period_start').order('proposal_id').range(offset, offset + 499)
            .returns<AppliedMonitoringRate[]>());
        const contracts: (MonitoringContractRate & { id: string })[] = [];
        for (let offset = 0; ; offset += 500) {
          const { data, error } = await supabase.from('security_contracts')
            .select('id,agreement_type,monthly_price,mail_invoice_fee')
            .eq('organization_id', organizationId).eq('status', 'active')
            .order('id').range(offset, offset + 499)
            .returns<(MonitoringContractRate & { id: string })[]>();
          if (error || data === null) throw error ?? new Error('Monitoring agreements unavailable');
          contracts.push(...data);
          if (data.length < 500) break;
        }
        setContracted(summarizeMonitoringRates(withAppliedMonitoringRates(contracts, applications)));
      } catch {
        setContracted(null);
      }

      const totalActive = subscriptions?.length || 0;

      const buckets = new Map<string, { frequency: string; count: number; amount: number; mrr: number }>();
      let missing = 0;
      let mrr = 0;
      let securityMRR = 0;
      let vipMRR = 0;
      let securityCount = 0;
      let vipCount = 0;
      let knownSecurityCount = 0;
      let knownVipCount = 0;

      subscriptions?.forEach((sub: any) => {
        const planType = sub.recurring_plans?.plan_type;
        if (planType === 'security_contract') securityCount++;
        else if (planType === 'vip_plan') vipCount++;
        const estimate = subscriptionEstimate(sub);
        if (!estimate) { missing++; return; }
        const subMRR = estimate.mrr;
        const bucket = buckets.get(estimate.frequency) ?? { frequency: estimate.frequency, count: 0, amount: 0, mrr: 0 };
        bucket.count++;
        bucket.amount += estimate.amount;
        bucket.mrr += estimate.mrr;
        buckets.set(estimate.frequency, bucket);

        mrr += subMRR;

        if (planType === 'security_contract') {
          securityMRR += subMRR;
          knownSecurityCount++;
        } else if (planType === 'vip_plan') {
          vipMRR += subMRR;
          knownVipCount++;
        }
      });

      setBreakdown([...buckets.values()]);
      setUnknown(missing);
      const avgValue = totalActive > missing ? mrr / (totalActive - missing) : 0;

      setSecurityStats({
        activeSubscriptions: securityCount,
        monthlyRecurringRevenue: securityMRR,
        avgSubscriptionValue: knownSecurityCount > 0 ? securityMRR / knownSecurityCount : 0,
      });

      setVipStats({
        activeSubscriptions: vipCount,
        monthlyRecurringRevenue: vipMRR,
        avgSubscriptionValue: knownVipCount > 0 ? vipMRR / knownVipCount : 0,
      });

      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

      const today = new Date().toISOString().split('T')[0];
      const thirtyDaysFromNow = new Date();
      thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);
      const cutoff = thirtyDaysFromNow.toISOString().split('T')[0];
      const newSubs = subscriptions.filter(sub => sub.created_at && new Date(sub.created_at) >= thirtyDaysAgo);
      const upcoming = subscriptions.filter(sub => sub.next_billing_date >= today && sub.next_billing_date <= cutoff);
      const { count: overdue, error: overdueError } = await supabase.from('invoices')
        .select('id', { count: 'exact', head: true })
        .eq('organization_id', organizationId).eq('invoice_type', 'recurring')
        .lt('due_date', today).gt('amount_due', 0).in('status', ['sent', 'partial', 'overdue']);
      // Count recurring invoices, not individual subscription tracking rows.
      const { count: combinedCount, error: invoiceError } = await supabase
        .from('invoices')
        .select('*', { count: 'exact', head: true })
        .eq('organization_id', organizationId)
        .eq('invoice_type', 'recurring')
        .gte('created_at', thirtyDaysAgo.toISOString());

      const invoiceSubscriptions = new Map<string, Set<string>>();
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await supabase.from('recurring_invoices')
          .select('id,invoice_id,subscription_id,invoices!inner(organization_id,created_at)')
          .eq('invoices.organization_id', organizationId)
          .gte('invoices.created_at', thirtyDaysAgo.toISOString())
          .order('id').range(offset, offset + 499);
        if (error) throw error;
        for (const row of data ?? []) {
          if (!row.invoice_id || !row.subscription_id) continue;
          const ids = invoiceSubscriptions.get(row.invoice_id) ?? new Set<string>();
          ids.add(row.subscription_id);
          invoiceSubscriptions.set(row.invoice_id, ids);
        }
        if (!data || data.length < 500) break;
      }
      const combinedInvoices = [...invoiceSubscriptions.values()].filter(ids => ids.size > 1).length;
      if (overdueError || invoiceError) throw new Error('Unable to load recurring statistics');
      setStats({
        totalActiveSubscriptions: totalActive,
        monthlyRecurringRevenue: mrr,
        upcomingBillings: upcoming?.length || 0,
        overdueInvoices: overdue ?? 0,
        avgSubscriptionValue: avgValue,
        newThisMonth: newSubs?.length || 0,
        recurringInvoices: combinedCount ?? 0,
        combinedInvoices,
      });
    } catch (error) {
      console.error('Error loading dashboard stats:', error);
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-400">Loading dashboard...</div>
      </div>
    );
  }

  if (error) return <div role="alert" className="p-6 text-red-300">Recurring statistics unavailable. <button onClick={loadDashboardStats} className="underline">Retry</button></div>;

  const currentMonitoringCents = knownMonitoringRmr(contracted);
  const statCards = [
    { title: 'Combined Subscription Invoices (30d)', value: String(stats.combinedInvoices), icon: Receipt, color: 'text-emerald-400', bgColor: 'bg-emerald-500/10' },
    { title: 'Overdue Recurring Invoices', value: String(stats.overdueInvoices), icon: Receipt, color: 'text-red-400', bgColor: 'bg-red-500/10' },
    {
      title: 'Estimated Subscription MRR',
      value: formatCurrency(stats.monthlyRecurringRevenue),
      icon: DollarSign,
      color: 'text-green-400',
      bgColor: 'bg-green-500/10',
    },
    {
      title: 'Active Subscriptions',
      value: stats.totalActiveSubscriptions.toString(),
      icon: Users,
      color: 'text-blue-400',
      bgColor: 'bg-blue-500/10',
    },
    {
      title: 'Avg Subscription Value',
      value: formatCurrency(stats.avgSubscriptionValue),
      icon: TrendingUp,
      color: 'text-purple-400',
      bgColor: 'bg-purple-500/10',
    },
    {
      title: 'New Active Subscriptions (30d)',
      value: stats.newThisMonth.toString(),
      icon: Users,
      color: 'text-cyan-400',
      bgColor: 'bg-cyan-500/10',
    },
    {
      title: 'Upcoming Billings (30d)',
      value: stats.upcomingBillings.toString(),
      icon: Calendar,
      color: 'text-yellow-400',
      bgColor: 'bg-yellow-500/10',
    },
    {
      title: 'Recurring Invoices (30d)',
      value: stats.recurringInvoices.toString(),
      icon: Receipt,
      color: 'text-emerald-400',
      bgColor: 'bg-emerald-500/10',
    },
  ];

  return (
    <div className="p-6 space-y-6">
      <div>
        <h2 className="text-xl font-bold text-white mb-4">Combined Overview</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {statCards.map((stat, index) => {
            const Icon = stat.icon;
            return (
              <div
                key={index}
                className="bg-gray-800 rounded-lg p-6 border border-gray-700"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-gray-400 text-sm mb-2">{stat.title}</p>
                    <p className="text-2xl font-bold text-white">{stat.value}</p>
                  </div>
                  <div className={`${stat.bgColor} ${stat.color} p-3 rounded-lg`}>
                    <Icon size={24} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-gradient-to-br from-blue-900/50 to-blue-800/30 rounded-lg p-6 border border-blue-700/50">
          <div className="flex items-center gap-3 mb-4">
            <div className="bg-blue-500/20 p-3 rounded-lg">
              <Shield className="w-6 h-6 text-blue-400" />
            </div>
            <h3 className="text-xl font-bold text-white">Security Monitoring</h3>
          </div>
          {contracted === null && <p role="status" className="text-amber-300 text-sm mb-3">Current monitoring statistics unavailable. Verify Security Contract Management access and rate history, or <button type="button" onClick={loadDashboardStats} className="underline">retry</button>.</p>}
          {contracted !== null && contracted.unknownCount > 0 && <p role="status" className="text-amber-300 text-sm mb-3">{contracted.unknownCount} agreements have unresolved rates; known revenue excludes these agreements.</p>}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-gray-300">Active Monitoring Agreements</span>
              <span className="text-2xl font-bold text-white">{contracted?.count ?? '—'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-gray-300">{contracted?.unknownCount ? 'Known Current Monitoring RMR' : 'Current Monitoring RMR'}</span>
              <span className="text-2xl font-bold text-green-400">{currentMonitoringCents === null ? '—' : formatCurrency(currentMonitoringCents / 100)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-gray-300">Estimated Security Subscription MRR</span>
              <span className="text-xl font-semibold text-blue-300">{formatCurrency(securityStats.monthlyRecurringRevenue)}</span>
            </div>
          </div>
        </div>

        <div className="bg-gradient-to-br from-purple-900/50 to-purple-800/30 rounded-lg p-6 border border-purple-700/50">
          <div className="flex items-center gap-3 mb-4">
            <div className="bg-purple-500/20 p-3 rounded-lg">
              <Award className="w-6 h-6 text-purple-400" />
            </div>
            <h3 className="text-xl font-bold text-white">VIP Plans</h3>
          </div>
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-gray-300">Active Plans</span>
              <span className="text-2xl font-bold text-white">{vipStats.activeSubscriptions}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-gray-300">Monthly Revenue</span>
              <span className="text-2xl font-bold text-green-400">{formatCurrency(vipStats.monthlyRecurringRevenue)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-gray-300">Avg Plan Value</span>
              <span className="text-xl font-semibold text-purple-300">{formatCurrency(vipStats.avgSubscriptionValue)}</span>
            </div>
          </div>
        </div>
      </div>

      <section className="bg-gray-800 rounded-lg p-4 border border-gray-700">
        <h3 className="text-lg font-semibold text-white mb-2">Subscription billing cadence</h3>
        <p className="text-sm text-gray-400 mb-3">Nominal scheduled amounts before discounts, taxes and collection adjustments.</p>
        {unknown > 0 && <p role="status" className="text-amber-300 mb-3">{unknown} subscriptions have unknown rates or cadence. Estimates are partial.</p>}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {breakdown.map(bucket => <div key={bucket.frequency} className="rounded border border-gray-600 p-3">
            <p className="capitalize text-white">{bucket.frequency} · {bucket.count}</p>
            <p className="text-gray-300">{formatCurrency(bucket.amount)} per cycle</p>
            <p className="text-gray-400">{formatCurrency(bucket.mrr)} monthly equivalent</p>
          </div>)}
        </div>
      </section>
      {onNavigate && <section className="bg-gray-800 rounded-lg p-4 border border-gray-700">
        <h3 className="text-lg font-semibold text-white mb-3">Manage recurring billing</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {([['security', 'Security subscriptions'], ['vip', 'VIP plans'], ['history', 'Billing history'], ['cancellations', 'Cancellations']] as const).map(([tab, label]) =>
            <button key={tab} type="button" onClick={() => onNavigate(tab)} className="rounded-lg border border-gray-600 px-4 py-3 text-white hover:bg-gray-700">{label}</button>)}
        </div>
      </section>}
      <p className="text-sm text-gray-400">Current monitoring RMR and estimated subscription MRR overlap and must not be added together. Neither represents collected revenue.</p>
    </div>
  );
}
