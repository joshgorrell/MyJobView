import { useCallback, useEffect, useState, type FormEvent } from 'react';
import TVDashboard from '../Production/TVDashboard';
import SalesTVDashboard from '../Sales/SalesTVDashboard';
import { SalesTvView } from '../Sales/SalesTvView';
import type { SalesTvSnapshot } from '../../../supabase/functions/_shared/tv-sales-snapshot';
import { supabase } from '../../lib/supabase';

const displayUrl = (id: string) => 'https://tv.myjobview.com/?display=' + encodeURIComponent(id);
const channels = { sales: 'Sales TV', production: 'Production TV' };
type Channel = keyof typeof channels;
type Display = {
  id: string;
  display_name: string;
  channel: Channel;
  paired_at: string;
  last_seen_at: string | null;
  enabled: boolean;
  revoked_at: string | null;
  online: boolean;
};
type OfficeSettings = { offices: Array<{ id: string; name: string }>; assignments: Record<string, string> };
type Editor = { officeId: string; display?: Display; name: string; channel: Channel; code: string; enabled: boolean };

const field = 'mt-1 block w-full rounded border border-subtle bg-canvas p-2 text-primary';
const button = 'rounded border border-subtle px-3 py-2 disabled:opacity-50';
const primary = 'rounded bg-blue-600 px-3 py-2 font-semibold text-white disabled:opacity-50';

