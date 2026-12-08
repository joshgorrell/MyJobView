import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../../lib/supabase';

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
  const [displays, setDisplays] = useState<Display[] | null>(null);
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
        <button type="button" className={primary} disabled={!offices} onClick={() => openEditor()}>Add Display</button>
      </div>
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
                  <td className="p-3"><button type="button" className={button} disabled={!offices} aria-label={`Settings for ${display.display_name}`} onClick={() => openEditor(display)}>Settings</button></td>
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
              <li>Name the display, choose <strong>Sales TV</strong> or <strong>Production TV</strong>, and click <strong>Pair display</strong>. The channel loads automatically.</li>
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
