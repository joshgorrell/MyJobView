import { latestReminderDueDate } from '../../lib/billingReminderPreview';
import { composeBillingDraftPreview, draftPreviewBalanceCents, describeDraftPreviewContacts, draftPreviewHoldReasons, invoiceNumberSearchPattern } from '../../lib/billingDraftPreview';
import { formatDateInTimezone } from '../../lib/timezoneUtils';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { BILLING_TEMPLATE_DEFAULTS, validateBillingTemplates, renderBillingTemplatePreview, type BillingTemplate } from '../../lib/billingReminderTemplates';

const previewMoney = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function BillingReminderDraftEditor({ organizationId }: { organizationId: string }) {
  return <BillingReminderDraftEditorScoped key={organizationId} organizationId={organizationId}/>;
}

function BillingReminderDraftEditorScoped({ organizationId }: { organizationId: string }) {
  const [contactReadiness,setContactReadiness]=useState<ReturnType<typeof describeDraftPreviewContacts>>(new Map());
  const [templates,setTemplates]=useState<BillingTemplate[]>([]);
  const [days,setDays]=useState(7);
  const [previewDate,setPreviewDate]=useState<string|null>(null);
  const [accountPreview,setAccountPreview]=useState<ReturnType<typeof composeBillingDraftPreview>|null>(null);
  const [previewBusy,setPreviewBusy]=useState(false);
  const [previewInvoiceNumber, setPreviewInvoiceNumber] = useState('');
  const [pendingContacts,setPendingContacts]=useState<string[]>([]);
  const [pausedContacts, setPausedContacts] = useState<Set<string>>(new Set());
  const [pauseUpdate, setPauseUpdate] = useState<string | null>(null);
  const [pauseFeedback, setPauseFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const previewRequest = useRef(0);
  const previewAccounts = useCallback(async (search: string) => {
    const request = ++previewRequest.current;
    const isCurrent = () => request === previewRequest.current;
    setAccountPreview(null);setPreviewDate(null);setPendingContacts([]);setContactReadiness(new Map());setError('');setPreviewBusy(true);
    try{
      validateBillingTemplates(templates);
      const {data:dealer,error:timezoneError}=await supabase.from('organizations').select('timezone').eq('id',organizationId).single();
      if (!isCurrent()) return;
      if(timezoneError||!dealer?.timezone)throw new Error('Dealer timezone unavailable. Cannot calculate reminder stages.');
      const asOf=formatDateInTimezone(new Date().toISOString(),dealer.timezone);
      if(!asOf)throw new Error('Invalid dealer timezone.');

      const cutoff = latestReminderDueDate(asOf, templates.map(template => template.offset));
      if (cutoff === null) {
        setAccountPreview(composeBillingDraftPreview({ organizationId, minimumDays: days, templates }, [], [], asOf));
        setPreviewDate(asOf);
        return;
      }
      let invoiceQuery = supabase.from('invoices')
        .select('id,organization_id,contact_id,invoice_number,due_date,amount_due', { count: 'exact' })
        .eq('organization_id', organizationId)
        .eq('portal_visible', true)
        .in('status', ['submitted', 'sent', 'partial', 'overdue'])
        .gt('amount_due', 0)
        .lte('due_date', cutoff)
        .is('security_billing_cycle_id', null)
        .not('contact_id', 'is', null);

      const invoiceNumber = search.trim();
      if (invoiceNumber) {
        const lookup = supabase.from('invoices').select('id').eq('organization_id', organizationId);
        const exactLookup = invoiceNumber.includes('*')
          ? lookup.eq('invoice_number', invoiceNumber)
          : lookup.ilike('invoice_number', invoiceNumberSearchPattern(invoiceNumber));
        const { data: matches, error: lookupError } = await exactLookup.limit(2);
        if (!isCurrent()) return;
        if (lookupError) throw new Error('Unable to look up the invoice number.');
        if ((matches?.length ?? 0) > 1) throw new Error('More than one invoice has this number.');
        if (matches?.length === 1) {
          invoiceQuery = invoiceQuery.eq('id', matches[0].id);
        } else if (invoiceNumber.includes('*')) {
          setAccountPreview([]);
          setPreviewDate(asOf);
          return;
        } else {
          invoiceQuery = invoiceQuery.ilike('invoice_number', invoiceNumberSearchPattern(invoiceNumber, true));
        }
      }
      const { data, error, count } = await invoiceQuery.order('id').limit(101);
      if (!isCurrent()) return;
      if(error)throw error;
      if (count === null || count !== (data ?? []).length || count > 100) {
        throw new Error('Preview is incomplete or exceeds 100 invoices. Enter more of the invoice number.');
      }

      const contacts=[...new Set((data??[]).map(i=>i.contact_id).filter((id):id is string=>Boolean(id)))];
      if(contacts.length){
        const {data:contactRows,error:contactError}=await supabase.from('contacts').select('id,organization_id,email').eq('organization_id',organizationId).in('id',contacts);
        if (!isCurrent()) return;
        if(contactError)throw new Error('Contact information unavailable. Cannot preview accounts.');
        setContactReadiness(describeDraftPreviewContacts(organizationId,contacts,contactRows??[]));
        const {data:pending,error:pendingError,count:pendingCount}=await supabase.from('pending_payments')
          .select('contact_id',{count:'exact'}).eq('organization_id',organizationId).eq('payment_type','invoice')
          .eq('status','awaiting_payment').in('contact_id',contacts).limit(1001);
        if (!isCurrent()) return;
        if(pendingError||pendingCount===null||pendingCount!==(pending??[]).length||pendingCount>1000)throw new Error('Pending payment information unavailable. Cannot preview accounts.');
        setPendingContacts([...new Set((pending??[]).map(p=>p.contact_id).filter((id):id is string=>Boolean(id)))]);
        const { data: pauses, count: pauseCount, error: pauseError } = await supabase
          .from('billing_reminder_account_pauses')
          .select('contact_id', { count: 'exact' })
          .eq('organization_id', organizationId)
          .in('contact_id', contacts);
        if (!isCurrent()) return;
        if (pauseError || !pauses || pauseCount !== pauses.length) {
          throw new Error('Account pause settings unavailable. Cannot preview accounts.');
        }
        setPausedContacts(new Set(pauses.map(pause => pause.contact_id)));
      }
      setPreviewDate(asOf);
      setAccountPreview(composeBillingDraftPreview({organizationId,minimumDays:days,templates},(data??[]).filter(i=>i.contact_id).map(i=>({id:i.id,organizationId:i.organization_id,contactId:i.contact_id,invoiceNumber:i.invoice_number,dueDate:i.due_date,balanceCents:draftPreviewBalanceCents(i.amount_due),eligible:true,lastReminderOffset:null})),[],asOf));
    } catch (e) {
      if (isCurrent()) setError(e instanceof Error ? e.message : 'Unable to preview invoices.');
    } finally {
      if (isCurrent()) setPreviewBusy(false);
    }
  }, [organizationId, days, templates]);

  useEffect(() => {
    if (!previewInvoiceNumber.trim()) {
      setPreviewBusy(false);
      return () => { previewRequest.current++; };
    }
    const timer = window.setTimeout(() => void previewAccounts(previewInvoiceNumber), 250);
    return () => {
      window.clearTimeout(timer);
      previewRequest.current++;
    };
  }, [previewInvoiceNumber, previewAccounts]);
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [loaded,setLoaded]=useState(false);
  const [preview,setPreview]=useState<{subject:string;body:string}|null>(null);
  useEffect(()=>{
    let active=true;
    setLoading(true); setLoaded(false); setError('');
    void (async()=>{
      try {
        const {data,error}=await supabase.from('billing_reminder_drafts').select('minimum_days,templates').eq('organization_id',organizationId).maybeSingle();
        if(error) throw error;
        const next=data ? data.templates as BillingTemplate[] : BILLING_TEMPLATE_DEFAULTS.map(t=>({...t}));
        validateBillingTemplates(next);
        if(active){setTemplates(next);setDays(data?.minimum_days ?? 7);setLoaded(true);}
      } catch {if(active)setError('Unable to load billing reminder drafts.');}
      finally {if(active)setLoading(false);}
    })();
    return ()=>{active=false;};
  },[organizationId]);
  const edit=(index:number,patch:Partial<BillingTemplate>)=>{setTemplates(old=>old.map((t,i)=>i===index?{...t,...patch}:t));setPreview(null);setAccountPreview(null);setMessage('');};
  async function save(){
    if(!loaded || saving)return;
    setError('');setMessage('');
    try{
      validateBillingTemplates(templates);
      if(!Number.isInteger(days)||days<1||days>365)throw new Error('Enter a minimum interval between 1 and 365 days.');
      setSaving(true);
      const {error}=await supabase.from('billing_reminder_drafts').upsert({organization_id:organizationId,minimum_days:days,templates,updated_at:new Date().toISOString()},{onConflict:'organization_id'});
      if(error)throw new Error('Could not save billing reminder drafts.');
      setMessage('Draft saved. No emails will be sent.');
    }catch(e){setError(e instanceof Error?e.message:'Unable to save draft.');}
    finally{setSaving(false);}
  }
  async function updateAccountPause(contactId: string, paused: boolean) {
    if (pauseUpdate || previewBusy) return;
    setPauseUpdate(contactId);
    setPauseFeedback(null);
    try {
      const pauses = supabase.from('billing_reminder_account_pauses');
      const { error: writeError } = paused
        ? await pauses.upsert({ organization_id: organizationId, contact_id: contactId }, {
          onConflict: 'organization_id,contact_id',
          ignoreDuplicates: true,
        })
        : await pauses.delete().eq('organization_id', organizationId).eq('contact_id', contactId);
      if (writeError) throw writeError;

      const { data, error: readError } = await supabase.from('billing_reminder_account_pauses').select('contact_id')
        .eq('organization_id', organizationId).eq('contact_id', contactId).maybeSingle();
      if (readError || Boolean(data) !== paused) throw new Error('Pause setting could not be confirmed.');

      setPausedContacts(previous => {
        const next = new Set(previous);
        if (paused) next.add(contactId);
        else next.delete(contactId);
        return next;
      });
      setPauseFeedback({
        message: paused ? 'Reminders paused for this account.' : 'Account pause removed. Automatic emails are still off.',
        error: false,
      });
    } catch {
      await previewAccounts(previewInvoiceNumber);
      setPauseFeedback({ message: 'Could not confirm the account pause change. Check the refreshed preview before retrying.', error: true });
    } finally {
      setPauseUpdate(null);
    }
  }

  return <section className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6 space-y-4">
    <h3 className="text-lg font-semibold text-gray-900">Billing reminder timeline</h3>
    <p className="text-sm text-gray-600">Draft only — no automatic emails are active. Negative days are before the invoice due date.</p>
    {error&&<p role="alert" className="text-red-700">{error}</p>}
    {loading&&<p>Loading reminder settings…</p>}
    {loaded&&<fieldset disabled={saving || pauseUpdate !== null} className="space-y-4">
      <label className="block text-sm font-medium">Minimum days between account reminders<input type="number" min={1} max={365} value={days} onChange={e=>{setDays(Number(e.target.value));setAccountPreview(null);setMessage('');}} className="block border rounded p-2 w-28"/></label>
      <p className="text-sm text-gray-600">Variables: {'{{customer_name}}'} and {'{{reminder_balance}}'}</p>
      {templates.map((t,i)=><div key={i} className="border rounded-lg p-3 space-y-2">
        <label className="block text-sm">Days relative to due date<input type="number" min={-365} max={365} value={t.offset} onChange={e=>edit(i,{offset:Number(e.target.value)})} className="block border rounded p-2 w-28"/></label>
        <label className="block text-sm">Subject<input value={t.subject} maxLength={160} onChange={e=>edit(i,{subject:e.target.value})} className="block border rounded p-2 w-full"/></label>
        <label className="block text-sm">Message<textarea value={t.body} maxLength={10000} onChange={e=>edit(i,{body:e.target.value})} className="block border rounded p-2 w-full" rows={4}/></label>
        <button type="button" className="text-blue-700 mr-4" onClick={()=>{try{setPreview(renderBillingTemplatePreview(t,'Sample Customer',250000));setError('');}catch(e){setError(e instanceof Error?e.message:'Invalid template');setPreview(null);}}}>Preview example</button>
        <button type="button" className="text-red-700" onClick={()=>{setTemplates(old=>old.filter((_,j)=>j!==i));setPreview(null);setAccountPreview(null);setMessage('');}}>Remove stage</button>
      </div>)}
      <button type="button" disabled={templates.length>=32} className="text-blue-700" onClick={()=>{setTemplates(old=>[...old,{offset:Math.min(365,(old[old.length - 1]?.offset??-1)+7),subject:'Payment reminder',body:'Hello {{customer_name}}, please review your outstanding invoices.'}]);setAccountPreview(null);setMessage('');}}>Add stage</button>
      {preview&&<div className="bg-gray-50 rounded p-3"><strong>{preview.subject}</strong><p className="whitespace-pre-wrap">{preview.body}</p></div>}
      <button type="button" onClick={()=>void save()} className="block bg-blue-600 text-white rounded px-4 py-2">{saving?'Saving…':'Save reminder draft'}</button>
      <label className="block text-sm font-medium">
        Search invoices by number
        <input
          type="text"
          value={previewInvoiceNumber}
          onChange={event => {
            previewRequest.current++;
            setPreviewBusy(Boolean(event.target.value.trim()));
            setPreviewInvoiceNumber(event.target.value);
            setAccountPreview(null);
            setPauseFeedback(null);
            setError('');
          }}
          className="block border rounded p-2 w-full sm:w-72"
        />
      </label>
      <p className="text-sm text-gray-600">Type part of a number to filter eligible invoices, or paste a full invoice number.</p>
      {!previewInvoiceNumber.trim() && <button type="button" disabled={previewBusy} onClick={() => { setPauseFeedback(null); void previewAccounts(''); }} className="block border rounded px-4 py-2">Preview all invoice candidates</button>}
      {previewBusy && <p role="status" className="text-sm text-gray-600">Loading invoice preview…</p>}
      {accountPreview?.length === 0 && <p role="status" className="text-sm text-gray-600">No eligible invoices match this preview.</p>}
      {accountPreview && accountPreview.length > 0 && <div className="rounded border p-3 space-y-2">
        <p className="font-medium">Illustrative candidates: {accountPreview.length} accounts · as of {previewDate}</p>
        <p className="text-sm text-gray-600">All candidates are held. Pending payment records are flagged when available; absence of a record does not prove settlement. Payment settlement, disputes, prior reminders are not yet verified. Results are not payable statements or a delivery queue. Run again after editing settings.</p>
        {accountPreview.map(a => {
          const paused = pausedContacts.has(a.contactId);
          const contact = contactReadiness.get(a.contactId);
          return <details open={previewInvoiceNumber.trim() ? true : undefined} key={a.contactId} className="border-t py-2 text-sm">
            <summary className="cursor-pointer">{a.invoices.length} invoice(s) · {previewMoney.format(a.balanceCents / 100)} · Stage {a.stage} · {paused ? 'Account paused' : 'Held'}</summary>
            <ul className="list-disc pl-5 mt-2 text-amber-900">
              {paused && <li>Reminders are paused for all invoices on this account.</li>}
              {draftPreviewHoldReasons(contact,pendingContacts.includes(a.contactId)).map(reason => <li key={reason}>{reason}</li>)}
            </ul>
            {contact && contact !== 'contact-unavailable' && <button
              type="button"
              className="mt-3 rounded border px-3 py-1.5 text-blue-700 disabled:opacity-60"
              onClick={() => void updateAccountPause(a.contactId, !paused)}
            >
              {pauseUpdate === a.contactId ? 'Saving…' : paused ? 'Resume account reminders' : 'Pause account reminders'}
            </button>}
            <ul aria-label="Invoices included in this preview" className="my-3 space-y-2">
              {a.invoices.map(invoice => <li key={invoice.id} className="flex flex-wrap justify-between gap-x-3 gap-y-1 border-b pb-2">
                <span>{invoice.invoiceNumber ? `Invoice ${invoice.invoiceNumber}` : 'Invoice number unavailable'}</span>
                <span>Due {invoice.dueDate}</span>
                <span>{previewMoney.format(invoice.balanceCents / 100)}</span>
              </li>)}
            </ul>
            <div className="bg-gray-50 rounded p-3 mt-2"><p className="text-xs font-semibold text-gray-500">Illustrative message (not sent)</p><strong>{a.messagePreview.subject}</strong><p className="whitespace-pre-wrap">{a.messagePreview.body}</p></div>
          </details>;
        })}
      </div>}
      {pauseFeedback && <p role={pauseFeedback.error ? 'alert' : 'status'} className={pauseFeedback.error ? 'text-red-700' : 'text-green-700'}>{pauseFeedback.message}</p>}
      {message&&<p role="status" className="text-green-700">{message}</p>}
    </fieldset>}
  </section>;
}
