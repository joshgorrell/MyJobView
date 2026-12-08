import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, ListTodo, Users, Wrench } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { TvChannelHeader, tvPanelClass, tvPanelHeaderClass, tvPanelTitleClass } from '../Shared/TvChannelHeader';

interface WorkOrder {
  id: string;
  work_order_number: string;
  status: string;
  assigned_to_name: string | null;
  needs_info: boolean;
}

interface Tech {
  id: string;
  name: string;
  clockInTime: string;
  status: 'available' | 'on_job' | 'traveling';
  currentJob: string | null;
}

interface QueueItem {
  id: string;
  created_at: string;
}

interface ServiceRequest extends QueueItem {
  customer_name: string | null;
  job_description: string | null;
  status: string;
  work_order_id: string | null;
}

type TestTuneProject = {
  number: string | null;
  tasks: Array<QueueItem & { source?: string; status: string; request_id: string | null }>;
};

const SERVICE_STAGES: Record<string, string> = {
  open: 'Ready to schedule',
  pending: 'Pending',
  pending_customer: 'Waiting on customer',
  needs_more_info: 'Needs info',
  scheduled: 'Scheduled',
  dispatched: 'Dispatched',
  in_progress: 'In progress',
};

const CLOSED_WO = '("cancelled","archived")';
const norm = (status: string) => (status || '').toLowerCase().replace(/\s+/g, '_');
const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const age = (value: string) => {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  return minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
};
const clock = (value: string) => new Date(value).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const isDone = (order: WorkOrder) => ['completed', 'complete', 'closed'].includes(norm(order.status));
const isBlocked = (order: WorkOrder) => order.needs_info || norm(order.status) === 'blocked';

function formatScheduleWait(minutes: number | null) {
  if (minutes === null) return '—';
  const rounded = Math.round(minutes);
  if (rounded === 0) return '<1m';
  if (rounded < 60) return `${rounded}m`;
  if (rounded < 1440) return `${Math.floor(rounded / 60)}h ${rounded % 60}m`;
  return `${Math.floor(rounded / 1440)}d ${Math.floor((rounded % 1440) / 60)}h`;
}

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
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  const workOrders = (date: Date) => readProductionRows(supabase.from('work_orders')
    .select('id, work_order_number, status, assigned_to_name, needs_info', { count: 'exact' })
    .eq('organization_id', orgId).eq('start_date', dateKey(date)).not('status', 'in', CLOSED_WO)
    .order('work_order_number'));

  const [org, clocks, active, current, previous, service, punch, drafts, wait] = await Promise.all([
    supabase.from('organizations').select('name, logo_url').eq('id', orgId).maybeSingle(),
    readProductionRows(supabase.from('daily_clock_entries')
      .select('technician_id, clock_in, profiles:technician_id!inner(first_name, last_name)')
      .eq('organization_id', orgId).eq('profiles.organization_id', orgId).is('clock_out', null).order('clock_in')),
    readProductionRows(supabase.from('work_orders').select('work_order_number, assigned_to, status')
      .eq('organization_id', orgId).in('status', ['in_progress', 'traveling', 'on_site'])
      .order('updated_at', { ascending: false })),
    workOrders(today),
    workOrders(yesterday),
    supabase.from('service_requests').select('id, created_at, status, work_order_id, customer_name, job_description', { count: 'exact' })
      .eq('organization_id', orgId).in('status', Object.keys(SERVICE_STAGES))
      .order('updated_at', { ascending: false }).order('id').limit(7),
    supabase.from('punchlist_tasks').select('id, created_at', { count: 'exact' })
      .eq('organization_id', orgId).in('status', ['pending', 'submitted', 'in_progress'])
      .order('created_at').limit(7),
    supabase.rpc('get_test_tune_workspace'),
    supabase.rpc('production_tv_service_schedule_average').single(),
  ]);

  const sources = { org, clocks, active, current, previous, service, punch };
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

  const orderedToday = [...(current.data || [])] as WorkOrder[];
  orderedToday.sort((a, b) => Number(isBlocked(b)) - Number(isBlocked(a)) || Number(isDone(a)) - Number(isDone(b)));
  const orderedYesterday = [...(previous.data || [])] as WorkOrder[];
  orderedYesterday.sort((a, b) => Number(isDone(a)) - Number(isDone(b)) || Number(isBlocked(b)) - Number(isBlocked(a)));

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
    yesterday: orderedYesterday,
    service: (service.data || []) as ServiceRequest[],
    punch: (punch.data || []) as QueueItem[],
    customerDrafts,
    currentCount: current.count ?? orderedToday.length,
    previousCount: previous.count ?? orderedYesterday.length,
    serviceCount: service.count ?? 0,
    punchCount: punch.count ?? 0,
    averageWait: (wait.data as { average_minutes: number | null } | null)?.average_minutes ?? null,
    partialFailure: Boolean(wait.error || drafts.error),
    refreshedAt: new Date(),
  };
}

