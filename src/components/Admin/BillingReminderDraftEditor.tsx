import { latestReminderDueDate, type AccountReminderHistory } from '../../lib/billingReminderPreview';
import { composeBillingDraftPreview, draftPreviewBalanceCents, describeDraftPreviewContacts, draftPreviewHoldReasons, invoiceNumberSearchPattern, reminderPortalLink } from '../../lib/billingDraftPreview';
import { formatDateInTimezone } from '../../lib/timezoneUtils';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { BILLING_TEMPLATE_DEFAULTS, validateBillingTemplates, renderBillingTemplatePreview, formatReminderBalance, type BillingTemplate } from '../../lib/billingReminderTemplates';


export function BillingReminderDraftEditor({ organizationId }: { organizationId: string }) {
  return <BillingReminderDraftEditorScoped key={organizationId} organizationId={organizationId}/>;
}

function BillingReminderDraftEditorScoped({ organizationId }: { organizationId: string }) {
  const [contactReadiness,setContactReadiness]=useState<ReturnType<typeof describeDraftPreviewContacts>>(new Map());
  const [templates,setTemplates]=useState<BillingTemplate[]>([]);
  const [days,setDays]=useState(7);
  const [portalInvoiceAvailability, setPortalInvoiceAvailability] = useState<'enabled' | 'disabled' | 'unknown'>('unknown');
  const [heldInvoices, setHeldInvoices] = useState<{id: string; invoice_number: string | null}[]>([]);
  const [invoiceHoldBusy, setInvoiceHoldBusy] = useState(false);
  const [savedPortalLink, setSavedPortalLink] = useState<string | null>(null);
  const [previewDate,setPreviewDate]=useState<string|null>(null);
  const [accountPreview,setAccountPreview]=useState<ReturnType<typeof composeBillingDraftPreview>|null>(null);
  const [reviewOnly, setReviewOnly] = useState(false);
  const [savedRun, setSavedRun] = useState<{
    contact_id: string; invoice_ids: string[]; amount_due: number | string;
    stage_offset: number; as_of: string; outcome: string;
    message: { subject: string; body: string };
    lastConfirmedDate: string | null;
  }[] | null>(null);
  const [showSavedRun, setShowSavedRun] = useState(false);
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
    setHeldInvoices([]);
    setSavedRun(null);
    setSavedPortalLink(null);
    setAccountPreview(null);setPreviewDate(null);setPendingContacts([]);setContactReadiness(new Map());setError('');setPreviewBusy(true);
    try{
      validateBillingTemplates(templates);
      if (!Number.isInteger(days) || days < 1 || days > 365) {
        throw new Error('Enter a minimum interval between 1 and 365 days.');
      }
      const {data:dealer,error:timezoneError}=await supabase.from('organizations').select('timezone').eq('id',organizationId).single();
      if (!isCurrent()) return;
      if(timezoneError||!dealer?.timezone)throw new Error('Dealer timezone unavailable. Cannot calculate reminder stages.');
      const asOf=formatDateInTimezone(new Date().toISOString(),dealer.timezone);
      if(!asOf)throw new Error('Invalid dealer timezone.');

      const { data: portalSettings, error: portalSettingsError } = await supabase.from('company_settings')
        .select('portal_invoices_enabled,portal_url').eq('organization_id', organizationId).maybeSingle();
      if (!isCurrent()) return;
      if (!portalSettingsError && portalSettings?.portal_invoices_enabled === true) {
        setSavedPortalLink(reminderPortalLink(portalSettings.portal_url));
      }
      setPortalInvoiceAvailability(
        portalSettingsError || typeof portalSettings?.portal_invoices_enabled !== 'boolean'
          ? 'unknown'
          : portalSettings.portal_invoices_enabled ? 'enabled' : 'disabled',
      );

      const invoiceNumber = search.trim();
      let exactInvoice: { id: string; invoice_number: string | null } | undefined;
      if (invoiceNumber) {
        const lookup = supabase.from('invoices').select('id,invoice_number').eq('organization_id', organizationId);
        const exactLookup = invoiceNumber.includes('*')
          ? lookup.eq('invoice_number', invoiceNumber)
          : lookup.ilike('invoice_number', invoiceNumberSearchPattern(invoiceNumber));
        const { data: matches, error: lookupError } = await exactLookup.limit(2);
        if (!isCurrent()) return;
        if (lookupError) throw new Error('Unable to look up the invoice number.');
        if ((matches?.length ?? 0) > 1) throw new Error('More than one invoice has this number.');
        exactInvoice = matches?.[0];
      }

      const cutoff = latestReminderDueDate(asOf, templates.map(template => template.offset));
      if (cutoff === null || (invoiceNumber.includes('*') && !exactInvoice)) {
        if (exactInvoice) {
          const { data: hold, error: holdError } = await supabase.from('billing_reminder_invoice_holds')
            .select('invoice_id').eq('organization_id', organizationId).eq('invoice_id', exactInvoice.id).maybeSingle();
          if (!isCurrent()) return;
          if (holdError) throw new Error('Invoice reminder hold could not be verified.');
          if (hold) setHeldInvoices([exactInvoice]);
        }
        setAccountPreview([]);
        setPreviewDate(asOf);
        return;
      }
      let invoiceQuery = supabase.from('invoices')
        .select('id,organization_id,contact_id,invoice_number,due_date,amount_due', { count: 'exact' })
        .eq('organization_id', organizationId)
        .eq('portal_visible', true)
        .in('status', ['submitted', 'sent', 'partial', 'overdue'])
        .gt('amount_due', 0)
        .lte('invoice_date', asOf)
        .lte('due_date', cutoff)
        .is('security_billing_cycle_id', null)
        .not('contact_id', 'is', null);
      if (exactInvoice) {
        invoiceQuery = invoiceQuery.eq('id', exactInvoice.id);
      } else if (invoiceNumber) {
        invoiceQuery = invoiceQuery.ilike('invoice_number', invoiceNumberSearchPattern(invoiceNumber, true));
      }
      const { data, error, count } = await invoiceQuery.order('id').limit(101);
      if (!isCurrent()) return;
      if(error)throw error;
      if (count === null || count !== (data ?? []).length || count > 100) {
        throw new Error('Preview is incomplete or exceeds 100 invoices. Enter more of the invoice number.');
      }

      const matchingInvoices = data ?? [];
      const holdCandidates = exactInvoice ? [exactInvoice] : matchingInvoices;
      const heldInvoiceIds = new Set<string>();
      if (holdCandidates.length) {
        const { data: holds, count: holdCount, error: holdError } = await supabase
          .from('billing_reminder_invoice_holds')
          .select('invoice_id', { count: 'exact' })
          .eq('organization_id', organizationId)
          .in('invoice_id', holdCandidates.map(invoice => invoice.id));
        if (!isCurrent()) return;
        if (holdError || !Array.isArray(holds) || holdCount !== holds.length) {
          throw new Error('Invoice reminder holds could not be verified. Cannot preview accounts.');
        }
        for (const hold of holds) heldInvoiceIds.add(hold.invoice_id);
      }
      const previewInvoices = matchingInvoices.filter(invoice => !heldInvoiceIds.has(invoice.id));
      const contacts=[...new Set(previewInvoices.map(i=>i.contact_id).filter((id):id is string=>Boolean(id)))];
      const history: AccountReminderHistory[] = [];
      if(contacts.length){
        const { data: readiness, count: readinessCount, error: readinessError } = await supabase.rpc(
          'billing_reminder_account_preview',
          { p_organization_id: organizationId, p_contact_ids: contacts },
          { count: 'exact' },
        );
        if (!isCurrent()) return;
        if (readinessError || !Array.isArray(readiness) || readinessCount !== readiness.length) {
          throw new Error('Account reminder information unavailable. Cannot preview accounts.');
        }
        const accounts = describeDraftPreviewContacts(organizationId, contacts, readiness);
        for (const account of readiness) {
          // An absent confirmation leaves history unknown for this account.
          if (account.last_confirmed_sent_at === null) continue;
          if (typeof account.last_confirmed_sent_at !== 'string') throw new Error('Invalid reminder history.');
          const sentDate = formatDateInTimezone(account.last_confirmed_sent_at, dealer.timezone);
          if (!sentDate) throw new Error('Invalid reminder history.');
          history.push({ organizationId, contactId: account.contact_id, lastSentDate: sentDate });
        }
        setContactReadiness(accounts);
        setPausedContacts(new Set(readiness.filter(account => account.account_paused).map(account => account.contact_id)));
        setPendingContacts(readiness.filter(account => account.pending_payment).map(account => account.contact_id));
      }
      const invoiceIds = previewInvoices.map(invoice => invoice.id);
      const priorStages = new Map<string, number>();
      if (invoiceIds.length) {
        const { data: stages, count: stageCount, error: stageError } = await supabase.rpc(
          'billing_reminder_invoice_stages',
          { p_organization_id: organizationId, p_invoice_ids: invoiceIds },
          { count: 'exact' },
        );
        if (!isCurrent()) return;
        if (stageError || !Array.isArray(stages) || stageCount !== stages.length) {
          throw new Error('Invoice reminder stages unavailable. Cannot preview accounts.');
        }
        const expectedInvoices = new Set(invoiceIds);
        for (const stage of stages) {
          if (!expectedInvoices.has(stage.invoice_id) || priorStages.has(stage.invoice_id)
            || !Number.isInteger(stage.last_stage_offset) || Math.abs(stage.last_stage_offset) > 365) {
            throw new Error('Invalid invoice reminder history.');
          }
          priorStages.set(stage.invoice_id, stage.last_stage_offset);
        }
      }
      const { data: savedAccounts, count: savedCount, error: savedError } = await supabase.rpc(
        'billing_reminder_message_dry_run',
        { p_organization_id: organizationId, p_invoice_ids: matchingInvoices.map(invoice => invoice.id) },
        { count: 'exact' },
      );
      if (!isCurrent()) return;
      if (!savedError && Array.isArray(savedAccounts) && savedCount === savedAccounts.length) {
        const requested = new Set(matchingInvoices.map(invoice => invoice.id));
        try {
          if (savedAccounts.every(account => Array.isArray(account.invoice_ids) && account.invoice_ids.length > 0
            && account.invoice_ids.every((id: string) => requested.has(id))
            && draftPreviewBalanceCents(account.amount_due) > 0
            && ['internal-review', 'cadence-hold', 'history-unavailable', 'timing-clear'].includes(account.outcome))) {
            const confirmedDates = new Map(history.map(entry => [entry.contactId, entry.lastSentDate]));
            setSavedRun(savedAccounts.map(account => ({
              ...account,
              lastConfirmedDate: confirmedDates.get(account.contact_id) ?? null,
              message: renderBillingTemplatePreview(
                { offset: account.stage_offset, subject: account.template_subject, body: account.template_body },
                'Sample Customer',
                draftPreviewBalanceCents(account.amount_due),
              ),
            })));
          }
        } catch {
          setSavedRun(null);
        }
      }

      setHeldInvoices(holdCandidates.filter(invoice => heldInvoiceIds.has(invoice.id)));
      setPreviewDate(asOf);
      setAccountPreview(composeBillingDraftPreview({organizationId,minimumDays:days,templates},previewInvoices.filter(i=>i.contact_id).map(i=>({id:i.id,organizationId:i.organization_id,contactId:i.contact_id,invoiceNumber:i.invoice_number,dueDate:i.due_date,balanceCents:draftPreviewBalanceCents(i.amount_due),eligible:true,lastReminderOffset:priorStages.get(i.id) ?? null})),history,asOf));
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
  function invalidateDraftPreview() {
    previewRequest.current++;
    setAccountPreview(null);
    setPreview(null);
    setPreviewBusy(Boolean(previewInvoiceNumber.trim()));
    setError('');
    setMessage('');
  }

  const edit = (index: number, patch: Partial<BillingTemplate>) => {
    invalidateDraftPreview();
    setTemplates(old => old.map((template, i) => i === index ? {...template, ...patch} : template));
  };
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

  async function updateInvoiceHold(invoiceId: string, held: boolean) {
    if (invoiceHoldBusy || pauseUpdate || previewBusy) return;
    setInvoiceHoldBusy(true);
    setPauseFeedback(null);
    try {
      const holds = supabase.from('billing_reminder_invoice_holds');
      const { error: writeError } = held
        ? await holds.upsert({ invoice_id: invoiceId, organization_id: organizationId }, {
          onConflict: 'invoice_id', ignoreDuplicates: true,
        })
        : await holds.delete().eq('organization_id', organizationId).eq('invoice_id', invoiceId);
      if (writeError) throw writeError;

      const { data, error: readError } = await supabase.from('billing_reminder_invoice_holds')
        .select('invoice_id').eq('organization_id', organizationId).eq('invoice_id', invoiceId).maybeSingle();
      if (readError || Boolean(data) !== held) throw new Error('Invoice hold change could not be confirmed.');
      await previewAccounts(previewInvoiceNumber);
      setPauseFeedback({ message: held ? 'Invoice reminder hold saved.' : 'Invoice reminder hold lifted.', error: false });
    } catch {
      await previewAccounts(previewInvoiceNumber);
      setPauseFeedback({ message: 'Could not confirm the invoice hold change. Check the refreshed preview before retrying.', error: true });
    } finally {
      setInvoiceHoldBusy(false);
    }
  }

  const reviewCount = accountPreview?.filter(account => account.requiresInternalReview).length ?? 0;
  const canFilterReview = !previewInvoiceNumber.trim();
  const visibleAccounts = reviewOnly && canFilterReview
    ? accountPreview?.filter(account => account.requiresInternalReview)
    : accountPreview;

  return <section className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6 space-y-4">
    <h3 className="text-lg font-semibold text-gray-900">Billing reminder timeline</h3>
    <p className="text-sm text-gray-600">Draft only — no automatic emails are active. Negative days are before the invoice due date.</p>
    {error&&<p role="alert" className="text-red-700">{error}</p>}
    {loading&&<p>Loading reminder settings…</p>}
    {loaded&&<fieldset disabled={saving || pauseUpdate !== null || invoiceHoldBusy} className="space-y-4">
      <label className="block text-sm font-medium">Minimum days between account reminders<input type="number" min={1} max={365} value={days} onChange={e=>{invalidateDraftPreview();setDays(Number(e.target.value));}} className="block border rounded p-2 w-28"/></label>
      <p className="text-sm text-gray-600">Variables: {'{{customer_name}}'} and {'{{reminder_balance}}'}</p>
      {templates.map((t,i)=><div key={i} className="border rounded-lg p-3 space-y-2">
        <label className="block text-sm">Days relative to due date<input type="number" min={-365} max={365} value={t.offset} onChange={e=>edit(i,{offset:Number(e.target.value)})} className="block border rounded p-2 w-28"/></label>
        <label className="block text-sm">Subject<input value={t.subject} maxLength={160} onChange={e=>edit(i,{subject:e.target.value})} className="block border rounded p-2 w-full"/></label>
        <label className="block text-sm">Message<textarea value={t.body} maxLength={10000} onChange={e=>edit(i,{body:e.target.value})} className="block border rounded p-2 w-full" rows={4}/></label>
        <button type="button" className="text-blue-700 mr-4" onClick={()=>{try{setPreview(renderBillingTemplatePreview(t,'Sample Customer',250000));setError('');}catch(e){setError(e instanceof Error?e.message:'Invalid template');setPreview(null);}}}>Preview example</button>
        <button type="button" className="text-red-700" onClick={()=>{invalidateDraftPreview();setTemplates(old=>old.filter((_,j)=>j!==i));}}>Remove stage</button>
      </div>)}
      <button type="button" disabled={templates.length >= 32 || (templates[templates.length - 1]?.offset ?? -1) >= 365} className="text-blue-700" onClick={()=>{invalidateDraftPreview();setTemplates(old=>[...old,{offset:Math.min(365,(old[old.length - 1]?.offset??-1)+7),subject:'Payment reminder',body:'Hello {{customer_name}}, please review your outstanding invoices.'}]);}}>Add stage</button>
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
      {accountPreview && heldInvoices.length > 0 && <section aria-label="Invoices on reminder hold" className="rounded border p-3">
        <p className="text-sm font-medium">Invoices on reminder hold ({heldInvoices.length})</p>
        <ul className="mt-2 space-y-2 text-sm">
          {heldInvoices.map(invoice => <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>{invoice.invoice_number ? `Invoice ${invoice.invoice_number}` : 'Invoice number unavailable'}</span>
            <button type="button" className="rounded border px-2 py-1 text-blue-700" onClick={() => void updateInvoiceHold(invoice.id, false)}>
              Lift reminder hold
            </button>
          </li>)}
        </ul>
      </section>}
      {accountPreview && <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={showSavedRun} onChange={event => setShowSavedRun(event.target.checked)} />
        Use saved rules
      </label>}
      {accountPreview && showSavedRun && <section aria-label="Saved reminder dry run" className="rounded border p-3 text-sm">
        {savedRun === null ? <p>Saved-rule results are unavailable for this preview.</p>
          : savedRun.length === 0 ? <p>No accounts matched the saved rules.</p>
          : <ul className="space-y-2">{savedRun.map(account => <li key={account.contact_id}>
            {account.invoice_ids.length} invoice(s) · {formatReminderBalance(draftPreviewBalanceCents(account.amount_due))}
            {' · '}Stage {account.stage_offset} · {account.as_of} · {
              account.outcome === 'internal-review' ? 'Staff review required'
                : account.outcome === 'cadence-hold' ? 'Minimum interval has not elapsed'
                : account.outcome === 'history-unavailable' ? 'Reminder history unavailable'
                : 'Timing checks passed'
            }
            {account.lastConfirmedDate && <p className="text-gray-600">
              Last confirmed reminder on <time dateTime={account.lastConfirmedDate}>{account.lastConfirmedDate}</time>
            </p>}
            <details className="mt-1">
              <summary className="cursor-pointer">Preview saved message</summary>
              <p className="font-medium">{account.message.subject}</p>
              <p className="whitespace-pre-wrap">{account.message.body}</p>
              {savedPortalLink
                ? <a className="text-blue-700 underline" href={savedPortalLink} target="_blank" rel="noopener noreferrer">View and pay invoices in the customer portal</a>
                : <p className="text-amber-900">Customer portal payment link unavailable.</p>}
            </details>
          </li>)}</ul>}
      </section>}
      {!showSavedRun && accountPreview?.length === 0 && <p role="status" className="text-sm text-gray-600">No eligible invoices match this preview.</p>}
      {!showSavedRun && accountPreview && accountPreview.length > 0 && <div className="rounded border p-3 space-y-2">
        {portalInvoiceAvailability !== 'enabled' && <p role="status" className="text-sm text-amber-900">
          {portalInvoiceAvailability === 'disabled'
            ? 'Customer portal invoices are turned off for this dealer.'
            : 'Customer portal invoice availability could not be verified.'}
        </p>}
        <p className="font-medium">Illustrative candidates: {accountPreview.length} accounts · as of {previewDate}</p>
        <p className="text-sm text-gray-600">All candidates are held. Pending payment records are flagged when available; absence of a record does not prove settlement. Confirmed invoice stages are skipped. Payment settlement and disputes are still unverified. Results are not payable statements or a delivery queue. Run again after editing settings.</p>
        {canFilterReview && <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={reviewOnly} onChange={event => setReviewOnly(event.target.checked)} />
          Internal review only ({reviewCount})
        </label>}
        {visibleAccounts?.length === 0 && <p role="status" className="text-sm text-gray-600">No accounts require internal review in this preview.</p>}
        {visibleAccounts?.map(a => {
          const paused = pausedContacts.has(a.contactId);
          const contact = contactReadiness.get(a.contactId);
          return <details open={previewInvoiceNumber.trim() ? true : undefined} key={a.contactId} className="border-t py-2 text-sm">
            <summary className="cursor-pointer">{a.invoices.length} invoice(s) · {formatReminderBalance(a.balanceCents)} · Stage {a.stage} · {paused ? 'Account paused' : 'Held'}{a.requiresInternalReview && ' · Internal review required'}</summary>
            <ul className="list-disc pl-5 mt-2 text-amber-900">
              {a.lastConfirmedReminderDate && <li>Last confirmed reminder on <time dateTime={a.lastConfirmedReminderDate}>{a.lastConfirmedReminderDate}</time> (dealer local date).</li>}
              {a.cadenceHoldUntil && <li>Minimum interval ends on <time dateTime={a.cadenceHoldUntil}>{a.cadenceHoldUntil}</time> (dealer local date).</li>}
              {a.requiresInternalReview && <li>Billing staff review is required at day 60 or later.</li>}
              {paused && <li>Reminders are paused for all invoices on this account.</li>}
              {draftPreviewHoldReasons(contact, pendingContacts.includes(a.contactId), a.reason).map(reason => <li key={reason}>{reason}</li>)}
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
                <span>Preview stage {invoice.stage}</span>
                {invoice.lastReminderOffset !== null && <span>Last confirmed stage {invoice.lastReminderOffset}</span>}
                <span>{formatReminderBalance(invoice.balanceCents)}</span>
                <button type="button" className="rounded border px-2 py-1 text-blue-700" onClick={() => void updateInvoiceHold(invoice.id, true)}>
                  Hold invoice reminders
                </button>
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
