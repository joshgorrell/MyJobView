import { useEffect, useState } from 'react';
import { Eye, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';

export type Snapshot = { id: string; recipient: string; subject: string; html_body: string; sent_at: string; is_follow_up: boolean };
export default function SentFeedbackEmailViewer({ organizationId, sourceId, sourceType = 'satisfaction', original, snapshotId, onClose }: { organizationId: string; sourceId: string; sourceType?: 'satisfaction' | 'google_review' | 'proposal_check' | 'lost_opportunity' | 'timeline'; snapshotId?: string; original?: Snapshot; onClose: () => void }) {
  const [rows, setRows] = useState<Snapshot[]>([]);
  const [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        let query = supabase.from('feedback_sent_email_snapshots').select('id,recipient,subject,html_body,sent_at,is_follow_up').eq('organization_id', organizationId).eq('source_type',sourceType);
        query = snapshotId ? query.eq('id',snapshotId) : query.eq('source_id',sourceId);
        const result = await query.order('sent_at',{ascending:false});
        if (!current) return;
        if (result.error) { if (!original) throw result.error; setError(true); }
        const records = (result.data || []) as Snapshot[];
        const combined = original && !records.some(row => !row.is_follow_up) ? [...records, original] : records;
        setRows(combined); setSelected(combined[0]?.id || '');
      } catch { if (current) setError(true); }
      finally { if (current) setLoading(false); }
    })();
    return () => { current = false; };
  }, [organizationId, sourceId, sourceType, original, snapshotId]);
  const email = rows.find(row => row.id === selected);
  // Parse inertly and remove navigation, remote resources and active content before rendering.
  const safeHtml = (html: string) => {
    const template = document.createElement('template');
    template.innerHTML = html;
    const doc = template.content;
    doc.querySelectorAll('script,iframe,frame,object,embed,link,meta,base,form,input,button,svg,math,video,audio,source,img,style,template').forEach(node => node.remove());
    doc.querySelectorAll('*').forEach(node => {
      for (const attr of Array.from(node.attributes)) {
        if (/^on/i.test(attr.name) || /^(href|src|srcset|action|formaction|background|ping|poster|xlink:href)$/i.test(attr.name)) node.removeAttribute(attr.name);
        if (attr.name === 'style' && /url\s*\(|@import|\\/i.test(attr.value)) node.removeAttribute('style');
      }
    });
    return '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"></head><body>'+template.innerHTML+'</body></html>';
  };
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3" role="dialog" aria-modal="true" aria-label="Original sent email" onKeyDown={e => { if(e.key==='Escape') onClose(); }}>
    <section className="flex max-h-[90vh] w-full max-w-3xl flex-col gap-3 overflow-auto rounded-xl border border-gray-700 bg-gray-900 p-4">
      <header className="flex items-center justify-between"><h2 className="flex items-center gap-2 font-semibold text-white"><Eye className="h-4 w-4"/>Original sent email</h2><button autoFocus type="button" aria-label="Close sent email" onClick={onClose} className="p-2 text-gray-300"><X className="h-5 w-5"/></button></header>
      {loading ? <p className="text-gray-300">Loading archived email…</p> : error && !email ? <p role="alert" className="text-red-300">Unable to retrieve the email archive.</p> : !email ? <p className="text-gray-300">Original email content is unavailable. Older emails may not have been archived.</p> : <>
        {error && <p role="status" className="text-amber-300">Follow-up archive could not load; saved original is shown.</p>}
        {rows.length > 1 && <select aria-label="Choose sent email" value={selected} onChange={e=>setSelected(e.target.value)} className="rounded border border-gray-600 bg-gray-800 p-2 text-white">{rows.map(row=><option key={row.id} value={row.id}>{row.is_follow_up?'Follow-up':'Original'} · {new Date(row.sent_at).toLocaleString()}</option>)}</select>}
        <div className="space-y-1 break-words text-sm text-gray-300"><p>To: {email.recipient}</p><p>Subject: {email.subject}</p><p>Sent: {new Date(email.sent_at).toLocaleString()}</p><p>Status: {email.id === 'saved-original' ? 'Sent (existing history)' : 'Accepted by email provider'}</p></div>
        <iframe title="Archived email content" sandbox="" referrerPolicy="no-referrer" srcDoc={safeHtml(email.html_body)} className="min-h-[360px] w-full rounded bg-white"/>
        <p className="text-xs text-gray-400">Read-only original content. Images and links are disabled to avoid tracking or accidental customer actions.</p>
      </>}
    </section>
  </div>;
}