export default function TVDashboard() {
  const { profile } = useAuth();
  const orgId = profile?.organization_id;
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof loadProductionSnapshot>> | null>(null);
  const [failedOrg, setFailedOrg] = useState<string | null>(null);
  const [realtime, setRealtime] = useState(false);
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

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
    for (const table of ['work_orders', 'daily_clock_entries', 'service_requests', 'punchlist_tasks', 'project_tasks', 'project_punchlist_requests']) {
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
  const incompleteYesterday = data?.yesterday.filter(order => !isDone(order)).length ?? 0;

  return (
    <div data-type-scale="display" className="fixed inset-0 overflow-hidden bg-slate-950 text-white">
      <div className="mx-auto flex h-full w-full max-w-[3840px] flex-col">
        <TvChannelHeader
          title="Production"
          dealerName={data?.dealerName || ''}
          dealerLogo={data?.dealerLogo || ''}
          now={now}
          status={failed || data?.partialFailure || (data && now.getTime() - data.refreshedAt.getTime() > 90000) ? 'DATA ERROR' : !data ? 'LOADING' : realtime ? 'LIVE' : 'POLLING'}
          refreshAge={data ? age(data.refreshedAt.toISOString()) : '—'}
        />
        {data && (failed || data.partialFailure || now.getTime() - data.refreshedAt.getTime() > 90000) && <div role="alert" className="shrink-0 bg-amber-950 px-4 py-2 text-center text-amber-200">Some production data is unavailable or outdated. Retrying automatically.</div>}
        {data ? (
          <>
            <div className="flex h-[4.8vh] min-h-[48px] shrink-0 items-center gap-[2vw] border-b border-slate-800 bg-slate-900/70 px-[1.4vw] text-[clamp(13px,.78vw,30px)] font-bold">
              <Stat n={data.techs.length} label="TECHS CLOCKED IN" />
              <Stat n={data.currentCount} label="TODAY" />
              <Stat n={data.serviceCount} label="ACTIVE SERVICE REQUESTS" warn={data.service.some(item => Date.now() - new Date(item.created_at).getTime() > 86400000)} />
              <Stat n={data.punchCount} label="OPEN PUNCH LIST" />
              <div className="ml-auto flex items-baseline gap-2 whitespace-nowrap">
                <b className="text-sky-400">{formatScheduleWait(data.averageWait)}</b>
                <span className="text-slate-300">AVG TO SCHEDULE · 30D</span>
              </div>
            </div>
            <main className="grid min-h-0 flex-1 grid-cols-2 grid-rows-3 gap-[.7vw] p-[.7vw]">
              <Panel title="Today's Work Orders" count={data.currentCount} icon={<ListTodo />}><WOList items={data.today} total={data.currentCount} /></Panel>
              <Panel title="Service Requests" count={data.serviceCount} icon={<Clock3 />}><ServiceList items={data.service} total={data.serviceCount} /></Panel>
              <Panel title="Techs Clocked In" count={data.techs.length} icon={<Users />}><TechList items={data.techs} /></Panel>
              <Panel title="Open Punch List" count={data.punchCount} icon={<Wrench />}><QueueList label="Punch item" items={data.punch} total={data.punchCount} warnAfterDays={7} /></Panel>
              <Panel title="Yesterday's Work Orders" count={data.previousCount} badge={incompleteYesterday ? `${incompleteYesterday} UNFINISHED` : undefined} icon={<CheckCircle2 />}><WOList items={data.yesterday} total={data.previousCount} yesterday /></Panel>
              <Panel title="Test &amp; Tune Drafts" count={data.customerDrafts?.length ?? '—'} subtitle="NOT SUBMITTED" icon={<AlertTriangle />}>
                {data.customerDrafts === null ? <Empty text="Test & Tune drafts unavailable" /> : <DraftList items={data.customerDrafts} />}
              </Panel>
            </main>
          </>
        ) : <Empty text={failed ? 'Production data is unavailable. Retrying automatically.' : 'Loading production data'} />}
      </div>
    </div>
  );
}

function Stat({n,label,warn=false}:{n:number;label:string;warn?:boolean}){return <div className="flex items-baseline gap-2"><b className={warn?'text-amber-400':'text-sky-400'}>{n}</b><span className="text-slate-300">{label}</span></div>}
function Panel({title,count,subtitle,badge,icon,children}:{title:string;count:number|string;subtitle?:string;badge?:string;icon:React.ReactNode;children:React.ReactNode}){return <section className={tvPanelClass}><div className={tvPanelHeaderClass}><span className="text-sky-400 [&>svg]:h-[1.15vw] [&>svg]:w-[1.15vw]">{icon}</span><h2 className={tvPanelTitleClass}>{title}</h2><span className="rounded bg-slate-800 px-2 py-1 text-[clamp(12px,.65vw,24px)] font-black text-slate-300">{count}</span>{subtitle&&<span className="text-[clamp(10px,.55vw,20px)] font-bold tracking-wider text-slate-400">{subtitle}</span>}{badge&&<span className="ml-auto rounded bg-red-500/15 px-2 py-1 text-[clamp(10px,.6vw,22px)] font-black text-red-400">{badge}</span>}</div><div className="min-h-0 flex-1 overflow-hidden">{children}</div></section>}
const row='grid h-[2.85vh] min-h-[24px] items-center border-b border-slate-800/70 px-[.8vw] text-[clamp(12px,.98vw,38px)] leading-tight';
function WOList({ items, total, yesterday = false }: { items: WorkOrder[]; total: number; yesterday?: boolean }) {
  if (!items.length) return <Empty text={yesterday ? 'No work orders yesterday' : 'No work orders scheduled today'} />;
  return <div>
    {items.slice(0, 7).map(order => {
      const done = isDone(order);
      const blocked = isBlocked(order);
      const problem = blocked || (yesterday && !done);
      return <div key={order.id} className={`${row} grid-cols-[1fr_1.4fr_1.2fr] ${problem ? 'bg-red-500/5' : ''}`}>
        <b className="truncate font-mono text-sky-300">{order.work_order_number}</b>
        <span className="truncate text-slate-400">{order.assigned_to_name || 'Unassigned'}</span>
        <Status status={done ? 'complete' : blocked ? 'blocked' : order.status} problem={problem} />
      </div>;
    })}
    {total > 7 && <More n={total - 7} />}
  </div>;
}

function TechList({ items }: { items: Tech[] }) {
  if (!items.length) return <Empty text="No technicians currently clocked in" />;
  return <div>
    {items.slice(0, 7).map(tech => <div key={tech.id} className={`${row} grid-cols-[1.5fr_.8fr_1fr_1fr]`}>
      <b className="truncate">{tech.name}</b><span className="font-mono text-slate-400">{clock(tech.clockInTime)}</span>
      <Status status={tech.status} /><span className="truncate text-slate-400">{tech.currentJob || '—'}</span>
    </div>)}
    {items.length > 7 && <More n={items.length - 7} />}
  </div>;
}

function QueueList({ label, items, total, warnAfterDays }: { label: string; items: QueueItem[]; total: number; warnAfterDays: number }) {
  if (!items.length) return <Empty text={'No open punch-list items'} />;
  return <div>
    {items.map(item => {
      const old = Date.now() - new Date(item.created_at).getTime() > warnAfterDays * 86400000;
      return <div key={item.id} className={`${row} grid-cols-[1fr_auto] ${old ? 'bg-amber-500/5' : ''}`}>
        <b>{label} <span className="font-mono text-sky-300">{item.id.slice(0, 8).toUpperCase()}</span></b>
        <b className={old ? 'text-amber-400' : 'text-slate-400'}>{age(item.created_at)} waiting</b>
      </div>;
    })}
    {total > 7 && <More n={total - 7} />}
  </div>;
}

function ServiceList({ items, total }: { items: ServiceRequest[]; total: number }) {
  if (!items.length) return <Empty text="No active service requests" />;
  const columns = 'grid-cols-[minmax(0,25fr)_minmax(0,45fr)_minmax(0,20fr)_minmax(0,10fr)] gap-2';
  return <div role="table" aria-label="Service requests">
    <div role="row" className={`${row} ${columns} text-slate-400`}>
      <span role="columnheader">Customer</span>
      <span role="columnheader">Description</span>
      <span role="columnheader">Status</span>
      <span role="columnheader">Age</span>
    </div>
    {items.map(item => <div role="row" key={item.id} className={`${row} ${columns}`}>
      <b role="cell" className="truncate text-sky-300">{item.customer_name?.trim() || item.id.slice(0, 8).toUpperCase()}</b>
      <span role="cell" className="truncate">{item.job_description?.replace(/\s+/g, ' ').trim() || '—'}</span>
      <span role="cell" className="truncate">{item.status === 'open' && item.work_order_id ? 'Work order linked' : SERVICE_STAGES[item.status]}</span>
      <span role="cell" className="truncate text-slate-400">{age(item.created_at)}</span>
    </div>)}
    {total > items.length && <More n={total - items.length} />}
  </div>;
}

function DraftList({ items }: { items: Array<QueueItem & { projectNumber: string | null }> }) {
  if (!items.length) return <Empty text="No unsubmitted customer items" />;
  return <div>
    {items.slice(0, 7).map(item => <div key={item.id} className={`${row} grid-cols-[1fr_1fr_auto] gap-2`}>
      <b className="truncate font-mono text-sky-300">{item.id.slice(0, 8).toUpperCase()}</b>
      <span className="truncate text-slate-300">{item.projectNumber ? `Project ${item.projectNumber}` : 'Test & Tune'}</span>
      <span className="whitespace-nowrap text-slate-400">{age(item.created_at)} ago</span>
    </div>)}
    {items.length > 7 && <More n={items.length - 7} />}
  </div>;
}

function Status({status,problem=false}:{status:string;problem?:boolean}){const s=norm(status);const cls=problem?'text-red-400':s==='complete'||s==='completed'?'text-emerald-400':s==='traveling'?'text-sky-400':s==='on_job'||s==='on_site'||s==='in_progress'?'text-emerald-400':s==='available'?'text-amber-300':'text-slate-300';return <span className={`truncate font-black uppercase ${cls}`}>{problem?'⚠ ':''}{s.replace(/_/g,' ')}</span>}
function More({n}:{n:number}){return <div className="flex h-[2vh] min-h-[20px] items-center justify-end px-[.8vw] text-[clamp(10px,.55vw,20px)] font-bold text-slate-400">+ {n} MORE</div>}
function Empty({text}:{text:string}){return <div className="flex h-full items-center justify-center text-[clamp(13px,.75vw,28px)] font-semibold text-slate-400">{text}</div>}