export default function TvChannelSettings() {
  const [linkMessage, setLinkMessage] = useState('');
  const [displays, setDisplays] = useState<Display[] | null>(null);
  const [preview, setPreview] = useState<Channel | null>(null);
  const [previewOffice, setPreviewOffice] = useState('');
  const [showHelp, setShowHelp] = useState(false);
  const [offices, setOffices] = useState<OfficeSettings | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [error, setError] = useState('');
  const [listError, setListError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<'revoke' | 'remove' | null>(null);

  const load = useCallback(async () => {
    const [list, scope] = await Promise.all([supabase.rpc('tv_list_displays'), supabase.rpc('tv_display_offices')]);
    setListError(list.error?.message || scope.error?.message || '');
    if (!list.error) setDisplays(list.data || []);
    if (!scope.error) setOffices(scope.data);
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(load, 20000);
    return () => window.clearInterval(timer);
  }, [load]);

  function openEditor(display?: Display) {
    setError('');
    setConfirmation(null);
    setEditor({
      display, name: display?.display_name || '', channel: display?.channel || 'sales',
      officeId: display ? offices?.assignments[display.id] || '' : '',
      code: '', enabled: display?.enabled ?? true,
    });
  }

  async function updateDisplay(action: 'configure' | 'revoke' | 'remove') {
    if (!editor || busy) return;
    setBusy(true);
    setError('');
    try {
      if (editor.display) {
        const { error } = await supabase.rpc('tv_manage_display', {
          p_id: editor.display.id, p_action: action, p_display_name: editor.name,
          p_channel: editor.channel, p_enabled: editor.enabled, p_office_id: editor.officeId || null,
        });
        if (error) throw error;
      } else {
        const { data, error } = await supabase.rpc('tv_pair_display', {
          p_code: editor.code, p_display_name: editor.name, p_channel: editor.channel, p_office_id: editor.officeId || null,
        });
        if (error) throw error;
        if (data !== 'paired') {
          throw new Error(data === 'rate_limited'
            ? 'Too many attempts. Wait up to 10 minutes before trying again.'
            : 'This code has expired or was already used. Enter the current code shown on the TV.');
        }
      }
      setEditor(null);
      await load();
    } catch (error) {
      setError(error && typeof error === 'object' && 'message' in error
        ? String(error.message) : 'Could not save this display.');
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void updateDisplay('configure');
  }

  return (
    <section className="space-y-4 text-primary">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <h3 className="text-lg font-semibold">TV Channels</h3>
          <button type="button" aria-label="TV setup instructions" aria-haspopup="dialog" title="TV setup instructions"
            className="grid h-8 w-8 place-items-center rounded-full text-sm font-semibold text-muted hover:bg-surface-secondary"
            onClick={() => setShowHelp(true)}>?</button>
        </div>
        <div className="flex flex-wrap gap-2"><button type="button" className={button} onClick={() => window.open('https://tv.myjobview.com/?new=' + window.crypto.randomUUID(), '_blank', 'noopener,noreferrer')}>Open new pairing tab</button><button type="button" className={primary} disabled={!offices} onClick={() => openEditor()}>Add Display</button></div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {(Object.keys(channels) as Channel[]).map(channel => <div key={channel} className="flex items-center justify-between gap-3 rounded-lg border border-subtle p-4">
          <div><h4 className="font-semibold">{channels[channel]}</h4><p className="text-sm text-muted">{channel === 'sales' ? 'Sales performance and pipeline' : "Today's work and technician activity"}</p></div>
          <button type="button" className={button} onClick={() => { setPreviewOffice(''); setPreview(channel); }}>Preview</button>
        </div>)}
      </div>
      {preview && <dialog ref={node => { if (node && !node.open) node.showModal(); }} onCancel={event => { event.preventDefault(); setPreview(null); }} aria-label={channels[preview] + ' preview'} className="fixed inset-0 m-0 h-screen max-h-none w-screen max-w-none overflow-auto bg-slate-950 text-white">
        <div className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-4 py-2">
          <strong>{channels[preview]} preview</strong>
          {preview === 'sales' && <label>Office <select className="rounded bg-slate-800 p-2" value={previewOffice} onChange={e => setPreviewOffice(e.target.value)}><option value="">All Offices</option>{offices?.offices.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
          {preview === 'production' && <span className="text-sm">All Offices</span>}
          <div className="flex gap-2"><button type="button" className={button} onClick={e => { const node = e.currentTarget.closest('dialog'); if (document.fullscreenElement) void document.exitFullscreen(); else if (node?.requestFullscreen) void node.requestFullscreen().catch(() => {}); }}>Full screen</button><button type="button" className={button} onClick={() => setPreview(null)}>Close preview</button></div>
        </div>
        {preview === 'production' ? <TVDashboard /> : previewOffice ? <OfficeSalesPreview key={previewOffice} officeId={previewOffice} /> : <SalesTVDashboard />}
      </dialog>}
      {linkMessage && <p role="status" className="text-sm">{linkMessage}</p>}
      {listError && <p role="alert" className="text-red-500">{listError}</p>}
      {displays === null && !listError && <p>Loading displays…</p>}
      {displays?.length === 0 && <p className="text-muted">No displays have been paired.</p>}
      {!!displays?.length && (
        <div className="overflow-x-auto rounded border border-subtle">
          <table className="w-full whitespace-nowrap text-left text-sm">
            <thead className="bg-surface-secondary">
              <tr>{['Display', 'Channel', 'Office', 'Status', 'Last seen', 'Date added', 'Settings'].map(label =>
                <th className="p-3" key={label} scope="col">{label}</th>)}</tr>
            </thead>
            <tbody>
              {displays.map(display => (
                <tr key={display.id} className="border-t border-subtle">
                  <th className="p-3 font-medium" scope="row">{display.display_name}</th>
                  <td className="p-3">{channels[display.channel]}</td>
                  <td className="p-3">{!offices ? '—' : offices.assignments[display.id]
                    ? offices.offices.find(office => office.id === offices.assignments[display.id])?.name || 'Office unavailable'
                    : 'All Offices'}</td>
                  <td className="p-3">{display.revoked_at ? 'Revoked' : !display.enabled ? 'Disabled' : display.online ? 'Online' : 'Offline'}</td>
                  <td className="p-3">{display.last_seen_at ? new Date(display.last_seen_at).toLocaleString() : '—'}</td>
                  <td className="p-3">{new Date(display.paired_at).toLocaleDateString()}</td>
                  <td className="p-3"><div className="flex gap-2">{display.enabled && !display.revoked_at && <><a className={button} href={displayUrl(display.id)} target="_blank" rel="noopener noreferrer">Open TV</a><button type="button" className={button} onClick={async () => { try { await navigator.clipboard.writeText(displayUrl(display.id)); setLinkMessage('Display link copied. It works in the paired browser.'); } catch { setLinkMessage('Could not copy link. Use Open TV and copy the address.'); } }}>Copy Link</button></>}<button type="button" className={button} disabled={!offices} aria-label={`Settings for ${display.display_name}`} onClick={() => openEditor(display)}>Settings</button></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {showHelp && (
        <DisplayDialog titleId="tv-help-title" onClose={() => setShowHelp(false)}>
          <div className="space-y-4">
            <h4 id="tv-help-title" className="text-lg font-semibold">Pair a TV</h4>
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              <li>Open <a className="underline" href="https://tv.myjobview.com">tv.myjobview.com</a> in the TV’s browser.</li>
              <li>Click <strong>Add Display</strong> in MyJobView and enter the six-digit code shown on the TV. The code expires after 10 minutes.</li>
              <li>Name the display, choose <strong>Sales TV</strong> or <strong>Production TV</strong>, and click <strong>Pair display</strong>. The channel loads automatically. Its unique link works in the paired browser.</li><li>To pair another channel on the same computer, use Open new pairing tab and repeat. Use Open TV to reopen a paired channel; a different browser must pair separately.</li>
            </ol>
            <div className="flex justify-end">
              <button type="button" className={button} onClick={() => setShowHelp(false)}>Close</button>
            </div>
          </div>
        </DisplayDialog>
      )}
      {editor && (
        <DisplayDialog onClose={() => { if (!busy) setEditor(null); }}>
          <form onSubmit={save} className="space-y-4">
            <h4 id="tv-editor-title" className="text-lg font-semibold">{editor.display ? 'Display settings' : 'Add Display'}</h4>
            {!editor.display && (
              <label className="block">Pairing code
                <input className={field} required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="off"
                  value={editor.code} onChange={event => setEditor({ ...editor, code: event.target.value })} />
              </label>
            )}
            <label className="block">Display name
              <input className={field} required maxLength={80} disabled={!!editor.display?.revoked_at}
                value={editor.name} onChange={event => setEditor({ ...editor, name: event.target.value })} />
            </label>
            <label className="block">Channel
              <select className={field} value={editor.channel} disabled={!!editor.display?.revoked_at}
                onChange={event => setEditor({ ...editor, channel: event.target.value as Channel })}>
                <option value="sales">Sales TV</option>
                <option value="production">Production TV</option>
              </select>
            </label>
            <label className="block">Office
              <select className={field} value={editor.officeId} disabled={!!editor.display?.revoked_at}
                onChange={event => setEditor({ ...editor, officeId: event.target.value })}>
                <option value="">All Offices</option>
                {editor.officeId && !offices?.offices.some(office => office.id === editor.officeId) &&
                  <option value={editor.officeId} disabled>Office unavailable</option>}
                {offices?.offices.map(office => <option key={office.id} value={office.id}>{office.name}</option>)}
              </select>
              {editor.officeId && editor.channel === 'sales' && (
                <span className="mt-1 block text-sm text-muted">Office Sales TV shows office bookings and pipeline. Company-wide imports and goals appear under All Offices.</span>
              )}
            </label>
            {editor.display && !editor.display.revoked_at && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={editor.enabled} onChange={event => setEditor({ ...editor, enabled: event.target.checked })} />
                Enabled
              </label>
            )}
            {error && <p role="alert" className="text-red-500">{error}</p>}
            {confirmation ? (
              <div className="space-y-2 rounded border border-subtle p-3">
                <p>{confirmation === 'revoke' ? 'Revoke access and require a new pairing code?' : 'Remove this display and revoke its access?'}</p>
                <div className="flex gap-2">
                  <button type="button" className={button} disabled={busy} onClick={() => setConfirmation(null)}>Back</button>
                  <button type="button" className={button + ' text-red-500'} disabled={busy}
                    onClick={() => void updateDisplay(confirmation)}>{confirmation === 'revoke' ? 'Revoke access' : 'Remove display'}</button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap justify-end gap-2">
                {editor.display && !editor.display.revoked_at && <button type="button" className={button} disabled={busy} onClick={() => setConfirmation('revoke')}>Revoke</button>}
                {editor.display && <button type="button" className={button} disabled={busy} onClick={() => setConfirmation('remove')}>Remove</button>}
                <button type="button" className={button} disabled={busy} onClick={() => setEditor(null)}>Cancel</button>
                {!editor.display?.revoked_at && <button type="submit" className={primary} disabled={busy}>{editor.display ? 'Save' : 'Pair display'}</button>}
              </div>
            )}
          </form>
        </DisplayDialog>
      )}
    </section>
  );
}

function DisplayDialog({ children, onClose, titleId = 'tv-editor-title' }: { children: React.ReactNode; onClose: () => void; titleId?: string }) {
  return (
    <dialog ref={dialog => { if (dialog && !dialog.open) dialog.showModal(); }}
      aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose(); }}
      className="w-[min(92vw,32rem)] rounded-lg border border-subtle bg-canvas p-5 text-primary backdrop:bg-black/60">
      {children}
    </dialog>
  );
}

function OfficeSalesPreview({ officeId }: { officeId: string }) {
  const [snapshot, setSnapshot] = useState<SalesTvSnapshot | null>(null);
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stopped = false, pending = false;
    async function refresh() {
      if (stopped || pending) return;
      pending = true;
      try {
        const { data, error } = await supabase.rpc('tv_admin_office_sales_preview', { p_office_id: officeId, p_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' });
        if (error) throw error;
        if (!stopped) { setSnapshot(data as SalesTvSnapshot); setLastUpdate(new Date()); setError(null); }
      } catch { if (!stopped) setError('Office preview unavailable. Retrying automatically.'); }
      finally { pending = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [officeId]);
  return <SalesTvView dedicated snapshot={snapshot} lastUpdate={lastUpdate} loadError={error} />;
}
