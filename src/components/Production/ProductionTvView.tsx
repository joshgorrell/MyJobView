import { useEffect, useState } from 'react';
import { AlertTriangle, Clock3, ListTodo, Users } from 'lucide-react';
import { TvChannelHeader, tvPanelClass, tvPanelHeaderClass, tvPanelTitleClass } from '../Shared/TvChannelHeader';

export interface WorkOrder {
  id: string;
  work_order_number: string;
  status: string;
  assigned_to_name: string | null;
  needs_info: boolean;
  customer_name?: string | null;
  job_clock_in?: string | null;
}

export interface Tech {
  id: string;
  name: string;
  clockInTime: string;
  status: 'available' | 'on_job' | 'traveling';
  currentJob: string | null;
}

export interface QueueItem {
  id: string;
  created_at: string;
}

export interface ServiceRequest extends QueueItem {
  customer_name: string | null;
  job_description: string | null;
  status: string;
  has_work_order: boolean;
}

export interface ProductionTvSnapshot {
  officeName?: string | null;
  dealerName: string;
  dealerLogo: string;
  techs: Tech[];
  today: WorkOrder[];
  yesterday: WorkOrder[];
  service: ServiceRequest[];
  punch: QueueItem[];
  customerDrafts: Array<QueueItem & { projectNumber: string | null }> | null;
  currentCount: number;
  previousCount: number;
  incompleteYesterday: number;
  serviceCount: number;
  punchCount: number;
  draftCount: number | null;
  averageWait: number | null;
  partialFailure: boolean;
}

export const SERVICE_STAGES: Record<string, string> = {
  open: 'Ready to schedule',
  pending: 'Pending',
  pending_customer: 'Waiting on customer',
  needs_more_info: 'Needs info',
  scheduled: 'Scheduled',
  dispatched: 'Dispatched',
  in_progress: 'In progress',
};

const norm = (status: string) => (status || '').toLowerCase().replace(/\s+/g, '_');
const age = (value: string) => {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  return minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
};
const clock = (value: string) => new Date(value).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
export const isDone = (order: WorkOrder) => ['completed', 'complete', 'closed'].includes(norm(order.status));
export const isBlocked = (order: WorkOrder) => order.needs_info || norm(order.status) === 'blocked';

function formatScheduleWait(minutes: number | null) {
  if (minutes === null) return '—';
  const rounded = Math.round(minutes);
  if (rounded === 0) return '<1m';
  if (rounded < 60) return `${rounded}m`;
  if (rounded < 1440) return `${Math.floor(rounded / 60)}h ${rounded % 60}m`;
  return `${Math.floor(rounded / 1440)}d ${Math.floor((rounded % 1440) / 60)}h`;
}

