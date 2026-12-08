import { useEffect, useState } from 'react';

type DisplayStatus =
  | { state: 'pairing'; code: string }
  | { state: 'paired'; channel: 'sales' | 'production'; name: string }
  | { state: 'busy' | 'disabled' | 'invalid' };

const STORAGE_KEY = 'myjobview-tv-display';
const endpoint = import.meta.env.VITE_SUPABASE_URL;
const publicKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

function newToken() {
  const bytes = window.crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, byte => ('0' + byte.toString(16)).slice(-2)).join('');
}

export default function DedicatedDisplay() {
  const [status, setStatus] = useState<DisplayStatus | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let stopped = false;
    let pending = false;
    let token = '';
    async function refresh() {
      if (stopped || pending) return;
      pending = true;
      let timeout: number | undefined;
      try {
        if (!token) {
          try { token = localStorage.getItem(STORAGE_KEY) || ''; } catch { /* storage may be unavailable */ }
          if (!/^[0-9a-f]{64}$/.test(token)) token = newToken();
          try { localStorage.setItem(STORAGE_KEY, token); } catch { /* keep the credential in memory */ }
        }
        const controller = typeof AbortController === 'undefined' ? undefined : new AbortController();
        if (controller) timeout = window.setTimeout(() => controller.abort(), 10000);
        const response = await fetch(`${endpoint}/rest/v1/rpc/tv_display_status`, {
          method: 'POST',
          headers: { apikey: publicKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ p_token: token }),
          signal: controller?.signal,
        });
        if (!response.ok) throw new Error('Display status unavailable');
        const next: DisplayStatus = await response.json();
        if (stopped) return;
        setOffline(false);
        setStatus(next);
        if (next.state === 'invalid') {
          token = newToken();
          try { localStorage.setItem(STORAGE_KEY, token); } catch { /* keep the credential in memory */ }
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

  return (
    <main className="grid min-h-screen place-items-center bg-slate-950 p-8 text-center text-white">
      <div className="space-y-6">
        <img alt="MyJobView" src="/icon.webp" className="mx-auto w-[clamp(72px,8vw,200px)]" />
        {status?.state === 'pairing' ? (
          <>
            <h1 className="text-[clamp(24px,3vw,96px)] font-bold">Pair this display</h1>
            <p className="text-[clamp(16px,1.5vw,54px)]">Enter this code in Admin → TV Channels → Add Display.</p>
            <p aria-label="Pairing code" className="font-mono text-[clamp(48px,9vw,320px)] tracking-widest">{status.code}</p>
            <p>The code refreshes automatically after 10 minutes.</p>
          </>
        ) : status?.state === 'paired' ? (
          <>
            <h1 className="text-4xl font-bold">{status.name}</h1>
            <p>{status.channel === 'sales' ? 'Sales TV' : 'Production TV'} is paired. Dashboard streaming is pending.</p>
          </>
        ) : (
          <h1 className="text-3xl font-bold">
            {status?.state === 'disabled' ? 'This display is disabled' : status?.state === 'busy' ? 'Pairing is busy. Retrying…' : 'Connecting display…'}
          </h1>
        )}
        {offline && <p role="status" className="text-amber-300">Connection interrupted. Reconnecting…</p>}
      </div>
    </main>
  );
}
