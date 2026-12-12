import MonitoringProviderReconciliation from './MonitoringProviderReconciliation';
import { summarizeMonitoringMovement } from '../../lib/monitoringMovement';
import { estimateInitialTermEnd } from '../../lib/monitoringRateAdjustments';
import MonitoringRatePreview from './MonitoringRatePreview';
import React, { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabase';
import { formatCurrency } from '../../lib/utils';
import { useAuth } from '../../contexts/AuthContext';
import { monitoringProfitability } from '../../lib/monitoringProfitability';
import { isMonitoringAgreement, summarizeMonitoringRates, monitoringRmrCents, withAppliedMonitoringRates, loadMonitoringProjection } from '../../lib/monitoringPortfolio';
import MonitoringDocumentationReadiness from './MonitoringDocumentationReadiness';
import { summarizeRevenueMovement, type RevenueApplication, type RevenueProposal } from '../../lib/monitoringRevenueMovement';
import { summarizeCancellationRetention, CANCELLATION_REASON_LABELS, type CancellationDetails, type CancellationForm } from '../../lib/monitoringCancellationRetention';
import { Shield, Home, Building2, DollarSign, Clock, TrendingUp, RefreshCw, XCircle, Calendar } from 'lucide-react';

interface ContractRow {
  id: string;
  contract_number: string | null;
  other_monthly_cost_cents: number | null;
  financing_monthly_cost_cents: number | null;
  account_type: 'residential' | 'commercial' | null;
  account_services: string[] | null;
  monthly_price: number | null;
  mail_invoice_fee: number | null;
  agreement_type: string | null;
  monitoring_start_date: string | null;
  term_months: number | null;
  renewal_term_months: number | null;
  status: string;
  activated_at: string | null;
  cancelled_at: string | null;
}

type MonitoringReportRow = {
  id: string;
  account_number: string;
  contract_id: string;
  monthly_override_cost_cents: number | null;
  services: string[];
  provider: { id: string; name: string; monthly_default_cost_cents: number | null };
  contract: { status: string; agreement_type: string | null; contact: { full_name: string | null } | null };
};

const SERVICE_LABELS: Record<string, string> = {
  dial_up: 'Dial-Up',
  telguard: 'Telguard',
  alarmnet: 'Alarmnet',
  alarm_com: 'Alarm.com',
  video_monitoring: 'Video / CCTV',
  access_control: 'Access Control',
};

const SERVICE_COLORS: Record<string, string> = {
  dial_up: 'bg-blue-500',
  telguard: 'bg-teal-500',
  alarmnet: 'bg-amber-500',
  alarm_com: 'bg-cyan-500',
  video_monitoring: 'bg-rose-500',
  access_control: 'bg-emerald-500',
};

function StatCard({ icon: Icon, label, value, sub, color = 'blue' }: {
  icon: React.ElementType;
  label: string;
  value: string | number;
  sub?: string;
  color?: string;
}) {
  const colorMap: Record<string, string> = {
    blue: 'bg-blue-50 text-blue-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    amber: 'bg-amber-50 text-amber-600',
    rose: 'bg-rose-50 text-rose-600',
  };
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5 flex items-start gap-4">
      <div className={`w-11 h-11 rounded-lg flex items-center justify-center flex-shrink-0 ${colorMap[color] ?? colorMap.blue}`}>
        <Icon className="w-5 h-5" />
      </div>
      <div>
        <div className="text-2xl font-bold text-gray-900 leading-none">{value}</div>
        <div className="text-sm font-medium text-gray-700 mt-1">{label}</div>
        {sub && <div className="text-xs text-gray-500 mt-0.5">{sub}</div>}
      </div>
    </div>
  );
}

function HBar({ leftLabel, leftCount, rightLabel, rightCount, leftColor, rightColor }: {
  leftLabel: string;
  leftCount: number;
  rightLabel: string;
  rightCount: number;
  leftColor: string;
  rightColor: string;
}) {
  const total = leftCount + rightCount;
  const leftPct = total > 0 ? Math.round((leftCount / total) * 100) : 0;
  const rightPct = total > 0 ? 100 - leftPct : 0;
  return (
    <div>
      <div className="flex items-center justify-between mb-2 text-sm">
        <span className="font-medium text-gray-700">{leftLabel} <span className="text-gray-500">({leftCount})</span></span>
        <span className="font-medium text-gray-700">{rightLabel} <span className="text-gray-500">({rightCount})</span></span>
      </div>
      <div className="flex h-4 rounded-full overflow-hidden">
        {leftPct > 0 && (
          <div
            className={`${leftColor} transition-all duration-500 flex items-center justify-center text-white text-xs font-semibold`}
            style={{ width: `${leftPct}%` }}
          >
            {leftPct >= 10 ? `${leftPct}%` : ''}
          </div>
        )}
        {rightPct > 0 && (
          <div
            className={`${rightColor} transition-all duration-500 flex items-center justify-center text-white text-xs font-semibold`}
            style={{ width: `${rightPct}%` }}
          >
            {rightPct >= 10 ? `${rightPct}%` : ''}
          </div>
        )}
        {total === 0 && <div className="bg-gray-200 w-full" />}
      </div>
      <div className="flex justify-between mt-1 text-xs text-gray-500">
        <span>{leftPct}%</span>
        <span>{rightPct}%</span>
      </div>
    </div>
  );
}

export default function SecurityAccountStats({ onReviewCancellations, onOpenAgreement }: { onReviewCancellations?: () => void; onOpenAgreement?: (id:string)=>void } = {}) {
  const { profile } = useAuth();
  const organizationId = profile?.organization_id;
  if (!organizationId) return null;
  return <DealerSecurityAccountStats key={organizationId} organizationId={organizationId} canEditCosts={profile?.role === 'admin'} onReviewCancellations={onReviewCancellations} onOpenAgreement={onOpenAgreement} />;
}

