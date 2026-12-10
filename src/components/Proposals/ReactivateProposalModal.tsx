import { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { proposalValidityDate } from '../../../supabase/functions/_shared/proposalValidity';
import { notify } from '../../lib/feedback';
import { proposalPresentation } from '../../lib/proposalPresentation';
import { supabase } from '../../lib/supabase';

interface ReactivateProposalModalProps {
  proposalId: string;
  proposalNumber: string;
  proposalTitle?: string;
  customerName?: string;
  onClose: () => void;
  onSuccess: () => void | Promise<void>;
}

interface ReactivationSettings {
  days: number;
  status: string;
  updatedAt: string | null;
  customerEmail: string;
  canPublish: boolean;
}

function approvalDeadline(now: Date, days: number) {
  const date = new Date(now);
  date.setDate(date.getDate() + days);
  return date;
}

export function ReactivateProposalModal({
  proposalId, proposalNumber, proposalTitle, customerName, onClose, onSuccess,
}: ReactivateProposalModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);
  const titleId = useId();
  const [settings, setSettings] = useState<ReactivationSettings | null>(null);
  const [portalVisible, setPortalVisible] = useState(false);
  const [notifyCustomer, setNotifyCustomer] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [reactivatedAt, setReactivatedAt] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const { data: proposal, error: proposalError } = await supabase.from('proposals')
          .select('organization_id,status,expires_at,valid_until,updated_at,is_active_revision,contacts:contacts!proposals_contact_id_fkey(email)')
          .eq('id', proposalId).single();
        if (proposalError || !proposal?.organization_id) throw proposalError || new Error('Proposal not found');
        if (!proposalPresentation(proposal).expired) {
          if (mounted) setError('This proposal is no longer expired. Refresh the proposal to see its current status.');
          return;
        }
        const { data: organization, error: policyError } = await supabase.from('organizations')
          .select('proposal_approval_days').eq('id', proposal.organization_id).single();
        if (policyError) throw policyError;
        if (mounted) setSettings({
          days: organization?.proposal_approval_days ?? 30,
          status: proposal.status,
          updatedAt: proposal.updated_at,
          customerEmail: (proposal.contacts as unknown as { email: string | null } | null)?.email?.trim() || '',
          canPublish: !!proposal.is_active_revision,
        });
      } catch (loadError) {
        console.error('Unable to load proposal reactivation settings', loadError);
        if (mounted) setError('Unable to load reactivation options. Close this window and try again.');
      }
    })();
    return () => { mounted = false; };
  }, [proposalId]);

  async function finish() {
    onClose();
    try {
      await onSuccess();
    } catch (refreshError) {
      console.error('Unable to refresh reactivated proposal', refreshError);
      notify('Proposal reactivated. Refresh the page to see the updated status.', { theme: 'violet', tone: 'warning' });
    }
  }

  function close() {
    if (busy.current) return;
    if (reactivatedAt) void finish();
    else onClose();
  }

  async function handleReactivation() {
    if (!settings || busy.current) return;
    busy.current = true;
    setSubmitting(true);
    setError('');
    let submissionTime = reactivatedAt;
    try {
      if (!submissionTime) {
        const now = new Date();
        const update = supabase.from('proposals').update({
          status: 'sent',
          sent_at: now.toISOString(),
          expires_at: approvalDeadline(now, settings.days).toISOString(),
          is_portal_visible: portalVisible,
          updated_at: now.toISOString(),
        }).eq('id', proposalId).eq('status', settings.status);
        const unchanged = settings.updatedAt ? update.eq('updated_at', settings.updatedAt) : update.is('updated_at', null);
        const { data, error: updateError } = await unchanged.select('sent_at').maybeSingle();
        if (updateError) throw updateError;
        if (!data?.sent_at) {
          setError('The proposal changed or could not be updated. Refresh it before trying again.');
          return;
        }
        submissionTime = data.sent_at;
        setReactivatedAt(submissionTime);
      }

      if (notifyCustomer) {
        const { data, error: emailError } = await supabase.functions.invoke('send-proposal-email', {
          body: { proposalId, reactivatedAt: submissionTime },
        });
        if (emailError || !data?.success) throw emailError || new Error('Notification failed');
      }

      notify(notifyCustomer ? 'Proposal reactivated and customer notified.' : 'Proposal reactivated.', { theme: 'violet', tone: 'success' });
      await finish();
    } catch (activationError) {
      console.error('Unable to complete proposal reactivation', activationError);
      setError(submissionTime
        ? 'Proposal reactivated. Email delivery could not be confirmed. You can retry the notification.'
        : 'Unable to reactivate the proposal. Please try again.');
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }

  const expiration = settings && proposalValidityDate({ expires_at: approvalDeadline(new Date(), settings.days).toISOString() });
  const choiceClass = 'flex min-h-11 items-start gap-3 rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-2.5';
  const checkboxClass = 'mt-0.5 size-4 shrink-0 accent-blue-500';
  const descriptionClass = 'mt-0.5 block break-words text-xs text-slate-300';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-busy={submitting}
      onCancel={(event) => { event.preventDefault(); close(); }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-1.5rem)] w-[min(28rem,calc(100%-1.5rem))] overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 p-0 text-white shadow-2xl backdrop:bg-black/70"
    >
      <div className="flex max-h-[calc(100dvh-1.5rem)] flex-col">
        <header className="border-b border-slate-700 px-4 py-3 sm:px-5">
          <h2 id={titleId} className="text-lg font-semibold">{reactivatedAt ? 'Proposal reactivated' : 'Reactivate expired proposal?'}</h2>
          <p className="mt-1 break-words text-sm text-slate-300">{[customerName, proposalTitle, proposalNumber].filter(Boolean).join(' · ')}</p>
        </header>

        <div className="min-h-0 space-y-3 overflow-y-auto px-4 py-3 sm:px-5">
          {(!reactivatedAt || !error) && (
            <p className="flex items-center gap-2 text-sm text-slate-200">
              <CalendarDays aria-hidden="true" size={17} className="shrink-0 text-blue-300" />
              {expiration ? `New expiration is ${expiration}` : error ? 'Expiration unavailable' : 'Loading expiration…'}
            </p>
          )}
          {!reactivatedAt && (
            <fieldset disabled={submitting || !settings} className="space-y-2">
              <legend className="sr-only">Optional customer delivery</legend>
              <label className={choiceClass}>
                <input type="checkbox" checked={portalVisible} disabled={!settings?.canPublish} onChange={(event) => setPortalVisible(event.target.checked)} className={checkboxClass} />
                <span className="text-sm font-medium">
                  Show in Customer Portal
                  {settings && !settings.canPublish && <span className={descriptionClass}>Only the current revision can appear in the portal.</span>}
                </span>
              </label>
              <label className={choiceClass}>
                <input type="checkbox" checked={notifyCustomer} disabled={!settings?.customerEmail} onChange={(event) => setNotifyCustomer(event.target.checked)} className={checkboxClass} />
                <span className="min-w-0 text-sm font-medium">
                  Notify customer by email
                  <span className={descriptionClass}>{settings ? settings.customerEmail || 'No email address on the customer record.' : 'Checking customer email…'}</span>
                  {notifyCustomer && !portalVisible && <span className={descriptionClass}>The email will share the new expiration date. Enable portal access to include a link.</span>}
                </span>
              </label>
            </fieldset>
          )}
          {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        </div>

        <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-700 px-4 py-3 sm:px-5">
          <button autoFocus type="button" onClick={close} disabled={submitting} className="min-h-11 rounded-lg px-3 text-sm font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50">
            {reactivatedAt ? 'Done' : 'Cancel'}
          </button>
          <button type="button" onClick={() => void handleReactivation()} disabled={submitting || !settings} className="min-h-11 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50">
            {reactivatedAt ? (submitting ? 'Sending…' : 'Retry email') : (submitting ? 'Reactivating…' : 'Reactivate proposal')}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
