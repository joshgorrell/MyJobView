import { useTvBuildRefresh } from '../TV/useTvBuildRefresh';
import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import {
  ProductionTvView, SERVICE_STAGES, isBlocked, isDone,
  type QueueItem, type ServiceRequest, type Tech, type WorkOrder,
} from './ProductionTvView';

type TestTuneProject = {
  number: string | null;
  tasks: Array<QueueItem & { source?: string; status: string; request_id: string | null }>;
};

const CLOSED_WO = '("cancelled","archived")';
const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

async function readProductionRows<T>(query: { order(column: string): { range(from: number, to: number): PromiseLike<{ data: T[] | null; error: { message: string } | null; count: number | null }> } }) {
  const rows: T[] = [];
  for (let offset = 0; ; offset += 500) {
    const result = await query.order('id').range(offset, offset + 499);
    if (result.error) return { data: null, error: result.error, count: null };
    rows.push(...(result.data ?? []));
    if (!result.data || result.data.length < 500) return { data: rows, error: null, count: rows.length };
  }
}

async function loadProductionSnapshot(orgId: string) {
  const today = new Date();

  const workOrders = (date: Date) => {
    const day = dateKey(date);
    return readProductionRows(supabase.from('work_orders')
      .select('id, work_order_number, status, assigned_to_name, assigned_to, needs_info, contact:contacts(company_name,full_name)', { count: 'exact' })
      .eq('organization_id', orgId)
      .or(`scheduled_date.eq.${day},and(scheduled_date.is.null,start_date.eq.${day})`)
      .not('status', 'in', CLOSED_WO)
      .order('work_order_number'));
  };

  const [org, clocks, active, current, jobs, service, drafts, wait] = await Promise.all([
    supabase.from('organizations').select('name, logo_url').eq('id', orgId).maybeSingle(),
    readProductionRows(supabase.from('daily_clock_entries')
      .select('technician_id, clock_in, profiles:technician_id!inner(first_name, last_name)')
      .eq('organization_id', orgId).eq('profiles.organization_id', orgId).is('clock_out', null).order('clock_in')),
    readProductionRows(supabase.from('work_orders').select('work_order_number, assigned_to, status')
      .eq('organization_id', orgId).in('status', ['in_progress', 'traveling', 'on_site'])
      .order('updated_at', { ascending: false })),
    workOrders(today),
    readProductionRows(supabase.from('time_entries').select('id, work_order_id, technician_id, clock_in').eq('organization_id', orgId).is('clock_out', null).neq('status', 'rejected')),
    supabase.from('service_requests').select('id, created_at, status, work_order_id, customer_name, job_description', { count: 'exact' })
      .eq('organization_id', orgId).in('status', Object.keys(SERVICE_STAGES))
      .order('updated_at', { ascending: false }).order('id').limit(7),
    supabase.rpc('get_test_tune_workspace'),
    supabase.rpc('production_tv_service_schedule_average').single(),
  ]);

  const sources = { org, clocks, active, current, jobs, service };
  for (const [source, result] of Object.entries(sources)) {
    if (result.error) throw new Error(`Production TV ${source}: ${result.error.message}`);
  }
  if (wait.error) console.warn('Production TV scheduling average unavailable:', wait.error.message);

  const techs = new Map<string, Tech>();
  for (const entry of clocks.data || []) {
    const profile = Array.isArray(entry.profiles) ? entry.profiles[0] : entry.profiles;
    if (!profile || techs.has(entry.technician_id)) continue;
    const job = active.data?.find(order => order.assigned_to === entry.technician_id);
    techs.set(entry.technician_id, {
      id: entry.technician_id,
      name: [profile.first_name, profile.last_name].filter(Boolean).join(' '),
      clockInTime: entry.clock_in,
      status: !job ? 'available' : job.status === 'traveling' ? 'traveling' : 'on_job',
      currentJob: job?.work_order_number ?? null,
    });
  }

  const orderedToday: WorkOrder[] = (current.data || []).map(order => ({ ...order, customer_name: (Array.isArray(order.contact) ? order.contact[0] : order.contact)?.company_name || (Array.isArray(order.contact) ? order.contact[0] : order.contact)?.full_name || null, job_clock_in: (jobs.data || []).filter(j => j.work_order_id === order.id && j.technician_id === order.assigned_to).sort((a,b) => b.clock_in.localeCompare(a.clock_in))[0]?.clock_in ?? null }));
  orderedToday.sort((a, b) => Number(isBlocked(b)) - Number(isBlocked(a)) || Number(isDone(a)) - Number(isDone(b)));

  if (drafts.error) console.warn('Production TV Test & Tune drafts unavailable:', drafts.error.message);
  const customerDrafts = drafts.error ? null : ((drafts.data ?? []) as TestTuneProject[])
    .flatMap(project => project.tasks
      .filter(task => task.source === 'customer' && task.status === 'open' && !task.request_id)
      .map(task => ({ id: task.id, created_at: task.created_at, projectNumber: project.number })))
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id));

  return {
    orgId,
    dealerName: org.data?.name || '',
    dealerLogo: org.data?.logo_url || '',
    techs: [...techs.values()],
    today: orderedToday,
    yesterday: [],
    service: (service.data || []).map(({ work_order_id, ...item }): ServiceRequest => ({
      ...item, has_work_order: !!work_order_id,
    })),
    punch: [],
    customerDrafts,
    currentCount: current.count ?? orderedToday.length,
    previousCount: 0,
    incompleteYesterday: 0,
    draftCount: customerDrafts?.length ?? null,
    serviceCount: service.count ?? 0,
    punchCount: 0,
    averageWait: (wait.data as { average_minutes: number | null } | null)?.average_minutes ?? null,
    partialFailure: Boolean(wait.error || drafts.error),
    refreshedAt: new Date(),
  };
}

export default function TVDashboard() {
  useTvBuildRefresh();
  const { profile } = useAuth();
  const orgId = profile?.organization_id;
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof loadProductionSnapshot>> | null>(null);
  const [failedOrg, setFailedOrg] = useState<string | null>(null);
  const [realtime, setRealtime] = useState(false);
  useEffect(() => {
    if (!orgId) return;
    const snapshotOrg = orgId;
    let stopped = false;
    let loading = false;
    let pending = false;

    async function refresh() {
      if (loading) {
        pending = true;
        return;
      }
      loading = true;
      try {
        const next = await loadProductionSnapshot(snapshotOrg);
        if (!stopped) {
          setSnapshot(next);
          setFailedOrg(null);
        }
      } catch (error) {
        if (!stopped) setFailedOrg(snapshotOrg);
        console.error('Production TV refresh failed', error);
      } finally {
        loading = false;
        if (pending && !stopped) {
          pending = false;
          void refresh();
        }
      }
    }

    void refresh();
    const timer = window.setInterval(refresh, 30000);
    setRealtime(false);
    const channel = supabase.channel(`production-tv-${orgId}`);
    for (const table of ['work_orders', 'daily_clock_entries', 'time_entries', 'service_requests', 'project_tasks', 'project_punchlist_requests']) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `organization_id=eq.${orgId}` }, refresh);
    }
    channel.subscribe(status => {
      if (!stopped) setRealtime(status === 'SUBSCRIBED');
    });
    const onVisibility = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
      void supabase.removeChannel(channel);
    };
  }, [orgId]);

  const data = snapshot?.orgId === orgId ? snapshot : null;
  const failed = !!orgId && failedOrg === orgId;
  return <ProductionTvView data={data} refreshedAt={data?.refreshedAt ?? null} failed={failed} realtime={realtime} />;
}
