import { useEffect, useState } from 'react';
import { ProductionTvView, type ProductionTvSnapshot } from '../Production/ProductionTvView';
import { SalesTvView } from '../Sales/SalesTvView';
import type { SalesTvSnapshot } from '../../../supabase/functions/_shared/tv-sales-snapshot';

type Snapshot = (
  | { channel: 'production'; data: ProductionTvSnapshot }
  | { channel: 'sales'; data: SalesTvSnapshot }
) & { refreshedAt: Date };

type DisplayStatus =
  | { state: 'pairing'; code: string }
  | { state: 'paired'; channel: 'sales' | 'production'; name: string; officeId?: string; displayId?: string }
  | { state: 'busy' | 'disabled' | 'invalid' };

const STORAGE_KEY = 'myjobview-tv-display';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function displayStorage() {
  const params = new URLSearchParams(window.location.search);
  const display = params.get('display');
  const slot = params.get('new');
  return { display, key: display && uuid.test(display) ? STORAGE_KEY + ':' + display : slot && uuid.test(slot) ? STORAGE_KEY + ':new:' + slot : STORAGE_KEY };
}
function newDisplayUrl() {
  return '?new=' + window.crypto.randomUUID();
}
const endpoint = import.meta.env.VITE_SUPABASE_URL;
const publicKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

function newToken() {
  const bytes = window.crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, byte => ('0' + byte.toString(16)).slice(-2)).join('');
}

export default function DedicatedDisplay() {
  const [missingCredential, setMissingCredential] = useState(false);
  const [status, setStatus] = useState<DisplayStatus | null>(null);
  const [offline, setOffline] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  useEffect(() => {
    let stopped = false;
    let pending = false;
    let token = '';
    let { display, key } = displayStorage();
    let nextSnapshotAt = 0;
    let assignedView: string | null = null;

    function displayTimeZone() {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      } catch {
        return 'UTC';
      }
    }

    function post(path: string, body: Record<string, string>, signal?: AbortSignal) {
      return fetch(`${endpoint}${path}`, {
        method: 'POST',
        headers: { apikey: publicKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });
    }

    async function refresh() {
      if (stopped || pending) return;
      pending = true;
      let timeout: number | undefined;
      try {
        if (!token) {
          try { token = localStorage.getItem(key) || ''; } catch { /* storage may be unavailable */ }
          if (display && !/^[0-9a-f]{64}$/.test(token)) { setMissingCredential(true); return; }
          if (!/^[0-9a-f]{64}$/.test(token)) token = newToken();
          try { localStorage.setItem(key, token); } catch { /* keep the credential in memory */ }
        }
        const controller = typeof AbortController === 'undefined' ? undefined : new AbortController();
        if (controller) timeout = window.setTimeout(() => controller.abort(), 10000);
        const response = await post('/rest/v1/rpc/tv_display_status', { p_token: token }, controller?.signal);
        if (!response.ok) throw new Error('Display status unavailable');
        const next: DisplayStatus = await response.json();
        if (stopped) return;
        if (next.state === 'paired' && next.displayId && uuid.test(next.displayId)) {
          if (display && display !== next.displayId) { setSnapshot(null); setMissingCredential(true); return; }
          const canonicalKey = STORAGE_KEY + ':' + next.displayId;
          try {
            localStorage.setItem(canonicalKey, token);
            if (key.includes(':new:')) localStorage.removeItem(key);
            key = canonicalKey;
            display = next.displayId;
            window.history.replaceState(null, '', '?display=' + next.displayId);
          } catch { /* keep the original URL if persistence fails */ }
        }
        setStatus(next);
        const channel = next.state === 'paired' ? next.channel : null;
        const office = next.state === 'paired' ? next.officeId : undefined;
        const view = channel ? `${channel}:${office || ''}` : null;
        if (view !== assignedView) {
          assignedView = view;
          setSnapshot(null);
          nextSnapshotAt = 0;
        }
        if (channel && Date.now() >= nextSnapshotAt) {
          const now = new Date();
          const day = `${now.getFullYear()}-${('0' + (now.getMonth() + 1)).slice(-2)}-${('0' + now.getDate()).slice(-2)}`;
          const result = channel === 'production'
            ? await post('/rest/v1/rpc/tv_production_snapshot', { p_token: token, p_day: day }, controller?.signal)
            : office ? await post('/rest/v1/rpc/tv_office_sales_snapshot', { p_token: token, p_timezone: displayTimeZone() }, controller?.signal)
              : await post('/functions/v1/tv-sales-snapshot', { p_token: token, timeZone: displayTimeZone() }, controller?.signal);
          if ((result.status === 401 || result.status === 403) && !stopped) setSnapshot(null);
          if (!result.ok) throw new Error('Dashboard data unavailable');
          const data = await result.json();
          if (stopped) return;
          setSnapshot({ channel, data, refreshedAt: new Date() });
          nextSnapshotAt = Date.now() + 30000;
        }
        setOffline(false);
        if (next.state === 'invalid') {
          if (display) { setSnapshot(null); setMissingCredential(true); return; }
          token = newToken();
          try { localStorage.setItem(key, token); } catch { /* keep the credential in memory */ }
        }
      } catch {
        if (!stopped) setOffline(true);
      } finally {
        window.clearTimeout(timeout);
        pending = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    window.addEventListener('online', refresh);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('online', refresh);
    };
  }, []);

  if (missingCredential) return <main className="grid min-h-screen place-items-center bg-slate-950 p-8 text-center text-white"><div className="space-y-4"><h1 className="text-3xl font-bold">Display not paired in this browser</h1><p>Use the original paired browser or register a new display.</p><a className="underline" href={newDisplayUrl()}>Pair a new display</a></div></main>;

  if (status?.state === 'paired') {
    if (status.channel === 'production') {
      const current = snapshot?.channel === 'production' ? snapshot : null;
      return <ProductionTvView data={current?.data ?? null} refreshedAt={current?.refreshedAt ?? null} failed={offline} dedicated />;
    }
    const current = snapshot?.channel === 'sales' ? snapshot : null;
    return <SalesTvView dedicated snapshot={current?.data ?? null} lastUpdate={current?.refreshedAt ?? null}
      loadError={offline ? 'Connection interrupted. Retrying automatically.' : null} />;
  }

  return (
    <main className="grid min-h-screen place-items-center bg-slate-950 p-8 text-center text-white">
      <div className="space-y-6">
        <img alt="MyJobView" src="/MJV_icon.PNG" width={598} height={562} className="mx-auto w-[clamp(72px,8vw,200px)]" />
        {status?.state === 'pairing' ? (
          <>
            <h1 className="text-[clamp(24px,3vw,96px)] font-bold">Pair this display</h1>
            <p className="text-[clamp(16px,1.5vw,54px)]">Enter this code in Admin → TV Channels → Add Display.</p>
            <p aria-label="Pairing code" className="font-mono text-[clamp(48px,9vw,320px)] tracking-widest">{status.code}</p>
            <p>The code refreshes automatically after 10 minutes.</p>
          </>
        ) : (
          <h1 className="text-3xl font-bold">
            {status?.state === 'disabled' ? 'This display is disabled' : status?.state === 'busy' ? 'Pairing is busy. Retrying…' : 'Connecting display…'}
          </h1>
        )}
        <a className="block text-sm underline" href={newDisplayUrl()}>Pair another display</a>
        {offline && <p role="status" className="text-amber-300">Connection interrupted. Reconnecting…</p>}
      </div>
    </main>
  );
}