export function ProductionTvView({ data, refreshedAt, failed, realtime = false, dedicated = false }: {
  data: ProductionTvSnapshot | null;
  refreshedAt: Date | null;
  failed: boolean;
  realtime?: boolean;
  dedicated?: boolean;
}) {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const stale = !!refreshedAt && now.getTime() - refreshedAt.getTime() > 90000;

  return (
    <div data-type-scale="display" className="fixed inset-0 overflow-hidden bg-slate-950 text-white">
      <div className="mx-auto flex h-full w-full max-w-[3840px] flex-col">
        <TvChannelHeader
          title={data?.officeName ? `Production TV · ${data.officeName}` : 'Production TV'}
          dealerName={data?.dealerName || ''}
          dealerLogo={data?.dealerLogo || ''}
          now={now}
          status={failed || data?.partialFailure || stale ? 'DATA ERROR' : !data ? 'LOADING' : (realtime || dedicated) ? 'LIVE' : 'POLLING'}
          refreshAge={refreshedAt ? age(refreshedAt.toISOString()) : '—'}
        />
        {data && (failed || data.partialFailure || stale) && <div role="alert" className="shrink-0 bg-amber-950 px-4 py-2 text-center text-amber-200">Some production data is unavailable or outdated. Retrying automatically.</div>}
        {data ? (
          <>
            <div className="flex h-[4.8vh] min-h-[48px] shrink-0 items-center gap-[2vw] border-b border-slate-800 bg-slate-900/70 px-[1.4vw] text-[clamp(13px,.78vw,30px)] font-bold">
              <Stat n={data.techs.length} label="TECHS CLOCKED IN" />
              <Stat n={data.currentCount} label="TODAY" />
              <Stat n={data.serviceCount} label="ACTIVE SERVICE REQUESTS" warn={data.service.some(item => Date.now() - new Date(item.created_at).getTime() > 86400000)} />
              <div className="ml-auto flex items-baseline gap-2 whitespace-nowrap">
                <b className="text-sky-400">{formatScheduleWait(data.averageWait)}</b>
                <span className="text-slate-300">AVG TO SCHEDULE · 30D</span>
              </div>
            </div>
            <main className="grid min-h-0 flex-1 grid-cols-[3fr_2fr] grid-rows-3 gap-[.7vw] p-[.7vw]">
              <div className="row-span-3 flex min-h-0 flex-col [&>section]:flex-1"><Panel title="Today's Work Orders" count={data.currentCount} icon={<ListTodo />}><WOList items={data.today} total={data.currentCount} /></Panel></div>
              <Panel title="Service Requests" count={data.serviceCount} icon={<Clock3 />}><ServiceList items={data.service} total={data.serviceCount} /></Panel>
              <Panel title="Techs Clocked In" count={data.techs.length} icon={<Users />}><TechList items={data.techs} /></Panel>
              <Panel title="Test &amp; Tune Drafts" count={data.draftCount ?? '—'} subtitle="NOT SUBMITTED" icon={<AlertTriangle />}>
                {data.customerDrafts === null ? <Empty text="Test & Tune drafts unavailable" /> : <DraftList items={data.customerDrafts} total={data.draftCount ?? 0} />}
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
const rowBase = 'grid items-center border-b border-slate-800/70 px-[.8vw] text-[clamp(12px,.98vw,38px)] leading-tight';
const row = `${rowBase} h-[2.85vh] min-h-[24px]`;
function WOList({ items, total }: { items: WorkOrder[]; total: number }) {
  const [page, setPage] = useState(0);
  const pageSize = 15;
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  useEffect(() => { const timer = window.setInterval(() => setPage(p => p + 1), 15000); return () => window.clearInterval(timer); }, []);
  if (!items.length) return <Empty text="No work orders scheduled today" />;
  const columns = 'grid-cols-[1.5fr_1fr_1fr_.8fr] gap-2';
  return <div>
    <div className={`${row} ${columns} text-slate-400`}><span>Customer</span><span>Technician</span><span>Status</span><span>Clocked In</span></div>
    {items.slice((page % pages) * pageSize, (page % pages + 1) * pageSize).map(order => {
      const done = isDone(order), blocked = isBlocked(order);
      return <div key={order.id} className={`${row} ${columns}`}>
        <b className="truncate">{order.customer_name || 'Customer unavailable'}</b>
        <span className="truncate">{order.assigned_to_name || 'Unassigned'}</span>
        <Status status={done ? 'complete' : blocked ? 'blocked' : order.job_clock_in ? 'working' : order.status} problem={blocked} />
        <span className={order.job_clock_in ? 'text-emerald-400' : 'text-slate-400'}>{order.job_clock_in ? clock(order.job_clock_in) : '—'}</span>
      </div>;
    })}
    {pages > 1 && <div className="px-3 text-slate-400">Page {page % pages + 1} / {pages} · {total} work orders</div>}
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
  const serviceRow = `${rowBase} h-[2.5vh] min-h-[22px]`;
  const columns = 'grid-cols-[minmax(0,25fr)_minmax(0,45fr)_minmax(0,20fr)_minmax(0,10fr)] gap-2';
  return <div role="table" aria-label="Service requests">
    <div role="row" className={`${serviceRow} ${columns} text-slate-400`}>
      <span role="columnheader">Customer</span>
      <span role="columnheader">Description</span>
      <span role="columnheader">Status</span>
      <span role="columnheader">Age</span>
    </div>
    {items.map(item => <div role="row" key={item.id} className={`${serviceRow} ${columns}`}>
      <b role="cell" className="truncate text-sky-300">{item.customer_name?.trim() || item.id.slice(0, 8).toUpperCase()}</b>
      <span role="cell" className="truncate">{item.job_description?.replace(/\s+/g, ' ').trim() || '—'}</span>
      <span role="cell" className="truncate">{item.status === 'open' && item.has_work_order ? 'Work order linked' : SERVICE_STAGES[item.status]}</span>
      <span role="cell" className="truncate text-slate-400">{age(item.created_at)}</span>
    </div>)}
    {total > items.length && <More n={total - items.length} />}
  </div>;
}

function DraftList({ items, total }: { items: Array<QueueItem & { projectNumber: string | null }>; total: number }) {
  if (!items.length) return <Empty text="No unsubmitted customer items" />;
  return <div>
    {items.slice(0, 7).map(item => <div key={item.id} className={`${row} grid-cols-[1fr_1fr_auto] gap-2`}>
      <b className="truncate font-mono text-sky-300">{item.id.slice(0, 8).toUpperCase()}</b>
      <span className="truncate text-slate-300">{item.projectNumber ? `Project ${item.projectNumber}` : 'Test & Tune'}</span>
      <span className="whitespace-nowrap text-slate-400">{age(item.created_at)} ago</span>
    </div>)}
    {total > 7 && <More n={total - 7} />}
  </div>;
}

function Status({status,problem=false}:{status:string;problem?:boolean}){const s=norm(status);const cls=problem?'text-red-400':s==='complete'||s==='completed'?'text-emerald-400':s==='traveling'?'text-sky-400':s==='working'||s==='on_job'||s==='on_site'||s==='in_progress'?'text-emerald-400':s==='available'?'text-amber-300':'text-slate-300';return <span className={`truncate font-black uppercase ${cls}`}>{problem?'⚠ ':''}{s.replace(/_/g,' ')}</span>}
function More({n}:{n:number}){return <div className="flex h-[2vh] min-h-[20px] items-center justify-end px-[.8vw] text-[clamp(10px,.55vw,20px)] font-bold text-slate-400">+ {n} MORE</div>}
function Empty({text}:{text:string}){return <div className="flex h-full items-center justify-center text-[clamp(13px,.75vw,28px)] font-semibold text-slate-400">{text}</div>}