function DealerSecurityAccountStats({ organizationId, canEditCosts, onReviewCancellations, onOpenAgreement }: { organizationId: string; canEditCosts: boolean; onReviewCancellations?: () => void; onOpenAgreement?: (id:string)=>void }) {
  const [contractError, setContractError] = useState(false);
  const [costSchemaAvailable,setCostSchemaAvailable]=useState(false);
  const [rateError, setRateError] = useState(false);
  const [revenueMovement, setRevenueMovement] = useState<ReturnType<typeof summarizeRevenueMovement> | null>(null);
  const [retention, setRetention] = useState<ReturnType<typeof summarizeCancellationRetention> | null>(null);
  const [contracts, setContracts] = useState<ContractRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [monitoringAccounts, setMonitoringAccounts] = useState<MonitoringReportRow[]>([]);
  const [edit, setEdit] = useState<{kind: string; id: string; label: string; cost: string; financing: string} | null>(null);
  const [saving, setSaving] = useState(false);
  const [costError, setCostError] = useState('');
  function openCost(kind: string, id: string, label: string, cost: number | null, financing: number | null = null) {
    setCostError('');
    setEdit({kind,id,label,cost:cost == null ? '' : String(cost/100),financing:financing == null ? '' : String(financing/100)});
  }
  async function saveCost() {
    if (!edit || saving || !canEditCosts || !costSchemaAvailable) return;
    const parse = (v: string) => {
      if (!v.trim()) return null;
      if (!/^\d+(\.\d{1,2})?$/.test(v.trim())) throw new Error('Enter a nonnegative dollar amount.');
      const n = Math.round(Number(v)*100);
      if (!Number.isSafeInteger(n) || n > 2147483647) throw new Error('Amount too large.');
      return n;
    };
    setSaving(true); setCostError('');
    try {
      const {error} = await supabase.rpc('update_monitoring_cost',{p_organization_id:organizationId,p_kind:edit.kind,p_id:edit.id,p_cost:parse(edit.cost),p_financing:edit.kind==='contract'?parse(edit.financing):null});
      if (error) throw new Error(error.message);
      setEdit(null); await load();
    } catch(e) {setCostError(e instanceof Error ? e.message : 'Unable to save costs.');}
    finally {setSaving(false);}
  }
  const [profitFilter, setProfitFilter] = useState('all');
  const [providerDirectory,setProviderDirectory]=useState<{id:string;name:string}[]>([]);
  const [directoryError,setDirectoryError]=useState(false);
  const [accountSearch,setAccountSearch]=useState('');
  const [providerFilter, setProviderFilter] = useState('');
  const [serviceFilter, setServiceFilter] = useState('');
  const [reportError, setReportError] = useState(false);

  useEffect(() => {
    void load();
  }, [organizationId]);

  async function load() {
    setLoading(true);
    setReportError(false);
    setDirectoryError(false); setProviderDirectory([]);
    setContractError(false);
    setRateError(false); setCostSchemaAvailable(false); setEdit(null); setRevenueMovement(null); setRetention(null);
    setContracts([]);
    setMonitoringAccounts([]);
    // Explicit dealer scope, stable ordering and pagination prevent silently
    // dropping contracts when the portfolio exceeds the API row limit.
    async function loadContracts() {
      const base='id,contract_number,account_type,account_services,monthly_price,mail_invoice_fee,agreement_type,term_months,renewal_term_months,status,activated_at,cancelled_at';
      const result=await loadMonitoringProjection<ContractRow>((extended,offset)=>supabase.from('security_contracts')
        .select(extended?base+',other_monthly_cost_cents,financing_monthly_cost_cents,monitoring_start_date':base)
        .eq('organization_id',organizationId)
        .in('status',['active','pending_approval','approved','cancelled','pending_customer','draft'])
        .order('id').range(offset,offset+499).returns<ContractRow[]>(),
        ['other_monthly_cost_cents','financing_monthly_cost_cents','monitoring_start_date'],
        row=>({...row,other_monthly_cost_cents:null,financing_monthly_cost_cents:null,monitoring_start_date:null}));
      return {...result,rows:result.rows.filter(isMonitoringAgreement)};
    }
    async function loadProviderAccounts() {
      const base='id,contract_id,account_number,services,provider:security_monitoring_providers!inner(id,name),contract:security_contracts!inner(status,agreement_type,contact:contacts(full_name))';
      const extended='id,contract_id,monthly_override_cost_cents,account_number,services,provider:security_monitoring_providers!inner(id,name,monthly_default_cost_cents),contract:security_contracts!inner(status,agreement_type,contact:contacts(full_name))';
      const result=await loadMonitoringProjection<MonitoringReportRow>((full,offset)=>supabase.from('security_monitoring_accounts')
        .select(full?extended:base).eq('organization_id',organizationId)
        .order('account_number').order('id').range(offset,offset+499).returns<MonitoringReportRow[]>(),
        ['monthly_override_cost_cents','monthly_default_cost_cents'],
        row=>({...row,monthly_override_cost_cents:null,provider:{...row.provider,monthly_default_cost_cents:null}}));
      return {...result,rows:result.rows.filter(row=>(row.contract.agreement_type??'monitoring')==='monitoring')};
    }
    async function loadApplications() {
      const rows: RevenueApplication[] = [];
      for (let offset=0;;offset+=500) {
        const {data,error}=await supabase.rpc('monitoring_rate_application_history',{p_organization_id:organizationId})
          .order('period_start').order('proposal_id').range(offset,offset+499);
        if(error) throw error;
        const page=(data??[]) as RevenueApplication[];
        rows.push(...page);
        if(page.length<500) return rows;
      }
    }
    async function loadCancellationDetails() {
      const access=await supabase.rpc('security_staff_access',{p_org:organizationId,p_manage:true});
      if(access.error || access.data!==true) throw new Error('Contract Management permission required');
      // Separate optional data reads: schema drift or permissions affecting
      // cancellation reporting must not hide the existing Account Stats.
      async function readDetails() {
        const rows: CancellationDetails[]=[];
        for(let offset=0;;offset+=500) {
          const {data,error}=await supabase.from('security_contracts')
            .select('id,status,final_billing_date,cancellation_reason')
            .eq('organization_id',organizationId).in('status',['active','cancelled'])
            .order('id').range(offset,offset+499).returns<CancellationDetails[]>();
          if(error) throw error;
          rows.push(...(data??[]));
          if((data??[]).length<500) return rows;
        }
      }
      async function readForms() {
        const rows: CancellationForm[]=[];
        for(let offset=0;;offset+=500) {
          const {data,error}=await supabase.from('security_contract_cancellations')
            .select('id,contract_id,status,cancellation_reason,requested_end_date,contract_end_date')
            .eq('organization_id',organizationId).in('status',['pending','approved','completed'])
            .order('id').range(offset,offset+499).returns<CancellationForm[]>();
          if(error) throw error;
          rows.push(...(data??[]));
          if((data??[]).length<500) return rows;
        }
      }
      const [details,forms]=await Promise.all([readDetails(),readForms()]);
      return {details,forms};
    }
    async function loadProviderDirectory() {
      const rows:{id:string;name:string}[]=[];
      for(let offset=0;;offset+=500) {
        const {data,error}=await supabase.from('security_monitoring_providers').select('id,name')
          .eq('organization_id',organizationId).order('name').order('id').range(offset,offset+499);
        if(error) throw error;
        rows.push(...(data??[]));
        if((data??[]).length<500) return rows;
      }
    }
    const [contractsResult, providersResult, applicationsResult, cancellationResult, directoryResult] = await Promise.allSettled([loadContracts(), loadProviderAccounts(), loadApplications(), loadCancellationDetails(), loadProviderDirectory()]);
    if(directoryResult.status==='fulfilled') setProviderDirectory(directoryResult.value);
    else setDirectoryError(true);
    if (applicationsResult.status === 'rejected') setRateError(true);
    if (contractsResult.status === 'fulfilled') {
      const current=withAppliedMonitoringRates(contractsResult.value.rows, applicationsResult.status==='fulfilled'?applicationsResult.value:null);
      setContracts(current);
      if(cancellationResult.status==='fulfilled') {
        setRetention(summarizeCancellationRetention(current,cancellationResult.value.details,cancellationResult.value.forms));
      }
    } else setContractError(true);
    if (providersResult.status === 'fulfilled') setMonitoringAccounts(providersResult.value.rows);
    else setReportError(true);
    setCostSchemaAvailable(contractsResult.status==='fulfilled' && providersResult.status==='fulfilled' && contractsResult.value.extended && providersResult.value.extended);
    // This optional report uses the already-loaded applied history. Only fetch
    // the immutable monthly amounts for actual applied proposal IDs.
    if (contractsResult.status==='fulfilled' && applicationsResult.status==='fulfilled') {
      try {
        const ids=[...new Set(applicationsResult.value.map(row=>row.proposal_id))];
        const proposals: RevenueProposal[]=[];
        for(let i=0;i<ids.length;i+=100) {
          const {data,error}=await supabase.from('security_monitoring_rate_proposals')
            .select('id,contract_id,original_monthly_cents,proposed_monthly_cents')
            .eq('organization_id',organizationId).in('id',ids.slice(i,i+100)).returns<RevenueProposal[]>();
          if(error) throw error;
          proposals.push(...(data??[]));
        }
        setRevenueMovement(summarizeRevenueMovement(contractsResult.value.rows,applicationsResult.value,proposals));
      } catch { setRevenueMovement(null); }
    }
    setLoading(false);
  }

  const providers = [...new Map(monitoringAccounts.map(account => [account.provider.id, account.provider])).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  const filteredAccounts = monitoringAccounts.filter(account =>
    (!providerFilter || account.provider.id === providerFilter) && (!serviceFilter || (account.services??[]).includes(serviceFilter)) &&
    (!accountSearch.trim() || [account.account_number,account.contract.contact?.full_name??''].some(value=>value.toLowerCase().includes(accountSearch.trim().toLowerCase()))));
  const currentContractStatus=new Map(contracts.map(c=>[c.id,c.status]));
  const reconciliationStale=monitoringAccounts.some(a=>currentContractStatus.has(a.contract_id)
    ? currentContractStatus.get(a.contract_id)!==a.contract.status : a.contract.status==='active');

  const cancelled = contracts.filter(c => c.status === 'cancelled');
  const movement = summarizeMonitoringMovement(contracts);
  const cancelledThisMonth = movement.current.cancelled;
  const durations = cancelled.flatMap(c => c.activated_at && c.cancelled_at
    ? [(new Date(c.cancelled_at).getTime() - new Date(c.activated_at).getTime()) / (1000 * 60 * 60 * 24 * 30)]
    : []);
  const averageDuration = durations.length ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length * 10) / 10 : null;

  const active = contracts.filter(c => c.status === 'active');
  const totalActive = active.length;

  const residentialCount = active.filter(c => c.account_type === 'residential').length;
  const commercialCount = active.filter(c => c.account_type === 'commercial').length;
  const unclassifiedCount = totalActive - residentialCount - commercialCount;

  const portfolio = summarizeMonitoringRates(active);
  const totalMrr = portfolio.cents / 100;
  const accountsByContract = new Map<string, MonitoringReportRow[]>();
  for (const account of monitoringAccounts) {
    const rows = accountsByContract.get(account.contract_id) ?? [];
    rows.push(account);
    accountsByContract.set(account.contract_id, rows);
  }
  const profitRows = active.map(contract => {
    const accounts = accountsByContract.get(contract.id) ?? [];
    const revenue = monitoringRmrCents(contract);
    const profit = monitoringProfitability(revenue, accounts.map(account => ({
      monthlyOverrideCents: account.monthly_override_cost_cents,
      monthlyDefaultCents: account.provider.monthly_default_cost_cents,
    })), contract.other_monthly_cost_cents, contract.financing_monthly_cost_cents);
    return { contract, accounts, revenue, ...profit };
  });
  const completeProfit = profitRows.filter(row => row.grossProfitCents !== null);
  const knownProfit = completeProfit.reduce((sum, row) => sum + (row.grossProfitCents ?? 0), 0);
  const knownRevenue = completeProfit.reduce((sum, row) => sum + (row.revenue ?? 0), 0);
  const filteredProfit = profitRows.filter(row => profitFilter === 'all' ||
    (profitFilter === 'missing' && row.grossProfitCents === null) ||
    (profitFilter === 'loss' && row.grossProfitCents !== null && row.grossProfitCents < 0) ||
    (profitFilter === 'low' && row.grossMarginPercent !== null && row.grossMarginPercent < 30));
  const residential = summarizeMonitoringRates(active.filter(c => c.account_type === 'residential'));
  const commercial = summarizeMonitoringRates(active.filter(c => c.account_type === 'commercial'));

  // Service type counts — an account can have multiple
  const serviceCounts = Object.keys(SERVICE_LABELS).reduce((acc, key) => {
    acc[key] = active.filter(c => (c.account_services ?? []).includes(key)).length;
    return acc;
  }, {} as Record<string, number>);

  // Initial term distribution
  const termBuckets = [12, 24, 36, 48, 60];
  const renewalBuckets = [1, ...termBuckets];
  const initialTermDist = termBuckets.reduce((acc, t) => {
    acc[t] = active.filter(c => c.term_months === t).length;
    return acc;
  }, {} as Record<number, number>);
  const otherInitialTerm = active.filter(c => c.term_months && !termBuckets.includes(c.term_months)).length;

  // Renewal term distribution
  const renewalTermDist = renewalBuckets.reduce((acc, t) => {
    acc[t] = active.filter(c => c.renewal_term_months === t).length;
    return acc;
  }, {} as Record<number, number>);
  const otherRenewalTerm = active.filter(c => c.renewal_term_months && !renewalBuckets.includes(c.renewal_term_months)).length;

  const maxServiceCount = Math.max(...Object.values(serviceCounts), 1);
  const maxTermCount = Math.max(...Object.values(initialTermDist), otherInitialTerm, 1);
  const maxRenewalTermCount = Math.max(...Object.values(renewalTermDist), otherRenewalTerm, 1);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-blue-600 mx-auto mb-3"></div>
          <p className="text-gray-500 text-sm">Loading stats...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-gray-900">Account Statistics</h2>
          <p className="text-sm text-gray-500 mt-0.5">Active monitoring accounts summary</p>
        </div>
        <button
          onClick={load}
          className="flex items-center gap-2 px-3 py-1.5 text-sm text-gray-600 hover:text-gray-900 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {!contractError && !reportError && !directoryError && !reconciliationStale && <MonitoringProviderReconciliation
        providers={providerDirectory}
        links={monitoringAccounts.map(a=>({...a,contract:{...a.contract,id:a.contract_id}}))}
        contracts={contracts.map(c=>({id:c.id,status:c.status,contract_number:c.contract_number,contact:null}))} />}
      {(directoryError || reconciliationStale) && <p role="alert" className="text-sm text-amber-700">Provider reconciliation is unavailable: {directoryError?'the provider directory could not be loaded.':'agreement links changed during loading. Refresh to compare a consistent roster.'}</p>}
      <section className="rounded-lg border border-gray-200 bg-white p-4">
        <h3 className="font-semibold text-gray-900">Monitoring Accounts by Provider and Service</h3>
        <div className="my-3 flex flex-wrap gap-3 text-sm">
          <label>Provider
            <select value={providerFilter} onChange={event => setProviderFilter(event.target.value)} className="ml-2 rounded border p-1.5">
              <option value="">All providers</option>
              {providers.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
            </select>
          </label>
          <label>Service
            <select value={serviceFilter} onChange={event => setServiceFilter(event.target.value)} className="ml-2 rounded border p-1.5">
              <option value="">All services</option>
              {Object.entries(SERVICE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2">Search
            <input type="search" placeholder="Account or customer" value={accountSearch} onChange={e=>setAccountSearch(e.target.value)} className="rounded border p-1.5" />
          </label>
        </div>
        {reportError ? <p role="alert" className="text-sm text-red-700">Could not load the monitoring account report.</p> :
          filteredAccounts.length ? (
            <div className="overflow-auto max-h-96">
              <p className="text-xs text-gray-500 p-2">{filteredAccounts.length} matching provider records</p>
              <table className="w-full text-left text-sm">
                <thead className="bg-gray-50"><tr>
                  {['Customer', 'Provider', 'Account Number', 'Services', 'Agreement Status'].map(label => <th key={label} className="p-2">{label}</th>)}
                </tr></thead>
                <tbody>{filteredAccounts.map(account => (
                  <tr key={account.id} className="border-t">
                    <td className="p-2">{account.contract.contact?.full_name || 'Customer'}</td>
                    <td className="p-2">{account.provider.name}</td>
                    <td className="p-2">{account.account_number}</td>
                    <td className="p-2">{(account.services??[]).map(service => SERVICE_LABELS[service] ?? service).join(', ') || '—'}</td>
                    <td className="p-2 capitalize">{account.contract.status.replace(/_/g, ' ')}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="text-sm text-gray-600">No monitoring accounts match these filters.</p>}
      </section>

      {contractError ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">Could not load agreement statistics. Refresh to retry; revenue totals are unavailable.</p> : <>
      {rateError && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">Current rate history unavailable. Refresh to verify revenue and profitability; signed agreement prices are not substituted.</p>}
      {portfolio.unknownCount > 0 && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{portfolio.unknownCount} active agreements have unresolved or invalid rates. Revenue totals exclude these agreements.</p>}
      {/* Top stat cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon={Shield} label="Active Monitoring Agreements" value={totalActive} color="blue" />
        <StatCard icon={Home} label="Residential" value={residentialCount}
          sub={totalActive > 0 ? `${Math.round((residentialCount / totalActive) * 100)}% of active` : undefined}
          color="emerald" />
        <StatCard icon={Building2} label="Commercial" value={commercialCount}
          sub={totalActive > 0 ? `${Math.round((commercialCount / totalActive) * 100)}% of active` : undefined}
          color="blue" />
        <StatCard icon={DollarSign} label={portfolio.unknownCount ? "Known Monitoring RMR" : "Current Monitoring RMR"} value={rateError || (portfolio.count>0 && portfolio.count===portfolio.unknownCount)?'—':formatCurrency(totalMrr)}
          sub="Current recurring service rates, excluding statement fees"
          color="amber" />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard icon={DollarSign} label="Annualized Monitoring RMR" value={rateError || (portfolio.count>0 && portfolio.count===portfolio.unknownCount)?'—':formatCurrency(totalMrr * 12)} sub={portfolio.unknownCount ? "Partial total; missing rates" : "Not cash collected"} color="emerald" />
        <StatCard icon={DollarSign} label="Average Monthly Rate" value={portfolio.count > portfolio.unknownCount ? formatCurrency(totalMrr / (portfolio.count - portfolio.unknownCount)) : '—'} sub="Known monitoring rates" color="blue" />
        <StatCard icon={Shield} label="Recorded Active Provider Accounts" value={reportError ? '—' : monitoringAccounts.filter(a => a.contract.status === 'active').length} sub="Provider IDs, not unique customers" color="blue" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard icon={XCircle} label="Total Cancelled" value={cancelled.length} color="rose" />
        <StatCard icon={Calendar} label="Recorded Cancellations This Month" value={cancelledThisMonth} color="amber" />
        <StatCard icon={Clock} label="Avg Contract Duration" value={averageDuration === null ? '—' : `${averageDuration} mo`}
          sub="Activated to cancelled" color="blue" />
      </div>

      <section className="rounded-xl border border-gray-200 bg-white p-5 space-y-3">
        <div>
          <h3 className="font-semibold text-gray-900">Monitoring growth and attrition</h3>
          <p className="text-sm text-gray-600">Recorded agreement activations and cancellations over the last 12 complete calendar months (Central time).</p>
        </div>
        {movement.unverified>0 && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{movement.unverified} agreements have missing or inconsistent lifecycle dates. Movement counts are partial; the opening-cohort loss rate is unavailable.</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <StatCard icon={Shield} label="Recorded activations" value={movement.totals.activated} color="emerald" />
          <StatCard icon={XCircle} label="Recorded cancellations" value={movement.totals.cancelled} color="rose" />
          <StatCard icon={TrendingUp} label="Net recorded additions" value={movement.net>0?'+'+movement.net:movement.net} color={movement.net<0?'rose':'blue'} />
          <StatCard icon={TrendingUp} label="Opening-cohort loss" value={movement.openingCohortLossPercent===null?'—':movement.openingCohortLossPercent.toFixed(1)+'%'} sub={movement.unverified?'Incomplete history':movement.opening?movement.openingCohortLost+' of '+movement.opening+' opening agreements':'No recorded opening cohort'} color="amber" />
        </div>
        <p className="text-sm"><strong>This month to date:</strong> {movement.current.activated} activated · {movement.current.cancelled} cancelled · {movement.current.activated-movement.current.cancelled} net</p>
        <details className="text-sm">
          <summary className="cursor-pointer font-medium text-primary">View monthly movement</summary>
          <div className="overflow-x-auto mt-2"><table className="w-full text-left">
            <thead><tr>{['Month','Activated','Cancelled','Net'].map(label=><th key={label} className="p-2">{label}</th>)}</tr></thead>
            <tbody>{movement.months.map(row=><tr key={row.month} className="border-t"><td className="p-2">{row.month}</td><td className="p-2">{row.activated}</td><td className="p-2">{row.cancelled}</td><td className="p-2">{row.activated-row.cancelled}</td></tr>)}</tbody>
          </table></div>
        </details>
        <p className="text-xs text-gray-500">Historical view is reconstructed from retained agreement records, not a complete event ledger. Scheduled requests do not count as completed cancellations. Opening-cohort loss counts only recorded agreements active before the 12-month window. Deleted agreements, reactivation history, and payment-related losses are not inferred.</p>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="font-semibold text-gray-900">Cancellation trends and retention</h3>
            <p className="text-sm text-gray-600">Recorded open cancellation requests, scheduled service ends, and reasons for completed monitoring agreement losses.</p>
          </div>
          {onReviewCancellations && <button type="button" onClick={onReviewCancellations} className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-primary hover:bg-gray-50">Review cancellation requests</button>}
        </div>
        {!retention ? <p role="status" className="text-sm text-amber-700">Cancellation analytics unavailable. Refresh to retry; existing account statistics are unaffected.</p> : retention.unverified>0 && retention.verified===0 ? <p role="status" className="text-sm text-amber-700">No monitoring agreements have reconcilable cancellation information. {retention.unverified} require review; totals are unavailable.</p> : <>
          {retention.unverified>0 && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{retention.unverified} agreements have missing or conflicting cancellation information. Counts and revenue may be incomplete.</p>}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard icon={Shield} label="Active agreements with cancellation activity" value={retention.atRisk} color="amber" />
            <StatCard icon={Clock} label="Open requests" value={retention.stages.pending+retention.stages.approved} sub={retention.stages.pending+' pending · '+retention.stages.approved+' approved'} color="blue" />
            <StatCard icon={Calendar} label="Scheduled service ends" value={retention.stages.scheduled} sub={retention.dueNext30+' due in next 30 days · '+retention.pastDue+' past scheduled date'} color="rose" />
            <StatCard icon={DollarSign} label="Current RMR at risk" value={retention.atRisk>0 && retention.unknownRiskRates===retention.atRisk?'—':formatCurrency(retention.knownRiskRmr/100)} sub={retention.unknownRiskRates?retention.unknownRiskRates+' rates unavailable; known amounts only':'Not yet lost revenue'} color="amber" />
          </div>
          {retention.stages.review>0 && <p className="text-sm text-amber-700">{retention.stages.review} active agreements need cancellation-record reconciliation.</p>}
          <p className="text-sm"><strong>Opening-cohort retention:</strong> {movement.openingCohortLossPercent===null?'Unavailable':(100-movement.openingCohortLossPercent).toFixed(1)+'%'} of agreements recorded at the start of the last 12 complete months.</p>
          <div className="overflow-x-auto"><table className="w-full text-sm text-left">
            <caption className="text-left font-medium py-2">Completed cancellation reasons by recorded cancellation date</caption>
            <thead><tr>{['Reason','Last 12 complete months','Month to date'].map(label=><th key={label} className="p-2 whitespace-nowrap">{label}</th>)}</tr></thead>
            <tbody>{(Object.entries(CANCELLATION_REASON_LABELS) as [keyof typeof CANCELLATION_REASON_LABELS,string][]).map(([key,label])=><tr key={key} className="border-t"><td className="p-2">{label}</td><td className="p-2">{retention.breakdown[key].last12}</td><td className="p-2">{retention.breakdown[key].mtd}</td></tr>)}
            <tr className="border-t font-semibold"><td className="p-2">Total recorded</td><td className="p-2">{retention.completed}</td><td className="p-2">{retention.currentCompleted}</td></tr></tbody>
          </table></div>
          <p className="text-sm"><strong>Initial term at cancellation (last 12 complete months):</strong> {retention.term.early} before term end · {retention.term.atOrAfter} at or after term end · {retention.term.unknown} unverified.</p>
          <p className="text-xs text-gray-500">Free-text cancellation reasons are grouped as other recorded reasons, not guessed. Requests, approvals and scheduled ends are not counted as losses until the agreement is cancelled. Rejected requests are not assumed to represent saved customers. Risk totals use current monthly service rates, exclude statement fees, and count each active agreement once.</p>
        </>}
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <h3 className="font-semibold text-gray-900">Monitoring profitability</h3>
        {edit && <form className="my-3 border rounded p-3 space-y-2" onSubmit={e=>{e.preventDefault();void saveCost();}}>
          <h4 className="font-medium">Monthly costs: {edit.label}</h4>
          <p className="text-sm">Blank means {edit.kind==='account'?'use provider default':'unknown'}. Enter 0 for confirmed zero.</p>
          <label className="block">Monthly cost ($)<input className="block border rounded p-2" inputMode="decimal" value={edit.cost} disabled={saving} onChange={e=>setEdit({...edit,cost:e.target.value})}/></label>
          {edit.kind==='contract' && <label className="block">Equipment financing ($)<input className="block border rounded p-2" inputMode="decimal" value={edit.financing} disabled={saving} onChange={e=>setEdit({...edit,financing:e.target.value})}/></label>}
          {costError && <p role="alert" className="text-red-700">{costError}</p>}
          <button disabled={saving} type="submit" className="bg-blue-600 text-white rounded px-3 py-2">Save costs</button>
          <button disabled={saving} type="button" onClick={()=>setEdit(null)} className="px-3 py-2">Cancel</button>
        </form>}
        {costSchemaAvailable && canEditCosts && <div className="flex flex-wrap gap-2 my-3">{providers.map(p=><button key={p.id} disabled={saving} className="border rounded p-2 text-sm" onClick={()=>openCost('provider',p.id,p.name,p.monthly_default_cost_cents)}>Default: {p.name}</button>)}</div>}
        {!costSchemaAvailable ? <p role="status" className="text-sm text-amber-700">Detailed cost data is unavailable. Core account statistics remain available; profitability and cost editing require the current monitoring database schema.</p> : reportError ? <p role="alert">Provider costs unavailable. Profitability cannot be calculated.</p> : <>
          <p className="text-sm text-gray-600 my-2">{completeProfit.length} of {profitRows.length} active agreements have complete revenue and cost information.</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 my-3">
            <StatCard icon={DollarSign} label="Known monthly gross profit" value={completeProfit.length ? formatCurrency(knownProfit / 100) : '—'} />
            <StatCard icon={DollarSign} label="Known annualized gross profit" value={completeProfit.length ? formatCurrency(knownProfit * 12 / 100) : '—'} />
            <StatCard icon={TrendingUp} label="Margin on complete agreements" value={knownRevenue > 0 ? (knownProfit / knownRevenue * 100).toFixed(1) + '%' : '—'} />
          </div>
          <label className="text-sm">Show <select className="border rounded p-2 ml-2" value={profitFilter} onChange={e => setProfitFilter(e.target.value)}>
            <option value="all">All agreements</option><option value="missing">Incomplete costs or revenue</option><option value="loss">Unprofitable</option><option value="low">Margin below 30%</option>
          </select></label>
          <div className="overflow-x-auto mt-3"><table className="w-full text-sm text-left">
            <thead><tr>{['Customer / agreement','Monthly RMR','Known costs','Monthly profit','Margin'].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead>
            <tbody>{filteredProfit.map(row => <tr key={row.contract.id} className="border-t">
              <td className="p-2">{row.accounts[0]?.contract.contact?.full_name || row.contract.id}
          {canEditCosts && <div className="flex flex-wrap gap-2"><button disabled={saving} className="text-blue-700 underline" onClick={()=>openCost('contract',row.contract.id,'Other direct costs',row.contract.other_monthly_cost_cents,row.contract.financing_monthly_cost_cents)}>Other costs / financing</button>
          {row.accounts.map(a=><button key={a.id} disabled={saving} className="text-blue-700 underline" onClick={()=>openCost('account',a.id,a.provider.name+' '+a.account_number,a.monthly_override_cost_cents)}>Override {a.provider.name}</button>)}</div>}</td>
              <td className="p-2">{row.revenue === null ? '—' : formatCurrency(row.revenue / 100)}</td>
              <td className="p-2">{formatCurrency(row.knownCostCents / 100)}{row.missingCosts ? ' (partial)' : ''}</td>
              <td className="p-2">{row.grossProfitCents === null ? 'Incomplete' : formatCurrency(row.grossProfitCents / 100)}</td>
              <td className="p-2">{row.grossMarginPercent === null ? '—' : row.grossMarginPercent.toFixed(1) + '%'}</td>
            </tr>)}</tbody>
          </table></div>
        </>}
      </section>
      {!reportError && !rateError && <MonitoringRatePreview organizationId={organizationId} canEditCosts={canEditCosts} accounts={profitRows.map(row=>({
        id:row.contract.id, label:row.accounts[0]?.contract.contact?.full_name || row.contract.id,
        monthlyRateCents:row.revenue,status:row.contract.status,initialTermEnd:estimateInitialTermEnd(row.contract.monitoring_start_date,row.contract.term_months),
        eligibility:'unknown',earliestAllowedDate:null,paidThrough:null,excluded:false,
      }))}/>}
      <section className="rounded-xl border border-gray-200 bg-white p-5 space-y-3">
        <div>
          <h3 className="font-semibold text-gray-900">Recurring revenue movement</h3>
          <p className="text-sm text-gray-600">Recorded monitoring RMR movement over the last 12 complete Central-time calendar months, excluding statement fees. Monthly service revenue, not invoices or cash collected.</p>
        </div>
        {!revenueMovement ? <p role="status" className="text-sm text-amber-700">Revenue movement unavailable. Refresh to verify applied rate history; current account statistics are unaffected.</p> : revenueMovement.unverified>0 && revenueMovement.verified===0 ? <p role="status" className="text-sm text-amber-700">No agreements have reconcilable revenue history. {revenueMovement.unverified} require date or rate verification; no revenue totals are shown.</p> : <>
          {revenueMovement.unverified>0 && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{revenueMovement.unverified} agreements have incomplete or inconsistent dates or rates. The amounts below cover verified retained records only; they are not complete portfolio totals.</p>}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard icon={TrendingUp} label="New agreement RMR" value={formatCurrency(revenueMovement.totals.newRmr/100)} color="emerald" />
            <StatCard icon={TrendingUp} label="Applied rate increases" value={formatCurrency(revenueMovement.totals.rateIncrease/100)} color="emerald" />
            <StatCard icon={XCircle} label="Cancelled agreement RMR" value={formatCurrency(revenueMovement.totals.lostRmr/100)} color="rose" />
            <StatCard icon={DollarSign} label="Net recorded RMR change" value={formatCurrency(revenueMovement.net/100)} color={revenueMovement.net<0?'rose':'blue'} />
          </div>
          <p className="text-sm"><strong>Opening RMR:</strong> {formatCurrency(revenueMovement.opening/100)} · <strong>Closing RMR:</strong> {formatCurrency(revenueMovement.closing/100)}</p>
          <p className="text-sm"><strong>This month to date:</strong> {formatCurrency((revenueMovement.current.newRmr+revenueMovement.current.rateIncrease-revenueMovement.current.lostRmr)/100)} net recorded change</p>
          <details className="text-sm">
            <summary className="cursor-pointer font-medium text-primary">View monthly RMR movement</summary>
            <div className="overflow-x-auto mt-2"><table className="w-full text-left">
              <thead><tr>{['Month','Opening','New','Applied increases','Lost','Closing'].map(label=><th key={label} className="p-2 whitespace-nowrap">{label}</th>)}</tr></thead>
              <tbody>{[...revenueMovement.months,revenueMovement.current].map((row,index)=><tr key={row.month} className="border-t"><td className="p-2 whitespace-nowrap">{row.month}{index===12?' (MTD)':''}</td>{[row.opening,row.newRmr,row.rateIncrease,row.lostRmr,row.closing].map((cents,i)=><td key={i} className="p-2 whitespace-nowrap">{formatCurrency(cents/100)}</td>)}</tr>)}</tbody>
            </table></div>
          </details>
          <p className="text-xs text-gray-500">Based on {revenueMovement.verified} reconciled retained agreements. Only recorded applications count as rate increases, at their effective billing period. Unapplied proposals, unrecorded rate changes, deleted agreements, reactivations and collections are not inferred.</p>
        </>}
      </section>
      <MonitoringDocumentationReadiness key={active.map(c=>c.id).sort().join(',')} organizationId={organizationId} activeIds={active.map(c=>c.id).sort().join(',')}
        agreements={profitRows.map(row=>({id:row.contract.id,accountType:row.contract.account_type,
          revenueCents:rateError?null:row.revenue,grossProfitCents:costSchemaAvailable&&!reportError&&!rateError&&!reconciliationStale?row.grossProfitCents:null}))}
        history={{movement,revenue:revenueMovement,retention}} canExport={canEditCosts} onOpenAgreement={onOpenAgreement} />
      {/* Residential vs Commercial breakdown */}
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <h3 className="text-base font-semibold text-gray-900 mb-4">Residential vs. Commercial</h3>
        <HBar
          leftLabel="Residential"
          leftCount={residentialCount}
          rightLabel="Commercial"
          rightCount={commercialCount}
          leftColor="bg-emerald-500"
          rightColor="bg-blue-500"
        />
        {unclassifiedCount > 0 && (
          <p className="text-xs text-gray-400 mt-3">{unclassifiedCount} account{unclassifiedCount !== 1 ? 's' : ''} not yet classified</p>
        )}
        <div className="grid grid-cols-2 gap-4 mt-5 pt-4 border-t border-gray-100">
          <div>
            <div className="text-xs text-gray-500 uppercase tracking-wide mb-1">Residential MRR</div>
            <div className="text-lg font-bold text-emerald-700">{rateError || (residential.count>0 && residential.count===residential.unknownCount)?'—':formatCurrency(residential.cents / 100)}{residential.unknownCount>0 && residential.unknownCount<residential.count && <span className="text-xs font-normal"> (partial)</span>}</div>
          </div>
          <div>
            <div className="text-xs text-gray-500 uppercase tracking-wide mb-1">Commercial MRR</div>
            <div className="text-lg font-bold text-blue-700">{rateError || (commercial.count>0 && commercial.count===commercial.unknownCount)?'—':formatCurrency(commercial.cents / 100)}{commercial.unknownCount>0 && commercial.unknownCount<commercial.count && <span className="text-xs font-normal"> (partial)</span>}</div>
          </div>
        </div>
      </div>

      {/* Service type breakdown */}
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <h3 className="text-base font-semibold text-gray-900 mb-1">Accounts by Service Type</h3>
        <p className="text-xs text-gray-500 mb-4">One account may have multiple services</p>
        <div className="space-y-3">
          {Object.entries(SERVICE_LABELS).map(([key, label]) => {
            const count = serviceCounts[key] ?? 0;
            const pct = totalActive > 0 ? (count / totalActive) * 100 : 0;
            return (
              <div key={key}>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-sm text-gray-700">{label}</span>
                  <span className="text-sm font-semibold text-gray-900">{count} <span className="text-gray-400 font-normal text-xs">({pct.toFixed(0)}%)</span></span>
                </div>
                <div className="h-2.5 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${SERVICE_COLORS[key] ?? 'bg-gray-400'}`}
                    style={{ width: `${maxServiceCount > 0 ? (count / maxServiceCount) * 100 : 0}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Term distribution */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Initial term */}
        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <div className="flex items-center gap-2 mb-4">
            <Clock className="w-4 h-4 text-gray-500" />
            <h3 className="text-base font-semibold text-gray-900">Initial Contract Term</h3>
          </div>
          <div className="space-y-2">
            {termBuckets.map(months => {
              const count = initialTermDist[months] ?? 0;
              return (
                <div key={months} className="flex items-center gap-3">
                  <div className="w-14 text-xs text-gray-500 text-right flex-shrink-0">{months} mo</div>
                  <div className="flex-1 h-6 bg-gray-100 rounded overflow-hidden">
                    <div
                      className="h-full bg-blue-500 rounded transition-all duration-500 flex items-center pl-2"
                      style={{ width: `${maxTermCount > 0 ? (count / maxTermCount) * 100 : 0}%`, minWidth: count > 0 ? '1.5rem' : '0' }}
                    >
                      {count > 0 && <span className="text-white text-xs font-semibold">{count}</span>}
                    </div>
                  </div>
                  {count === 0 && <span className="text-xs text-gray-400">0</span>}
                </div>
              );
            })}
            {otherInitialTerm > 0 && (
              <div className="flex items-center gap-3">
                <div className="w-14 text-xs text-gray-500 text-right flex-shrink-0">Other</div>
                <div className="flex-1 h-6 bg-gray-100 rounded overflow-hidden">
                  <div
                    className="h-full bg-gray-400 rounded transition-all duration-500 flex items-center pl-2"
                    style={{ width: `${(otherInitialTerm / maxTermCount) * 100}%`, minWidth: '1.5rem' }}
                  >
                    <span className="text-white text-xs font-semibold">{otherInitialTerm}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Renewal term */}
        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <div className="flex items-center gap-2 mb-4">
            <TrendingUp className="w-4 h-4 text-gray-500" />
            <h3 className="text-base font-semibold text-gray-900">Renewal Term</h3>
          </div>
          <div className="space-y-2">
            {renewalBuckets.map(months => {
              const count = renewalTermDist[months] ?? 0;
              return (
                <div key={months} className="flex items-center gap-3">
                  <div className="w-14 text-xs text-gray-500 text-right flex-shrink-0">{months} mo</div>
                  <div className="flex-1 h-6 bg-gray-100 rounded overflow-hidden">
                    <div
                      className="h-full bg-teal-500 rounded transition-all duration-500 flex items-center pl-2"
                      style={{ width: `${maxRenewalTermCount > 0 ? (count / maxRenewalTermCount) * 100 : 0}%`, minWidth: count > 0 ? '1.5rem' : '0' }}
                    >
                      {count > 0 && <span className="text-white text-xs font-semibold">{count}</span>}
                    </div>
                  </div>
                  {count === 0 && <span className="text-xs text-gray-400">0</span>}
                </div>
              );
            })}
            {otherRenewalTerm > 0 && (
              <div className="flex items-center gap-3">
                <div className="w-14 text-xs text-gray-500 text-right flex-shrink-0">Other</div>
                <div className="flex-1 h-6 bg-gray-100 rounded overflow-hidden">
                  <div
                    className="h-full bg-gray-400 rounded transition-all duration-500 flex items-center pl-2"
                    style={{ width: `${(otherRenewalTerm / maxRenewalTermCount) * 100}%`, minWidth: '1.5rem' }}
                  >
                    <span className="text-white text-xs font-semibold">{otherRenewalTerm}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {totalActive === 0 && (
        <div className="text-center py-12 text-gray-400">
          <Shield className="w-12 h-12 mx-auto mb-3 opacity-30" />
          <p className="text-sm">No active accounts yet. Stats will appear as contracts are activated.</p>
        </div>
      )}
      </>}
    </div>
  );
}
