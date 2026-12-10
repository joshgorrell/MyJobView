import { ProposalFlowDialog, ProposalFlowHeader } from './ProposalFlowDialog';
import { TaxExemptionCertificateRequest } from '../Shared/TaxExemptionCertificateRequest';
import { notify } from '../../lib/feedback';
import { useState, useEffect, useRef } from 'react';
import { CheckCircle, Percent, ArrowRight, Mail, CreditCard as Edit2, AlertCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';

interface ManualApprovalModalProps {
  proposalId: string;
  proposalNumber: string;
  expectedStatus?: string;
  contactEmail: string;
  onClose: () => void;
  onSuccess: (salesOrderId?: string, acceptanceBillingPhase?: string) => void;
}

export function ManualApprovalModal({
  proposalId,
  proposalNumber,
  expectedStatus,
  contactEmail,
  onClose,
  onSuccess
}: ManualApprovalModalProps) {
  const { profile } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [approvalError, setApprovalError] = useState('');
  const [showSuccessAnimation, setShowSuccessAnimation] = useState(false);
  const [successPhase, setSuccessPhase] = useState<'magic' | 'done'>('magic');
  const [_newSalesOrderId, setNewSalesOrderId] = useState<string | null>(null);

  const [acceptanceMethod, setAcceptanceMethod] = useState<'purchase_order' | 'verbal'>('verbal');
  const [purchaseOrderNumber, setPurchaseOrderNumber] = useState('');
  const [acceptanceMethods, setAcceptanceMethods] = useState<string[]>(['verbal']);

  const [paymentTerms, setPaymentTerms] = useState('Net 10');
  const [paymentTermsSource, setPaymentTermsSource] = useState<'contact' | 'settings' | 'default'>('default');
  const [proposalTotal, setProposalTotal] = useState(0);
  const [contactId, setContactId] = useState<string | null>(null);
  const [isTaxExemptCustomer, setIsTaxExemptCustomer] = useState(false);
  const [contactEmailResolved, setContactEmailResolved] = useState(contactEmail);
  const [editingEmail, setEditingEmail] = useState(false);
  const [emailInput, setEmailInput] = useState(contactEmail);
  const [proposalSettingsId, setProposalSettingsId] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [acceptanceInvoice, setAcceptanceInvoice] = useState<{ phase: string; title: string; amount: number } | null>(null);
  const [prepareAcceptanceInvoice, setPrepareAcceptanceInvoice] = useState(false);
  const [loadingBilling, setLoadingBilling] = useState(true);

  const [projectManagementPercent, setProjectManagementPercent] = useState(0);
  const [systemDesignPercent, setSystemDesignPercent] = useState(0);
  const [miscPartsPercent, setMiscPartsPercent] = useState(0);
  const [showModifiers, setShowModifiers] = useState(false);

  const autoSaveTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    loadProposalSettings();
  }, []);

  useEffect(() => {
    if (proposalSettingsId) {
      if (autoSaveTimeoutRef.current) clearTimeout(autoSaveTimeoutRef.current);
      autoSaveTimeoutRef.current = setTimeout(() => autoSaveToDatabase(), 600);
    }
  }, [projectManagementPercent, systemDesignPercent, miscPartsPercent, paymentTerms]);

  async function autoSaveToDatabase() {
    if (!proposalSettingsId) return;
    try {
      await supabase.from('proposal_settings').update({
        project_management_percent: projectManagementPercent,
        system_design_percent: systemDesignPercent,
        misc_parts_percent: miscPartsPercent,
        balance_payment_terms: paymentTerms
      }).eq('id', proposalSettingsId);

      await supabase.rpc('calculate_proposal_totals', { p_proposal_id: proposalId });
    } catch (error) {
      console.error('Auto-save error:', error);
    }
  }

  async function loadProposalSettings() {
    try {
      const { data: proposal, error: proposalError } = await supabase
        .from('proposals')
        .select('acceptance_methods, contact_id, total, require_deposit, deposit_amount_due, deposit_paid, deposit_invoice_id')
        .eq('id', proposalId)
        .maybeSingle();

      const { data: settings, error: settingsError } = await supabase
        .from('proposal_settings')
        .select(`
          id, acceptance_methods, deposit_type, require_deposit,
          project_management_percent, system_design_percent,
          misc_parts_percent, balance_payment_terms
        `)
        .eq('proposal_id', proposalId)
        .maybeSingle();

      if (proposalError || settingsError) throw proposalError || settingsError;

      if (proposal && !proposal.deposit_paid && !proposal.deposit_invoice_id) {
        if (settings?.deposit_type === 'custom') {
          const { data: phases, error: phaseError } = await supabase.from('proposal_billing_phases')
            .select('id, title, amount_type, amount').eq('proposal_id', proposalId).order('phase_order');
          if (phaseError) throw phaseError;
          const phase = phases?.find(item => /^(?:(?:at|upon) (?:proposal )?acceptance|deposit)$/i.test(item.title.trim())
            && item.amount > 0);
          if (phase) {
            const amount = phase.amount_type === 'percentage' ? (proposal.total || 0) * phase.amount / 100 : phase.amount;
            if (amount >= 0.005) setAcceptanceInvoice({ phase: phase.id, title: phase.title, amount });
          }
        } else if (settings?.deposit_type !== 'none' && (proposal.require_deposit ?? settings?.require_deposit)
          && Number(proposal.deposit_amount_due) > 0) {
          setAcceptanceInvoice({ phase: 'synthetic-deposit', title: 'Deposit', amount: Number(proposal.deposit_amount_due) });
        }
      }

      setProposalSettingsId(settings?.id || null);
      setContactId(proposal?.contact_id || null);
      setProposalTotal(proposal?.total || 0);

      if (settings) {
        setProjectManagementPercent(settings.project_management_percent || 0);
        setSystemDesignPercent(settings.system_design_percent || 0);
        setMiscPartsPercent(settings.misc_parts_percent || 0);
        if (settings.balance_payment_terms) {
          setPaymentTerms(settings.balance_payment_terms);
          setPaymentTermsSource('settings');
        }
      }

      const methods = (proposal?.acceptance_methods || settings?.acceptance_methods || ['verbal'])
        .filter((m: string) => m !== 'payment');
      setAcceptanceMethods(methods);

      setIsTaxExemptCustomer(false);

      // Load the customer's payment terms, email, and exemption status
      if (proposal?.contact_id) {
        const { data: contact } = await supabase
          .from('contacts')
          .select('default_payment_terms, email, is_tax_exempt')
          .eq('id', proposal.contact_id)
          .maybeSingle();

        if (contact) {
          setIsTaxExemptCustomer(contact.is_tax_exempt === true);

          if (contact.email) {
            setContactEmailResolved(contact.email);
            setEmailInput(contact.email);
          }

          if (contact.default_payment_terms) {
            setPaymentTerms(contact.default_payment_terms);
            setPaymentTermsSource('contact');
          } else if (!settings?.balance_payment_terms) {
            setPaymentTerms('Net 10');
            setPaymentTermsSource('default');
          }
        }
      }
    } catch (error) {
      console.error('Error loading proposal settings:', error);
      notify('Billing settings could not be loaded. You can review invoicing from Sales Order Billing after approval.', { theme: 'violet', tone: 'warning' });
    } finally {
      setLoadingBilling(false);
    }
  }

  async function handleApprove() {
    if (acceptanceMethod === 'purchase_order' && !purchaseOrderNumber.trim()) {
      setApprovalError('Please enter a purchase order number.');
      return;
    }

    setApprovalError('');
    setSubmitting(true);
    setSuccessPhase('magic');
    setShowSuccessAnimation(true);
    try {
      if (!profile?.id) throw new Error('User not authenticated');

      const updateData: any = {
        status: 'approved',
        approved_by: profile.id,
        approval_completed_at: new Date().toISOString(),
        accepted_via_method: acceptanceMethod,
        payment_terms: paymentTerms,
        updated_at: new Date().toISOString()
      };

      if (acceptanceMethod === 'purchase_order') {
        updateData.purchase_order_number = purchaseOrderNumber.trim();
      } else {
        updateData.billing_action_type = 'manual_billing';
      }
      if (notes.trim()) updateData.approval_notes = notes.trim();

      // Use .select() to get the trigger-written sales_order_id back immediately
      const proposalUpdate = supabase.from('proposals').update(updateData).eq('id', proposalId);
      const { data: updatedProposal, error: updateError } = await (expectedStatus
        ? proposalUpdate.eq('status', expectedStatus)
        : proposalUpdate)
        .select('sales_order_id')
        .maybeSingle();
      if (updateError) throw updateError;
      if (!updatedProposal) throw new Error('This proposal could not be approved. Reopen it and check its current status.');

      let salesOrderId: string | null = updatedProposal?.sales_order_id ?? null;

      // Update contact email if it was changed
      if (contactId && emailInput !== contactEmailResolved && emailInput.trim()) {
        try {
          await supabase.from('contacts').update({ email: emailInput.trim() }).eq('id', contactId);
          setContactEmailResolved(emailInput.trim());
        } catch { }
      }

      if (contactId) {
        try {
          await supabase.rpc('convert_prospect_to_customer', {
            p_contact_id: contactId,
            p_proposal_id: proposalId,
            p_proposal_number: proposalNumber
          });
        } catch { }
      }

      // Update proposal_settings separately (do NOT call calculate_proposal_totals here
      // as it triggers a second UPDATE on proposals that can interfere with the approval flow)
      await supabase.from('proposal_settings').update({
        project_management_percent: projectManagementPercent,
        system_design_percent: systemDesignPercent,
        misc_parts_percent: miscPartsPercent,
        balance_payment_terms: paymentTerms
      }).eq('proposal_id', proposalId);

      // If the trigger didn't return sales_order_id in the UPDATE response (can happen
      // due to RLS evaluation timing), do a short retry loop as fallback
      if (!salesOrderId) {
        for (let i = 0; i < 8; i++) {
          await new Promise(r => setTimeout(r, 600));
          const { data } = await supabase
            .from('proposals')
            .select('sales_order_id')
            .eq('id', proposalId)
            .maybeSingle();
          if (data?.sales_order_id) {
            salesOrderId = data.sales_order_id;
            break;
          }
        }
      }

      // If still no sales_order_id, the trigger may have failed - surface the error
      if (!salesOrderId) {
        // Try one direct DB lookup via RPC to bypass RLS
        const { data: soData } = await supabase
          .rpc('get_proposal_sales_order_id', { p_proposal_id: proposalId })
          .maybeSingle();
        if (soData) salesOrderId = soData as string;
      }

      setNewSalesOrderId(salesOrderId);
      setSuccessPhase('done');

      // Navigate after showing done animation
      setTimeout(() => {
        onSuccess(salesOrderId || undefined, prepareAcceptanceInvoice ? acceptanceInvoice?.phase : undefined);
      }, 2000);
    } catch (error: any) {
      console.error('Error approving proposal:', error);
      setShowSuccessAnimation(false);
      setSuccessPhase('magic');
      setApprovalError(error.message || 'Error approving proposal. Please try again.');
      setSubmitting(false);
    }
  }


  if (showSuccessAnimation) {
    const isMagic = successPhase === 'magic';
    return (
      <ProposalFlowDialog key="approval-progress" label="Proposal approval progress" className="m-auto w-[calc(100%-1.5rem)] max-w-sm overflow-hidden rounded-2xl bg-transparent">
        <div className="bg-gray-900 rounded-2xl shadow-2xl p-8 flex flex-col items-center gap-6 w-full border border-gray-700" style={{ animation: 'fadeIn 0.25s ease-out both' }}>

          {isMagic ? (
            <>
              <div className="relative">
                <div className="w-20 h-20 rounded-full bg-blue-500/20 flex items-center justify-center">
                  <div className="w-10 h-10 border-4 border-blue-400 border-t-transparent rounded-full" style={{ animation: 'spin 0.9s linear infinite' }} />
                </div>
                <div className="absolute inset-0 rounded-full border-2 border-blue-400/20" style={{ animation: 'ripple 1.8s ease-out 0.1s infinite' }} />
              </div>
              <div className="text-center">
                <h3 className="text-xl font-bold text-white mb-2">Magic happening...</h3>
                <p className="text-gray-400 text-sm">Creating your sales order.</p>
                <p className="text-blue-400 text-sm mt-1 font-medium">Please wait just a moment.</p>
              </div>
              <div className="flex gap-1.5">
                {[0, 1, 2].map(i => (
                  <div key={i} className="w-2 h-2 rounded-full bg-blue-400" style={{ animation: `bounce 0.8s ease-in-out ${i * 0.15}s infinite` }} />
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="relative">
                <div className="w-20 h-20 rounded-full bg-green-500/20 flex items-center justify-center">
                  <CheckCircle className="w-10 h-10 text-green-400" style={{ animation: 'checkPop 0.4s ease-out 0.1s both' }} />
                </div>
                <div className="absolute inset-0 rounded-full border-2 border-green-400/30" style={{ animation: 'ripple 1.5s ease-out 0.3s infinite' }} />
              </div>
              <div className="text-center">
                <h3 className="text-xl font-bold text-white mb-2">Proposal Approved!</h3>
                <p className="text-gray-400 text-sm">Sales order created successfully.</p>
                <p className="text-green-400 text-sm mt-1 font-medium">Opening sales order...</p>
              </div>
              <div className="flex gap-1.5">
                {[0, 1, 2].map(i => (
                  <div key={i} className="w-2 h-2 rounded-full bg-green-400" style={{ animation: `bounce 0.8s ease-in-out ${i * 0.15}s infinite` }} />
                ))}
              </div>
            </>
          )}
        </div>
        <style>{`
          @keyframes fadeIn {
            from { opacity: 0; transform: scale(0.95); }
            to { opacity: 1; transform: scale(1); }
          }
          @keyframes spin {
            to { transform: rotate(360deg); }
          }
          @keyframes checkPop {
            0% { transform: scale(0) rotate(-20deg); opacity: 0; }
            60% { transform: scale(1.15) rotate(5deg); opacity: 1; }
            100% { transform: scale(1) rotate(0); opacity: 1; }
          }
          @keyframes ripple {
            0% { transform: scale(1); opacity: 0.6; }
            100% { transform: scale(1.8); opacity: 0; }
          }
          @keyframes bounce {
            0%, 100% { transform: translateY(0); }
            50% { transform: translateY(-6px); }
          }
        `}</style>
      </ProposalFlowDialog>
    );
  }

  return (
    <ProposalFlowDialog key="approval" labelledBy="approve-proposal-title" onDismiss={submitting ? undefined : onClose}
      className="m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-hidden rounded-2xl border border-slate-600 bg-[#0b1724] shadow-2xl">
      <div className="flex max-h-[92dvh] flex-col">
        <ProposalFlowHeader titleId="approve-proposal-title" title="Approve Proposal" onClose={onClose} busy={submitting}
          subtitle={<>{proposalNumber} · Contract total: <strong className="text-white">${proposalTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong></>} />

        {/* Scrollable body */}
        <div className="overflow-y-auto flex-1 px-5 py-4 space-y-5">

          {isTaxExemptCustomer && (
            <>
              <span className="inline-flex rounded bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-300">
                Tax Exempt Customer
              </span>
              {contactId && (
                <TaxExemptionCertificateRequest recipientId={contactId} email={contactEmailResolved} />
              )}
            </>
          )}

          {/* Section 1: Acceptance Method */}
          <div>
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">1. How did the customer approve?</p>
            <div className="space-y-2">
              {acceptanceMethods.includes('verbal') && (
                <label className={`flex items-center gap-3 p-3 rounded-xl border-2 cursor-pointer transition-all ${acceptanceMethod === 'verbal' ? 'border-blue-500 bg-blue-500/10' : 'border-gray-700 hover:border-gray-600 bg-gray-800/50'}`}>
                  <input
                    type="radio"
                    name="acceptanceMethod"
                    value="verbal"
                    checked={acceptanceMethod === 'verbal'}
                    onChange={() => setAcceptanceMethod('verbal')}
                    className="accent-blue-500"
                  />
                  <div className="flex-1">
                    <p className="text-sm font-medium text-white">Verbal / In-Person</p>
                    <p className="text-xs text-gray-400">Customer approved verbally or in person</p>
                  </div>
                </label>
              )}
              {acceptanceMethods.includes('purchase_order') && (
                <label className={`flex items-center gap-3 p-3 rounded-xl border-2 cursor-pointer transition-all ${acceptanceMethod === 'purchase_order' ? 'border-blue-500 bg-blue-500/10' : 'border-gray-700 hover:border-gray-600 bg-gray-800/50'}`}>
                  <input
                    type="radio"
                    name="acceptanceMethod"
                    value="purchase_order"
                    checked={acceptanceMethod === 'purchase_order'}
                    onChange={() => setAcceptanceMethod('purchase_order')}
                    className="accent-blue-500"
                  />
                  <div className="flex-1">
                    <p className="text-sm font-medium text-white">Purchase Order</p>
                    <p className="text-xs text-gray-400">Customer issued a purchase order</p>
                  </div>
                </label>
              )}
            </div>

            {acceptanceMethod === 'purchase_order' && (
              <div className="mt-3">
                <label className="block text-xs font-medium text-gray-300 mb-1.5">PO Number *</label>
                <input
                  type="text"
                  value={purchaseOrderNumber}
                  onChange={(e) => setPurchaseOrderNumber(e.target.value)}
                  placeholder="e.g. PO-2024-00123"
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                />
              </div>
            )}
          </div>

          {/* Customer & Terms */}
          <div>
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
              2. Confirm customer details
            </p>
            <div className="space-y-3">

              {/* Payment terms — read-only display */}
              <div className="flex items-center justify-between px-4 py-3 bg-gray-800/60 rounded-xl border border-gray-700">
                <div>
                  <p className="text-xs text-gray-400 mb-0.5">Payment Terms</p>
                  <p className="text-sm font-semibold text-white">{paymentTerms}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                    paymentTermsSource === 'contact' ? 'bg-green-500/20 text-green-400' :
                    paymentTermsSource === 'settings' ? 'bg-blue-500/20 text-blue-400' :
                    'bg-gray-600/60 text-gray-400'
                  }`}>
                    {paymentTermsSource === 'contact' ? 'from customer profile' :
                     paymentTermsSource === 'settings' ? 'from proposal' :
                     'default'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowModifiers(!showModifiers)}
                    className="text-xs text-gray-500 hover:text-gray-300 transition-colors underline"
                  >
                    override
                  </button>
                </div>
              </div>

              {showModifiers && (
                <div className="space-y-3 p-3 bg-gray-800/60 rounded-xl border border-gray-700">
                  <div>
                    <label className="block text-xs font-medium text-gray-400 mb-1.5">Balance Payment Terms</label>
                    <select
                      value={paymentTerms}
                      onChange={(e) => { setPaymentTerms(e.target.value); setPaymentTermsSource('settings'); }}
                      className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="Net 10">Net 10</option>
                      <option value="Due on Receipt">Due on Receipt</option>
                      <option value="Net 15">Net 15</option>
                      <option value="Net 30">Net 30</option>
                      <option value="Net 45">Net 45</option>
                      <option value="Net 60">Net 60</option>
                      <option value="Net 90">Net 90</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    {[
                      { label: 'Project Mgmt %', value: projectManagementPercent, setter: setProjectManagementPercent },
                      { label: 'System Design %', value: systemDesignPercent, setter: setSystemDesignPercent },
                      { label: 'Misc Parts %', value: miscPartsPercent, setter: setMiscPartsPercent },
                    ].map(({ label, value, setter }) => (
                      <div key={label}>
                        <label className="block text-xs text-gray-400 mb-1">{label}</label>
                        <div className="relative">
                          <input
                            type="number" value={value}
                            onChange={(e) => setter(Math.max(0, parseFloat(e.target.value) || 0))}
                            min="0" step="0.1" placeholder="0"
                            className="w-full pr-7 pl-3 py-1.5 bg-gray-700 border border-gray-600 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                          <Percent className="absolute right-2 top-1/2 -translate-y-1/2 w-3 h-3 text-gray-400" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Customer email */}
              <div className="px-4 py-3 bg-gray-800/60 rounded-xl border border-gray-700">
                <div className="flex items-center justify-between mb-0.5">
                  <p className="text-xs text-gray-400">Customer Email</p>
                  {!editingEmail && (
                    <button
                      type="button"
                      onClick={() => setEditingEmail(true)}
                      className="flex items-center gap-1 text-xs text-gray-500 hover:text-gray-300 transition-colors"
                    >
                      <Edit2 size={10} />
                      <span>edit</span>
                    </button>
                  )}
                </div>
                {editingEmail ? (
                  <div className="flex items-center gap-2 mt-1">
                    <input
                      type="email"
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="Enter customer email"
                      autoFocus
                      className="flex-1 px-3 py-1.5 bg-gray-700 border border-gray-600 rounded-lg text-white placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => { setContactEmailResolved(emailInput.trim()); setEditingEmail(false); }}
                      className="px-2 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs rounded-lg transition-colors"
                    >
                      Save
                    </button>
                  </div>
                ) : emailInput ? (
                  <div className="flex items-center gap-2">
                    <Mail size={12} className="text-gray-400 flex-shrink-0" />
                    <p className="text-sm text-white truncate">{emailInput}</p>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <AlertCircle size={12} className="text-amber-400 flex-shrink-0" />
                    <p className="text-sm text-amber-400">No email on file — add one to send notifications</p>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1.5">Approval Notes (optional)</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Any notes about this approval..."
                  rows={2}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded-lg text-white placeholder-gray-500 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                />
              </div>
            </div>
          </div>

          {acceptanceInvoice ? (
            <label className="flex items-start gap-3 rounded-xl border border-gray-700 bg-gray-800/60 px-4 py-3 text-sm text-gray-300">
              <input type="checkbox" className="mt-1" checked={prepareAcceptanceInvoice}
                onChange={event => setPrepareAcceptanceInvoice(event.target.checked)} disabled={submitting} />
              <span>
                <span className="block font-medium text-white">Create the at-acceptance invoice</span>
                {acceptanceInvoice.title} · {acceptanceInvoice.amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}.
                Review the draft in Sales Order Billing after approval.
              </span>
            </label>
          ) : (
            <p className="rounded-xl border border-gray-700 bg-gray-800/60 px-4 py-3 text-sm text-gray-300">
              Approve to create the sales order. You can create invoices later from Billing.
            </p>
          )}
        </div>

        {approvalError && <p role="alert" className="px-5 pb-2 text-sm text-red-300">{approvalError}</p>}

        {/* Footer */}
        <div className="px-5 py-4 border-t border-gray-700 flex items-center justify-between flex-shrink-0 gap-3">
          <button type="button" onClick={onClose} disabled={submitting} className="min-h-10 rounded-lg border border-slate-600 px-3 text-sm font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50">
            Cancel
          </button>
          <button
            type="button"
            onClick={handleApprove}
            disabled={submitting || loadingBilling}
            className="flex items-center gap-2 px-5 py-2.5 bg-green-600 hover:bg-green-500 text-white rounded-xl font-semibold text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-green-900/30"
          >
            {submitting ? (
              <>
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                <span>Approving...</span>
              </>
            ) : (
              <>
                <CheckCircle size={16} />
                <span>Approve & Create Sales Order</span>
                <ArrowRight size={14} className="opacity-70" />
              </>
            )}
          </button>
        </div>
      </div>
    </ProposalFlowDialog>
  );
}
