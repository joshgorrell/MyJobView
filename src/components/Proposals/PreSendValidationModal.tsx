import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { EmailProposalModal } from './EmailProposalModal';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { loadProposalDocument, downloadProposalDocument } from '../../lib/proposalDocument';
import { X, AlertCircle, Loader2, Copy, Mail, Printer, Eye, CalendarDays, Layers, Monitor, Send } from 'lucide-react';
import { checkProposalReadiness, markAllSectionsReviewed, type ValidationSection } from '../../lib/proposalValidation';

const PortalProposalDetail = lazy(() => import('../Portal/PortalProposalDetail').then(m => ({ default: m.PortalProposalDetail })));

const previewFields = [["show_line_item_description","Show item descriptions","showDescription",true],["show_model_number","Show model numbers","showModelNumber",false],["show_quantity","Show quantities","showQuantity",true],["show_unit_price","Show unit prices","showUnitPrice",true],["show_line_item_total","Show line totals","showLinePrice",true],["show_area_subtotals","Show room subtotals","showAreaTotals",true],["show_tax_breakdown","Show sales tax","showSalesTax",true],["show_contract_terms","Show contract terms","showContractPage",true],["show_payment_schedule","Show payment schedule","showDepositPage",true],["show_area_descriptions","Show room descriptions","showRoomScope",true],["show_notes","Show proposal notes","showProposalNotes",true],["show_deposit_amount","Show deposit amount","showDeposit",true],["show_sku","Show SKU","showSKU",true],["show_manufacturer","Show manufacturer","showManufacturer",true],["show_item_color","Show item color","showColor",false],["show_installed_price","Show installed price","showInstalledPrice",true],["show_labor_total","Show labor total","showLaborPerLine",true],["show_labor_separate_from_parts","Separate parts and labor","separatePartsLabor",false],["show_scope_of_work","Show scope of work","showScopeOfWorkPage",true],["show_product_images","Show product images","showProductImages",true],["include_cover_page","Include print cover page","includeCoverPage",true]] as const;

interface PreSendValidationModalProps {
  previewOnly?: boolean;
  reportDraft?: {
    templateId: string;
    templateName?: string;
    displayOptions: Record<string, boolean>;
    includePromisePage: boolean;
    coverPageImage?: string;
  };
  presentationLocked?: boolean;
  statusLabel?: string;
  initialPreviewMode?: 'portal' | 'print';
  onPresentationSaved?: () => void;
  proposalId: string;
  proposalNumber: string;
  customerName?: string;
  contactEmail?: string;
  proposalTitle?: string;
  organizationId?: string;
  onClose: () => void;
  onSend: (approvalWindow: number, visibleInPortal: boolean) => Promise<void>;
  initialPortalVisibility?: boolean;
  onEmailProposal?: () => void;
  onCopyLink?: () => void;
  copyingLink?: boolean;
  canCopyLink?: boolean;
  allowSubmission?: boolean;
  alreadySubmitted?: boolean;
  onNavigateToSettings: (section: ValidationSection['name']) => void;
}


