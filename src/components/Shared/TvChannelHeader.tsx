import type { ReactNode } from 'react';
import { Wifi, WifiOff } from 'lucide-react';

type TvStatus = 'LOADING' | 'LIVE' | 'POLLING' | 'OFFLINE' | 'DATA ERROR';

interface TvChannelHeaderProps {
  title: string;
  dealerName: string;
  dealerLogo: string;
  now: Date;
  status: TvStatus;
  refreshAge: string;
  actions?: ReactNode;
}

export const tvPanelClass = 'flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900/50';
export const tvPanelHeaderClass = 'flex h-[4.8vh] min-h-[48px] shrink-0 items-center gap-[.55vw] border-b border-slate-800 px-[.8vw]';
export const tvPanelTitleClass = 'text-[clamp(14px,1vw,38px)] font-black uppercase tracking-wide';

const statusColors: Record<TvStatus, string> = {
  LOADING: 'border-slate-700 text-slate-300',
  LIVE: 'border-emerald-500/30 text-emerald-300',
  POLLING: 'border-amber-500/30 text-amber-300',
  OFFLINE: 'border-red-500/30 text-red-300',
  'DATA ERROR': 'border-red-500/30 text-red-300',
};

export function TvChannelHeader({ title, dealerName, dealerLogo, now, status, refreshAge, actions }: TvChannelHeaderProps) {
  const StatusIcon = status === 'OFFLINE' || status === 'DATA ERROR' ? WifiOff : Wifi;

  return (
    <header className="grid h-[6vh] min-h-[58px] shrink-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-[1vw] border-b border-slate-800 px-[1.4vw]">
      <div className="flex min-w-0 items-center gap-[1vw]">
        {dealerLogo && (
          <img src={dealerLogo} alt="" className="h-[clamp(24px,2.8vh,60px)] max-w-[7vw] shrink-0 object-contain object-left" />
        )}
        <div className="min-w-0">
          <div className="truncate text-[clamp(12px,.65vw,25px)] font-bold uppercase tracking-wide text-slate-400">
            {dealerName || 'MyJobView'}
          </div>
        </div>
      </div>
      <h1 className="truncate text-center text-[clamp(20px,1.45vw,56px)] font-black leading-none">{title}</h1>
      <div className="flex min-w-0 items-center justify-end gap-[1vw]">
        {actions}
        <div className={`flex items-center gap-2 whitespace-nowrap rounded-full border px-[.7vw] py-[.35vw] text-[clamp(12px,.65vw,24px)] font-bold ${statusColors[status]}`}>
          <StatusIcon aria-hidden="true" className="size-[clamp(16px,.6vw,24px)]" />
          {status}
          <span className="text-slate-400">· {refreshAge}</span>
        </div>
        <div className="text-right">
          <div className="font-mono text-[clamp(28px,1.65vw,64px)] font-black leading-none">
            {now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
          </div>
          <div className="text-[clamp(12px,.65vw,25px)] font-semibold uppercase text-slate-400">
            {now.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}
          </div>
        </div>
      </div>
    </header>
  );
}
