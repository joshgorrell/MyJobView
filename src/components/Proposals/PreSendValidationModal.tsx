import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { loadProposalDocument, downloadProposalDocument } from '../../lib/proposalDocument';
import { X, AlertCircle, Loader2, Copy, Mail, Printer, Eye, CalendarDays } from 'lucide-react';
import { checkProposalReadiness, markAllSectionsReviewed, type ValidationSection } from '../../lib/proposalValidation';

interface PreSendValidationModalProps {
  proposalId: string;
  proposalNumber: string;
  customerName?: string;
  proposalTitle?: string;
  organizationId?: string;
  onClose: () => void;
  onSend: (approvalWindow: number, visibleInPortal: boolean) => Promise<void>;
  initialPortalVisibility?: boolean;
  onEmailProposal?: () => void;
  /** Retained for compatibility with existing callers; local Print/PDF uses selected options. */
  onPrintProposal?: () => void;
  onCopyLink?: () => void;
  copyingLink?: boolean;
  canCopyLink?: boolean;
  allowSubmission?: boolean;
  alreadySubmitted?: boolean;
  onNavigateToSettings: (section: ValidationSection['name']) => void;
}


export function PreSendValidationModal({
  proposalId,
  proposalNumber,
  customerName,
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
  const [templates, setTemplates] = useState<Array<{id:string;name:string;is_default:boolean;is_personal:boolean;created_by:string}>>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [includePromisePage, setIncludePromisePage] = useState(true);
  const [previewing, setPreviewing] = useState(false);
  const [validationData, setValidationData] = useState<any>(null);
  const [approvalWindow, setApprovalWindow] = useState<number | null>(null);
  const [templatesLoaded, setTemplatesLoaded] = useState(false);
  const [visibleInPortal, setVisibleInPortal] = useState(initialPortalVisibility);
  const [sending, setSending] = useState(false);
  const [linkActivated, setLinkActivated] = useState(alreadySubmitted);
  const [submissionError, setSubmissionError] = useState('');


  useEffect(() => {
    loadAndAutoConfirm();
    void loadTemplates();
    if (organizationId) void supabase.from('organizations').select('proposal_approval_days').eq('id', organizationId).single().then(({data,error}) => { if (!error) setApprovalWindow(data?.proposal_approval_days ?? 30); });
  }, [proposalId, profile?.id, organizationId]);

  async function loadTemplates() {
    const [{data: proposal}, {data: available, error}] = await Promise.all([
      supabase.from('proposals').select('report_template_id,include_promise_page').eq('id', proposalId).maybeSingle(),
      supabase.from('proposal_report_templates').select('id,name,is_default,is_personal,created_by').or(`is_personal.eq.false,created_by.eq.${profile?.id}`).order('name'),
    ]);
    if (error) { setSubmissionError('Unable to load proposal templates.'); return; }
    setIncludePromisePage(proposal?.include_promise_page ?? true);
    const choices = available || [];
    setTemplates(choices);
    setTemplatesLoaded(true);
    setSelectedTemplateId(choices.find(t => t.id === proposal?.report_template_id)?.id || choices.find(t => t.is_default)?.id || choices[0]?.id || '');
  }

  async function printSelectedDocument() {
    try {
      const document = await loadProposalDocument(proposalId, proposalNumber, includePromisePage, selectedTemplateId || null);
      downloadProposalDocument(document);
      setSubmissionError('');
    } catch (e: unknown) { setSubmissionError(e instanceof Error ? e.message : 'Unable to generate proposal document.'); }
  }

  async function previewDocument() {
    if (previewing) return;
    const tab = window.open('', '_blank');
    if (!tab) { setSubmissionError('Allow popups to preview the proposal.'); return; }
    tab.document.body.textContent = 'Generating proposal preview…';
    setPreviewing(true);
    try {
      const document = await loadProposalDocument(proposalId, proposalNumber, includePromisePage, selectedTemplateId || null);
      const bytes = Uint8Array.from(atob(document.content), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], {type: document.mimeType}));
      tab.location.replace(url);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setSubmissionError('');
    } catch (e: unknown) {
      tab.close();
      setSubmissionError(e instanceof Error ? e.message : 'Could not generate preview.');
    } finally { setPreviewing(false); }
  }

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
    if (!allowSubmission || !validationData?.isReady || sending || !templatesLoaded || approvalWindow === null) return;
    setSending(true);
    try {
      const {error} = await supabase.from('proposals').update({report_template_id: selectedTemplateId || null, include_promise_page: includePromisePage}).eq('id', proposalId);
      if (error) throw error;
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
  const locked = linkActivated || !allowSubmission || sending;
  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="submit-proposal-title" className="bg-gray-900 border border-gray-700 rounded-2xl shadow-2xl w-full max-w-xl max-h-[90dvh] overflow-hidden flex flex-col">
        <header className="flex items-start justify-between gap-4 px-6 py-5 border-b border-gray-700">
          <img src="/MJV_icon.PNG" alt="" className="h-10 w-10 shrink-0 object-contain" />
          <div className="min-w-0 flex-1">
            <h2 id="submit-proposal-title" className="text-xl font-semibold text-white">{linkActivated ? 'Proposal delivery' : 'Submit Proposal'}</h2>
            <p className="text-sm text-gray-300 mt-1 break-words">{[customerName, proposalTitle].filter(Boolean).join(' · ')}</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} disabled={sending} className="text-gray-400 hover:text-white p-2"><X className="w-5 h-5" /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          <section className="rounded-xl border border-gray-700 p-4 space-y-3">
            <h3 className="font-semibold text-white">1. Template</h3>
            <div className="flex flex-col sm:flex-row gap-2">
              <select aria-label="Proposal template" value={selectedTemplateId} disabled={locked || !templatesLoaded} onChange={e => setSelectedTemplateId(e.target.value)} className="min-w-0 flex-1 h-11 rounded-lg border border-gray-600 bg-gray-800 px-3 text-sm text-white">
                {!templates.length && <option value="">Standard layout</option>}
                {templates.map(t => <option key={t.id} value={t.id}>{t.name}{t.is_default ? ' (Default)' : ''}</option>)}
              </select>
              <button type="button" onClick={() => void previewDocument()} disabled={previewing || !templatesLoaded || sending} className={deliveryClass}><Eye className="h-4 w-4" /> Preview Proposal</button>
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-300"><input type="checkbox" checked={includePromisePage} disabled={locked || !templatesLoaded} onChange={e => setIncludePromisePage(e.target.checked)} /> Include Our Promise</label>
          </section>
          <section className="rounded-xl border border-gray-700 p-4">
            <label className="flex items-center justify-between gap-3 font-semibold text-white">
              <span>2. Viewable in Customer Portal</span>
              <input type="checkbox" role="switch" className="h-5 w-5 accent-blue-500" checked={visibleInPortal} disabled={locked} onChange={e => setVisibleInPortal(e.target.checked)} />
            </label>
          </section>
          <section className="rounded-xl border border-gray-700 p-4 space-y-3">
            <h3 className="font-semibold text-white">3. Delivery</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button type="button" onClick={onEmailProposal} disabled={!onEmailProposal || !linkActivated || sending} className={deliveryClass}><Mail className="h-4 w-4" /> Email</button>
              {visibleInPortal && (canCopyLink || linkActivated) && <button type="button" onClick={onCopyLink} disabled={!onCopyLink || copyingLink || sending} className={deliveryClass}><Copy className="h-4 w-4" /> {copyingLink ? 'Copying…' : 'Portal Link'}</button>}
              <button type="button" onClick={() => void printSelectedDocument()} disabled={!templatesLoaded || sending} className={deliveryClass}><Printer className="h-4 w-4" /> Print / PDF</button>
            </div>
          </section>
          {!linkActivated && !validationData?.isReady && <div role="alert" className="text-sm text-red-300 space-y-2"><p><AlertCircle className="inline h-4 w-4" /> Resolve proposal readiness issues before submitting.</p>{invalidSections.map(section => <button key={section.name} type="button" onClick={() => handleSectionClick(section)} className="block text-left underline">{section.label}: {section.issues.join('; ') || section.summary}</button>)}</div>}
          {submissionError && <p role="alert" className="text-sm text-red-300">{submissionError}</p>}
        </div>
        <footer className="border-t border-gray-700 p-4 sm:px-6 space-y-4">
          <div className="flex items-center justify-between gap-3 text-sm text-gray-300"><span className="flex items-center gap-2"><CalendarDays className="h-4 w-4" /> Proposal Expiration</span><span>{approvalWindow === null ? 'Policy unavailable' : approvalWindow + ' days from submission'}</span></div>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={onClose} disabled={sending} className={deliveryClass}>{linkActivated ? 'Done' : 'Cancel'}</button>
            {!linkActivated && <button type="button" onClick={() => void handleSend()} disabled={locked || !validationData?.isReady || !templatesLoaded || approvalWindow === null} className="rounded-xl bg-blue-600 px-5 py-3 font-semibold text-white hover:bg-blue-500 disabled:opacity-50">{sending ? 'Submitting…' : 'Submit Proposal'}</button>}
          </div>
        </footer>
      </div>
    </div>
  );
}