export function PreSendValidationModal({
  previewOnly = false,
  reportDraft,
  presentationLocked = false,
  statusLabel,
  initialPreviewMode = 'portal',
  onPresentationSaved,
  proposalId,
  proposalNumber,
  customerName,
  contactEmail = '',
  proposalTitle,
  organizationId,
  onClose,
  onSend,
  initialPortalVisibility = true,
  onEmailProposal,
  onCopyLink,
  copyingLink = false,
  canCopyLink = false,
  allowSubmission = true,
  alreadySubmitted = false,
  onNavigateToSettings,
}: PreSendValidationModalProps) {
  const { profile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [templates, setTemplates] = useState<Array<{ id: string; name: string; is_default: boolean; is_personal: boolean; created_by: string } & Record<string, unknown>>>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [includePromisePage, setIncludePromisePage] = useState(true);
  const [mode, setMode] = useState<'portal' | 'print'>(reportDraft ? 'print' : initialPreviewMode);
  const printFrame = useRef<HTMLIFrameElement>(null);
  const [previewRetry, setPreviewRetry] = useState(0);
  const [saved, setSaved] = useState<{templateId: string; promise: boolean; overrides: Record<string, boolean>}>();
  const [previewing, setPreviewing] = useState(false);
  const [previewTab, setPreviewTab] = useState<Window | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [printReady, setPrintReady] = useState(false);
  const [previewEmailOpen, setPreviewEmailOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [templateOverrides, setTemplateOverrides] = useState<Record<string, boolean>>({});
  const [copyName, setCopyName] = useState('');
  const [savingCopy, setSavingCopy] = useState(false);
  const hasOverrides = Object.keys(templateOverrides).length > 0;
  const baseTemplate = templates.find(t => selectedTemplateId ? t.id === selectedTemplateId : t.is_default && !t.is_personal);
  const displayOverrides = Object.fromEntries(previewFields.filter(([field]) => field in templateOverrides).map(([field,,option]) => [option, templateOverrides[field]]));
  const [validationData, setValidationData] = useState<any>(null);
  const [approvalWindow, setApprovalWindow] = useState<number | null>(null);
  const [templatesLoaded, setTemplatesLoaded] = useState(false);
  const [visibleInPortal, setVisibleInPortal] = useState(initialPortalVisibility);
  const [sending, setSending] = useState(false);
  const [linkActivated, setLinkActivated] = useState(alreadySubmitted);
  const [submissionError, setSubmissionError] = useState('');


  useEffect(() => {
    if (previewOnly) setLoading(false);
    else void loadAndAutoConfirm();
    if (!reportDraft) void loadTemplates();
    if (!previewOnly && organizationId) void supabase.from('organizations').select('proposal_approval_days').eq('id', organizationId).single().then(({data,error}) => { if (!error) setApprovalWindow(data?.proposal_approval_days ?? 30); });
  }, [proposalId, profile?.id, organizationId, previewOnly, reportDraft]);

  async function loadTemplates() {
    const [{data: proposal, error: proposalError}, {data: available, error}] = await Promise.all([
      supabase.from('proposals').select('report_template_id,include_promise_page,report_display_overrides').eq('id', proposalId).maybeSingle(),
      supabase.from('proposal_report_templates').select('*').or(`is_personal.eq.false,created_by.eq.${profile?.id}`).order('name'),
    ]);
    if (error || proposalError || !proposal) { setSubmissionError('Unable to load proposal templates.'); return; }
    setIncludePromisePage(proposal?.include_promise_page ?? true);
    setTemplateOverrides(proposal?.report_display_overrides || {});
    const choices = available || [];
    setTemplates(choices);
    setTemplatesLoaded(true);
    setSelectedTemplateId(proposal.report_template_id || '');
    setSaved({
      templateId: proposal.report_template_id || '',
      promise: proposal.include_promise_page ?? true,
      overrides: proposal.report_display_overrides || {},
    });
  }

  function selectTemplate(id: string) {
    setSelectedTemplateId(id);
    setTemplateOverrides(id === saved?.templateId ? saved.overrides : {});
  }

  const dirty = !!saved && (selectedTemplateId !== saved.templateId || includePromisePage !== saved.promise || templateOverrides !== saved.overrides);

  function discardChanges() {
    if (!saved) return;
    setSelectedTemplateId(saved.templateId);
    setIncludePromisePage(saved.promise);
    setTemplateOverrides(saved.overrides);
  }

  async function savePresentation() {
    const { data, error } = await supabase.from('proposals')
      .update({ report_template_id: selectedTemplateId || null, include_promise_page: includePromisePage, report_display_overrides: templateOverrides })
      .eq('id', proposalId).select('id').single();
    if (error || !data) throw error || new Error('Could not save presentation.');
    setSaved({ templateId: selectedTemplateId, promise: includePromisePage, overrides: templateOverrides });
    onPresentationSaved?.();
  }

  async function applyPresentation() {
    if (locked || !dirty || !templatesLoaded) return;
    setSending(true);
    try {
      await savePresentation();
      setSubmissionError('');
    } catch {
      setSubmissionError('Could not save proposal presentation. Please try again.');
    } finally {
      setSending(false);
    }
  }

  async function savePreviewTemplate() {
    if (!baseTemplate || !copyName.trim() || !profile?.id || !profile.organization_id || locked || savingCopy) return;
    setSavingCopy(true);
    try {
      const { data: company, error: companyError } = await supabase.from('company_settings').select('id').eq('organization_id', profile.organization_id).single();
      if (companyError) throw companyError;
      const copy = Object.fromEntries(Object.entries(baseTemplate).filter(([key]) => key.startsWith('show_') || key.startsWith('include_') || ['group_by_area','page_size','font_family','watermark_text','max_product_images','color_scheme'].includes(key)));
      const { data, error } = await supabase.from('proposal_report_templates').insert({ ...copy, ...templateOverrides, name: copyName.trim(), organization_id: profile.organization_id, company_id: company.id, created_by: profile.id, is_personal: true, is_default: false }).select('*').single();
      if (error || !data) throw error || new Error('Template was not saved.');
      setTemplates(previous => [...previous, data]);
      setSelectedTemplateId(data.id);
      setTemplateOverrides({});
      setCopyName('');
      setSubmissionError('');
    } catch (error) { setSubmissionError(error instanceof Error ? error.message : 'Unable to save template.'); }
    finally { setSavingCopy(false); }
  }

  async function printSelectedDocument() {
    try {
      const document = await loadProposalDocument(proposalId, proposalNumber, includePromisePage, selectedTemplateId || null, displayOverrides);
      downloadProposalDocument(document);
      setSubmissionError('');
    } catch (e: unknown) { setSubmissionError(e instanceof Error ? e.message : 'Unable to generate proposal document.'); }
  }

  function previewDocument() {
    if (previewTab && !previewTab.closed) { previewTab.focus(); return; }
    const tab = window.open('', '_blank');
    if (!tab) { setSubmissionError('Allow popups to preview the proposal.'); return; }
    tab.document.title = 'Proposal Preview | MyJobView';
    const base = tab.document.createElement('base');
    base.href = window.location.origin + '/';
    tab.document.head.appendChild(base);
    tab.document.body.style.margin = '0';
    tab.document.body.style.background = '#0b1724';
    document.querySelectorAll('link[rel="stylesheet"], style').forEach(node => tab.document.head.appendChild(node.cloneNode(true)));
    setPreviewTab(tab);
  }

  useEffect(() => {
    if (!previewTab) return;
    const timer = window.setInterval(() => { if (previewTab.closed) { setPreviewEmailOpen(false); setPreviewTab(null); } }, 500);
    return () => { window.clearInterval(timer); if (!previewTab.closed) previewTab.close(); };
  }, [previewTab]);

  useEffect(() => {
    if ((!previewOnly && !previewTab) || mode !== 'print' || (!templatesLoaded && !reportDraft)) return;
    let cancelled = false;
    let url = '';
    setPreviewing(true);
    setPreviewUrl('');
    setPrintReady(false);
    setPreviewError('');
    const timer = window.setTimeout(async () => {
      try {
        const file = await loadProposalDocument(
          proposalId,
          proposalNumber,
          reportDraft?.includePromisePage ?? includePromisePage,
          reportDraft?.templateId ?? (selectedTemplateId || null),
          reportDraft?.displayOptions ?? displayOverrides,
          reportDraft?.coverPageImage,
        );
        if (cancelled) return;
        const bytes = Uint8Array.from(atob(file.content), c => c.charCodeAt(0));
        // The preview toolbar already exposes printing. Keep the generated controls for standalone downloads.
        const content = file.mimeType.startsWith('text/html')
          ? new TextDecoder().decode(bytes).replace(/<\/head>/i, '<style>.print-actions { display: none !important; }</style></head>')
          : bytes;
        url = URL.createObjectURL(new Blob([content], {type: file.mimeType}));
        setPreviewUrl(url);
      } catch (error) {
        if (!cancelled) setPreviewError(error instanceof Error ? error.message : 'Unable to generate preview.');
      } finally { if (!cancelled) setPreviewing(false); }
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); if (url) URL.revokeObjectURL(url); };
  }, [previewOnly, previewTab, mode, previewRetry, templatesLoaded, proposalId, proposalNumber, includePromisePage, selectedTemplateId, templateOverrides, reportDraft]);

  async function loadAndAutoConfirm() {
    setLoading(true);
    try {
      const data = await checkProposalReadiness(proposalId);
      const allValid = data.sections.every((s: ValidationSection) => s.isValid);
      const anyUnreviewed = data.sections.some((s: ValidationSection) => !s.isReviewed);

      if (allValid && anyUnreviewed) {
        await markAllSectionsReviewed(proposalId);
        const refreshed = await checkProposalReadiness(proposalId);
        setValidationData(refreshed);
      } else {
        setValidationData(data);
      }
    } catch (error) {
      console.error('Error loading validation:', error);
    } finally {
      setLoading(false);
    }
  }

  function handleSectionClick(section: ValidationSection) {
    onNavigateToSettings(section.name);
    onClose();
  }

  async function handleSend() {
    if (savingCopy || !allowSubmission || !validationData?.isReady || sending || !templatesLoaded || approvalWindow === null) return;
    setSending(true);
    try {
      if (dirty) await savePresentation();
      await onSend(approvalWindow, visibleInPortal);
      setLinkActivated(true);
      setSubmissionError('');
    } catch (error) {
      // The parent displays the failure; leave this dialog open so the user can retry.
      console.error('Proposal submission failed:', error);
      setSubmissionError('Could not activate the proposal. Please try again.');
    } finally {
      setSending(false);
    }
  }

  if (loading) {
    return (
      <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center z-50 p-0 sm:p-4">
        <div className="bg-gray-900 border border-gray-700 rounded-2xl shadow-2xl w-full max-w-lg p-8 flex flex-col items-center gap-4">
          <Loader2 className="w-8 h-8 text-blue-400 animate-spin" />
          <p className="text-gray-300 text-sm">Validating proposal...</p>
        </div>
      </div>
    );
  }

  const invalidSections: ValidationSection[] = (validationData?.sections || []).filter((section: ValidationSection) => !section.isValid);
  const deliveryClass = "flex min-h-12 items-center justify-center gap-2 rounded-xl border border-gray-600 bg-gray-800 px-3 text-sm font-medium text-white hover:bg-gray-700 disabled:opacity-50";
  const locked = presentationLocked || (!previewOnly && (linkActivated || !allowSubmission)) || sending;
  return (<>
    {!previewOnly && <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="submit-proposal-title" className="bg-[#0b1724] border border-slate-600 rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90dvh] overflow-hidden flex flex-col">
        <header className="flex items-center justify-between gap-4 px-6 py-4 border-b border-sky-800 bg-gradient-to-r from-[#0b1724] to-[#10283e]">
          <img src="/MJV_icon.PNG" alt="" className="h-12 w-12 shrink-0 object-contain" />
          <div className="min-w-0 flex-1 border-l border-slate-500 pl-4">
            <h2 id="submit-proposal-title" className="text-2xl font-bold text-white">{linkActivated ? 'Proposal delivery' : 'Submit Proposal'}</h2>
            <p className="text-sm text-gray-300 mt-1 break-words">{[customerName, proposalTitle].filter(Boolean).join(' | ')}</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} disabled={sending} className="text-gray-400 hover:text-white p-2"><X className="w-5 h-5" /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 sm:px-7 divide-y divide-slate-700">
          <section className="relative py-5 sm:pl-14 space-y-3">
            <Layers className="hidden sm:block absolute left-0 top-5 h-8 w-8 text-sky-400" />
            <div><h3 className="text-lg font-bold text-white">Proposal Template</h3><p className="text-sm text-slate-300">Choose how the proposal will look (print, email, and online).</p></div>
            <div className="flex flex-col sm:flex-row gap-2">
              <select aria-label="Proposal template" value={selectedTemplateId} disabled={locked || !templatesLoaded} onChange={e => selectTemplate(e.target.value)} className="min-w-0 flex-1 h-11 rounded-lg border border-gray-600 bg-gray-800 px-3 text-sm text-white">
                {!saved?.templateId && <option value="">Dealer default</option>}
                {selectedTemplateId && !templates.some(t => t.id === selectedTemplateId) && <option value={selectedTemplateId}>Assigned template</option>}
                {templates.map(t => <option key={t.id} value={t.id}>{t.name}{t.is_default ? ' (Default)' : ''}</option>)}
              </select>
              <button type="button" onClick={() => void previewDocument()} disabled={previewing || !templatesLoaded || sending} className={deliveryClass}><Eye className="h-4 w-4" /> Preview Proposal</button>
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-300"><input type="checkbox" checked={includePromisePage} disabled={locked || !templatesLoaded} onChange={e => setIncludePromisePage(e.target.checked)} /> Include Our Promise</label>
          </section>
          <section className="relative py-5 sm:pl-14">
            <Monitor className="hidden sm:block absolute left-0 top-5 h-8 w-8 text-sky-400" />
            <label className="flex items-center justify-between gap-3 font-semibold text-white">
              <span><span className="block text-lg font-bold">Viewable in Customer Portal</span><span className="block text-sm font-normal text-slate-300">Make this proposal available in the customer portal.</span></span>
              <span className="relative shrink-0"><input type="checkbox" role="switch" className="peer sr-only" checked={visibleInPortal} disabled={locked} onChange={e => setVisibleInPortal(e.target.checked)} /><span aria-hidden="true" className="block h-7 w-12 rounded-full bg-slate-600 peer-checked:bg-sky-500 peer-focus-visible:ring-2 peer-focus-visible:ring-sky-300 peer-disabled:opacity-50 after:absolute after:left-1 after:top-1 after:h-5 after:w-5 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-5" /></span>
            </label>
          </section>
          <section className="relative py-5 sm:pl-14 space-y-3">
            <Send className="hidden sm:block absolute left-0 top-5 h-8 w-8 text-sky-400" />
            <div><h3 className="text-lg font-bold text-white">Delivery</h3><p className="text-sm text-slate-300">Choose how to share this proposal with your customer.</p></div>
            <div className="grid grid-cols-1 gap-2 sm:grid-flow-col sm:auto-cols-fr">
              <button type="button" onClick={onEmailProposal} disabled={!onEmailProposal || !linkActivated || sending} className={deliveryClass}><Mail className="h-4 w-4" /> Email</button>
              {visibleInPortal && (canCopyLink || linkActivated) && <button type="button" onClick={onCopyLink} disabled={!onCopyLink || copyingLink || sending} className={deliveryClass}><Copy className="h-4 w-4" /> {copyingLink ? 'Copying…' : 'Portal Link'}</button>}
              <button type="button" onClick={() => void printSelectedDocument()} disabled={!templatesLoaded || sending} className={deliveryClass}><Printer className="h-4 w-4" /> Print / PDF</button>
            </div>
          </section>
          {!previewOnly && !linkActivated && !validationData?.isReady && <div role="alert" className="text-sm text-red-300 space-y-2"><p><AlertCircle className="inline h-4 w-4" /> Resolve proposal readiness issues before submitting.</p>{invalidSections.map(section => <button key={section.name} type="button" onClick={() => handleSectionClick(section)} className="block text-left underline">{section.label}: {section.issues.join('; ') || section.summary}</button>)}</div>}
          {submissionError && <p role="alert" className="text-sm text-red-300">{submissionError}</p>}
        </div>
        <footer className="border-t border-slate-700 p-4 sm:px-7 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex flex-col gap-1 text-sm text-gray-300"><span className="flex items-center gap-2"><CalendarDays className="h-5 w-5 text-sky-400" /> Proposal Expiration</span><span>{approvalWindow === null ? 'Policy unavailable' : approvalWindow + ' days from submission'}</span></div>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={onClose} disabled={sending} className={deliveryClass}>{linkActivated ? 'Done' : 'Cancel'}</button>
            {!linkActivated && <button type="button" onClick={() => void handleSend()} disabled={savingCopy || locked || !validationData?.isReady || !templatesLoaded || approvalWindow === null} className="rounded-xl bg-gradient-to-b from-sky-500 to-blue-600 px-5 py-3 font-semibold text-white hover:bg-blue-500 disabled:opacity-50">{sending ? 'Submitting…' : 'Submit Proposal'}</button>}
          </div>
        </footer>
      </div>
    </div>}
    {(previewOnly || (previewTab && !previewTab.closed)) && createPortal(
      <div role="dialog" aria-modal="true" aria-label="Proposal Preview" className="fixed inset-0 z-[9999] flex flex-col bg-[#0b1724] text-white">
        <header className="flex shrink-0 flex-wrap items-center gap-2 p-3 sm:gap-3 sm:p-4 border-b border-slate-700">
          <img src="/MJV_icon.PNG" alt="" className="h-10 w-10 object-contain" />
          <div className="flex-1 min-w-40">
            <h1 className="font-bold text-lg">{reportDraft ? 'Print Layout Preview' : 'Proposal Preview'}</h1>
            <p className="break-words text-sm text-slate-300">{[customerName, proposalTitle, statusLabel].filter(Boolean).join(' · ')}</p>
            {reportDraft && <p className="text-xs text-slate-300">{reportDraft.templateName || 'Selected template'} · Unsaved report options</p>}
            {templatesLoaded && <p className="text-xs text-slate-300">{baseTemplate?.name || (selectedTemplateId ? 'Assigned template' : 'Dealer default')}</p>}
          </div>
          {!reportDraft && <div className="flex gap-1" role="group" aria-label="Preview format">
            <button type="button" className={deliveryClass + " aria-pressed:border-sky-400 aria-pressed:bg-sky-900"} aria-pressed={mode === 'portal'} onClick={() => setMode('portal')}>Customer Portal</button>
            <button type="button" className={deliveryClass + " aria-pressed:border-sky-400 aria-pressed:bg-sky-900"} aria-pressed={mode === 'print'} onClick={() => setMode('print')}>Print Layout</button>
          </div>}
          {!reportDraft && <button className={deliveryClass} onClick={() => setSettingsOpen(v => !v)} aria-expanded={settingsOpen}>Customize</button>}
          {!previewOnly && <button className={deliveryClass} disabled={!linkActivated || sending} onClick={() => setPreviewEmailOpen(true)}><Mail className="h-4 w-4" /> Email</button>}
          {mode === 'print' && <button className={deliveryClass} disabled={previewing || !printReady || sending}
            onClick={() => printFrame.current?.contentWindow?.print()}><Printer className="h-4 w-4" /> Print / Save PDF</button>}
          {!previewOnly && visibleInPortal && (canCopyLink || linkActivated) && <button className={deliveryClass} disabled={!onCopyLink || copyingLink || sending} onClick={onCopyLink}>Copy Portal Link</button>}
          {!previewOnly && !linkActivated && <button className="rounded-lg bg-blue-600 px-4 py-3 font-semibold disabled:opacity-50" disabled={savingCopy || locked || !validationData?.isReady || !templatesLoaded || approvalWindow === null || (mode === 'print' && (previewing || !previewUrl))} onClick={() => void handleSend()}>Submit Proposal</button>}
          <button className={deliveryClass} disabled={sending} onClick={() => previewOnly ? onClose() : previewTab?.close()}>{previewOnly && dirty ? 'Discard & Close' : 'Close Preview'}</button>
        </header>
        {submissionError && <p role="alert" className="p-3 text-red-300">{submissionError}</p>}
        <div className="flex flex-1 min-h-0 flex-col md:flex-row">
          {!reportDraft && settingsOpen && <aside className="max-h-[40dvh] md:max-h-none md:w-72 shrink-0 p-4 border-b md:border-b-0 md:border-r border-slate-700 space-y-4 overflow-auto">
            <h2 className="font-semibold">Template Settings</h2>
            <select aria-label="Proposal template" className="w-full rounded-lg bg-slate-800 p-3" value={selectedTemplateId} disabled={locked || !templatesLoaded} onChange={e => selectTemplate(e.target.value)}>
              {!saved?.templateId && <option value="">Dealer default</option>}
                {selectedTemplateId && !templates.some(t => t.id === selectedTemplateId) && <option value={selectedTemplateId}>Assigned template</option>}
              {templates.map(t => <option key={t.id} value={t.id}>{t.name}{t.is_default ? ' (Default)' : ''}</option>)}
            </select>
            <label className="flex gap-2"><input type="checkbox" checked={includePromisePage} disabled={locked} onChange={e => setIncludePromisePage(e.target.checked)} /> Include Our Promise</label>
            {!previewOnly && <label className="flex gap-2"><input type="checkbox" checked={visibleInPortal} disabled={locked} onChange={e => setVisibleInPortal(e.target.checked)} /> Viewable in Customer Portal</label>}
            {templatesLoaded && <div className="space-y-3 border-t border-slate-700 pt-4">
              {previewFields.map(([field, label, , fallback]) => <label key={field} className="flex gap-2 text-sm"><input type="checkbox" checked={templateOverrides[field] ?? (typeof baseTemplate?.[field] === 'boolean' ? Boolean(baseTemplate[field]) : fallback)} disabled={locked || savingCopy} onChange={e => setTemplateOverrides(previous => ({...previous, [field]: e.target.checked}))} /> {label}</label>)}
              {hasOverrides && <p className="text-xs text-amber-300">Proposal settings apply after you save.</p>}
              <input aria-label="New template name" placeholder="New template name" value={copyName} onChange={e => setCopyName(e.target.value)} disabled={locked || savingCopy} className="w-full rounded bg-slate-800 p-2 text-sm" />
              <button className={deliveryClass} disabled={locked || savingCopy || !baseTemplate || !copyName.trim()} onClick={() => void savePreviewTemplate()}>{savingCopy ? 'Saving…' : 'Save as Personal Template'}</button>
              {dirty && <div className="flex flex-wrap gap-2">
                <button className={deliveryClass} disabled={locked || savingCopy} onClick={() => void applyPresentation()}>Save to Proposal</button>
                <button className={deliveryClass} disabled={locked || savingCopy} onClick={discardChanges}>Discard changes</button>
              </div>}
            </div>}
            {!previewOnly && <p className="text-sm text-slate-300">Proposal expiration: {approvalWindow === null ? 'Policy unavailable' : approvalWindow + ' days from submission'}</p>}
            {!previewOnly && !linkActivated && !validationData?.isReady && <p role="alert" className="text-sm text-red-300">Resolve proposal readiness issues before submitting.</p>}
          </aside>}
          <main className="flex-1 min-w-0 min-h-0 bg-slate-800 flex flex-col">
            {!templatesLoaded && !reportDraft ? <p className="p-6">Loading proposal presentation…</p> : mode === 'portal' ? (
              <div data-theme-fixed data-theme="light" className="flex-1 overflow-auto bg-gray-50">
                <Suspense fallback={<p className="p-6 text-gray-900">Loading proposal…</p>}>
                  <PortalProposalDetail key={selectedTemplateId} proposalId={proposalId} onBack={onClose} previewMode
                    templateOverrideId={selectedTemplateId || null}
                    displayOverrides={templateOverrides} includePromiseOverride={includePromisePage} />
                </Suspense>
              </div>
            ) : previewing ? <p className="p-6">Updating preview…</p> : previewError ? (
              <div role="alert" className="p-6 text-red-300">{previewError} <button className="underline" onClick={() => setPreviewRetry(v => v + 1)}>Retry</button></div>
            ) : previewUrl && <iframe ref={printFrame} title="Proposal document preview" sandbox="allow-same-origin allow-modals" src={previewUrl} onLoad={() => setPrintReady(true)} className="w-full flex-1 bg-white border-0" />}
          </main>
        </div>
        {previewEmailOpen && <EmailProposalModal proposalId={proposalId} proposalNumber={proposalNumber} contactEmail={contactEmail} contactName={customerName || ""} onClose={() => setPreviewEmailOpen(false)} />}
      </div>, previewTab?.document.body ?? document.body)}
  </>);
}
