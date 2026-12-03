import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';

type Connection = { status: 'connected' | 'disconnected' | 'paused' | 'incomplete'; dealer?: string; cancelled?: boolean; managed: boolean };
const storageKey = 'techsafe-authorization-state';

function readCallback() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('state')) return null;
  return {
    action: 'callback', state: url.searchParams.get('state'),
    code: url.searchParams.get('code'), error: url.searchParams.get('error'),
  };
}

export function TechsafeDealerAuthorization({ onConnectionChange, refreshKey }: { onConnectionChange: (connected: boolean | null) => void; refreshKey: number }) {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(true);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const request = useRef<{ key: number; result: Promise<Connection> } | null>(null);

  useEffect(() => {
    async function initialize() {
      const callback = readCallback();
      if (callback) {
        const url = new URL(window.location.href);
        for (const key of ['state', 'code', 'error']) url.searchParams.delete(key);
        history.replaceState(history.state, '', url);
        if (sessionStorage.getItem(storageKey) !== callback.state) throw new Error('unexpected_callback');
        sessionStorage.removeItem(storageKey);
      }
      const { data, error } = await supabase.functions.invoke<Connection>('techsafe-authorization', {
        body: callback ?? { action: 'status' },
      });
      if (error || !data) throw new Error('authorization_unavailable');
      return data;
    }
    if (request.current?.key !== refreshKey) {
      setBusy(true);
      setMessage('');
      request.current = { key: refreshKey, result: initialize() };
    }
    let current = true;
    void request.current.result.then(result => {
      if (!current) return;
      setConnection(result);
      onConnectionChange(result.managed ? result.status === 'connected' : null);
      if (result.cancelled) setMessage('Techsafe authorization was cancelled.');
    }).catch(() => {
      if (current) setMessage('Unable to verify Techsafe authorization. Refresh for status or start a new connection.');
    }).finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [onConnectionChange, refreshKey]);

  async function start() {
    setBusy(true);
    setMessage('');
    try {
      const { data, error } = await supabase.functions.invoke<{ authorize: string; state: string }>('techsafe-authorization', {
        body: { action: 'start' },
      });
      if (error || !data) throw new Error('authorization_unavailable');
      sessionStorage.setItem(storageKey, data.state);
      window.location.assign(data.authorize);
    } catch {
      setMessage('Unable to start Techsafe authorization for this organization.');
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setMessage('');
    try {
      const { data, error } = await supabase.functions.invoke<Connection>('techsafe-authorization', { body: { action: 'disconnect' } });
      if (error || data?.status !== 'disconnected') throw new Error('disconnect_unverified');
      setConnection(data);
      onConnectionChange(false);
      setConfirmDisconnect(false);
    } catch {
      setMessage('Unable to confirm disconnection. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-3 rounded-md border border-purple-200 p-4">
    <h5 className="font-semibold text-gray-900">Dealer authorization</h5>
    <div aria-live="polite" className="text-sm text-gray-700">
      {busy && <p>Checking Techsafe…</p>}
      {connection?.dealer && <p>Techsafe dealer <strong>{connection.dealer}</strong></p>}
      {connection?.status === 'connected' && <p>Connected</p>}
      {connection?.status === 'disconnected' && <p>Disconnected</p>}
      {connection?.status === 'paused' && <p>Paused in Techsafe</p>}
      {connection?.status === 'incomplete' && <p>Connection incomplete. Reconnect to finish authorization.</p>}
      {message && <p>{message}</p>}
    </div>
    {confirmDisconnect ? <div className="space-y-2">
      <p className="text-sm">Disconnect this dealer from MyJobView? Existing Techsafe drafts and plans will remain available.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void disconnect()} className="rounded-md border border-red-500 px-3 py-2 text-sm text-red-700">Confirm disconnect</button>
        <button type="button" disabled={busy} onClick={() => setConfirmDisconnect(false)} className="rounded-md border px-3 py-2 text-sm">Cancel</button>
      </div>
    </div> : <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy || connection?.status === 'paused'} onClick={() => void start()}
        className="rounded-md bg-purple-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
        {connection?.dealer ? 'Reconnect' : 'Connect to Techsafe'}
      </button>
      {connection?.dealer && <button type="button" disabled={busy} onClick={() => setConfirmDisconnect(true)} className="rounded-md border px-3 py-2 text-sm">Disconnect</button>}
    </div>}
  </div>;
}
