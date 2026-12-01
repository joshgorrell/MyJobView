import { CompletionDialog } from '../Shared/CompletionDialog';
import { useCompletion } from '../../hooks/useCompletion';
import { useState, useEffect, useCallback, useRef } from 'react';
import { X, DollarSign, Mail, FileText, Check, CreditCard, Banknote, Building2, ChevronDown, ChevronUp, AlertCircle, CheckCircle, Info } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatCurrency } from '../../lib/utils';
import { buildBulkPaymentRows, parsePaymentCents, confirmRecordedFee, bulkBalancesUnchanged, PAYABLE_INVOICE_STATUSES, distributePaymentCents, sumPaymentCents, confirmedPaymentIds, withManualPaymentBatch, compareManualPaymentBatch, exceedsAtomicManualAllocationLimit, paymentAllocationPreview, exceedsPaymentRowLimit } from '../../lib/bulkPaymentFeeAllocation';
import { calculateConvenienceFee, ConvenienceFeeSettings } from '../../lib/convenienceFee';

interface OpenInvoice {
  id: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string | null;
  total: number;
  amount_paid: number;
  amount_due: number;
  status: string;
}

interface AllocationRow extends OpenInvoice {
  allocation: string;
}

interface ApplyBulkPaymentModalProps {
  contactId: string;
  contactName: string;
  onClose: () => void;
  onSuccess: () => void;
}

const METHOD_OPTIONS = [
  { value: 'cash', label: 'Cash', icon: Banknote },
  { value: 'check', label: 'Check', icon: FileText },
  { value: 'credit_card', label: 'Credit Card', icon: CreditCard },
  { value: 'bank_transfer', label: 'ACH / Bank Transfer', icon: Building2 },
];

export function ApplyBulkPaymentModal({ contactId, contactName, onClose, onSuccess }: ApplyBulkPaymentModalProps) {
  const completion = useCompletion(onSuccess);
  const [invoices, setInvoices] = useState<OpenInvoice[]>([]);
  const [allocations, setAllocations] = useState<AllocationRow[]>([]);
  const [totalAmount, setTotalAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().split('T')[0]);
  const [paymentMethod, setPaymentMethod] = useState('check');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [previewSelection, setPreviewSelection] = useState<{ contactId: string; paymentIds: string[] } | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<{ selection: NonNullable<typeof previewSelection>; html: string } | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [contactEmail, setContactEmail] = useState('');
  const [sendReceipt, setSendReceipt] = useState(false);
  const [customMessage, setCustomMessage] = useState('');
  const [showMethodPicker, setShowMethodPicker] = useState(false);

  const submittingRef = useRef(false);
  const [loadedOrganizationId, setLoadedOrganizationId] = useState<string | null>(null);
  const [loadedContactId, setLoadedContactId] = useState<string | null>(null);
  const [recordedGross, setRecordedGross] = useState('');
  const [feeSettings, setFeeSettings] = useState<ConvenienceFeeSettings | null>(null);
  const [paymentProcessor, setPaymentProcessor] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadData() {
      setLoading(true);
      setError('');
      setSavedNotice(null);
      setPreviewSelection(null);
      setReceiptPreview(null);
      setPreviewError('');
      setLoadedContactId(null);
      setLoadedOrganizationId(null);
      setInvoices([]);
      setAllocations([]);
      setFeeSettings(null);
      setPaymentProcessor(null);
      setContactEmail('');
      setSendReceipt(false);
      setRecordedGross('');
      setTotalAmount('');
      try {
        const { data: contact, error: contactError } = await supabase
          .from('contacts').select('email, organization_id').eq('id', contactId).maybeSingle();
        if (contactError || !contact?.organization_id) throw new Error('Contact dealer unavailable');
        const organizationId = contact.organization_id;
        const [invoicesResult, settingsResult, orgResult] = await Promise.all([
          supabase.from('invoices')
            .select('id, invoice_number, invoice_date, due_date, total, amount_paid, amount_due, status')
            .eq('contact_id', contactId).eq('organization_id', organizationId)
            .in('status', [...PAYABLE_INVOICE_STATUSES]).gt('amount_due', 0).order('invoice_date', { ascending: true }),
          supabase.from('company_settings')
            .select('cc_convenience_fee_enabled, cc_convenience_fee_type, cc_convenience_fee_percentage, cc_convenience_fee_flat_amount, cc_convenience_fee_label')
            .eq('organization_id', organizationId).maybeSingle(),
          supabase.from('organizations').select('payment_processor').eq('id', organizationId).maybeSingle(),
        ]);
        if (invoicesResult.error || settingsResult.error || orgResult.error || !settingsResult.data || !orgResult.data)
          throw new Error('Invoice or dealer payment settings unavailable');
        if (cancelled) return;
        const openInvoices = invoicesResult.data || [];
        setInvoices(openInvoices);
        setAllocations(openInvoices.map(inv => ({ ...inv, allocation: '' })));
        setContactEmail(contact.email || '');
        setSendReceipt(Boolean(contact.email));
        setFeeSettings(settingsResult.data as ConvenienceFeeSettings);
        setPaymentProcessor(orgResult.data.payment_processor || null);
        setLoadedOrganizationId(organizationId);
        setLoadedContactId(contactId);
      } catch (err) {
        if (!cancelled) {
          console.error('Error loading data:', err);
          setError('Unable to load invoices and dealer payment settings. Close and reopen this form to try again.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void loadData();
    return () => { cancelled = true; };
  }, [contactId]);

  const principalCentsEntered = parsePaymentCents(totalAmount);
  const outstandingCents = sumPaymentCents(invoices.map(inv => inv.amount_due));
  const totalAllocationCents = sumPaymentCents(allocations.map(row => row.allocation.trim() === '' ? '0' : row.allocation));
  const totalEntered = (principalCentsEntered ?? 0) / 100;
  const totalOutstanding = (outstandingCents ?? 0) / 100;
  const totalAllocated = (totalAllocationCents ?? 0) / 100;
  const remaining = ((principalCentsEntered ?? 0) - (totalAllocationCents ?? 0)) / 100;

  const feeResult = calculateConvenienceFee(totalEntered, paymentMethod, feeSettings);
  // A configured fee is only a quote, not evidence of a collected fee.
  const quotedFee = feeResult.feeAmount;
  const confirmedFeeCents = confirmRecordedFee(principalCentsEntered, Math.round(quotedFee * 100), recordedGross);
  const validGross = confirmedFeeCents !== null;
  const convenienceFee = quotedFee > 0 ? (confirmedFeeCents ?? 0) / 100 : 0;

  const autoDistribute = useCallback((amount: string) => {
    setAllocations(prev => {
      const amounts = distributePaymentCents(amount, prev.map(row => row.amount_due));
      return prev.map((row, index) => ({ ...row, allocation: amounts[index] }));
    });
  }, []);

  function handleTotalAmountChange(val: string) {
    setRecordedGross('');
    setTotalAmount(val);
    autoDistribute(val);
  }

  function handleFillAll() {
    if (outstandingCents === null) return;
    const val = totalOutstanding.toFixed(2);
    setRecordedGross('');
    setTotalAmount(val);
    autoDistribute(val);
  }

  function handleAllocationChange(invoiceId: string, val: string) {
    setAllocations(prev => prev.map(row => row.id === invoiceId ? { ...row, allocation: val } : row));
  }

  function handleFillInvoice(invoiceId: string) {
    const row = allocations.find(r => r.id === invoiceId);
    if (!row) return;
    handleAllocationChange(invoiceId, row.amount_due.toFixed(2));
  }

  const hasOverAllocation = allocations.some(row => {
    const preview = paymentAllocationPreview(row.amount_due, row.allocation);
    return !preview || preview.excess > 0;
  });

  const invalidCurrency = principalCentsEntered === null || totalAllocationCents === null || outstandingCents === null;
  const allocationExceedsTotal = principalCentsEntered !== null && totalAllocationCents !== null && totalAllocationCents > principalCentsEntered;
  const feeAllocationIncomplete = quotedFee > 0 && principalCentsEntered !== totalAllocationCents;
  const batchTooLarge = exceedsAtomicManualAllocationLimit(paymentMethod, allocations.map(row => row.allocation));
  const rowTooLarge = !invalidCurrency && exceedsPaymentRowLimit(
    allocations.map(row => parsePaymentCents(row.allocation) ?? 0).filter(cents => cents > 0),
    Math.round(convenienceFee * 100),
  );
  const canSubmit = Boolean(loadedOrganizationId) && loadedContactId === contactId && !loading && !invalidCurrency && !batchTooLarge && !rowTooLarge && (quotedFee <= 0 || validGross) && !feeAllocationIncomplete && totalEntered > 0 && totalAllocated > 0 && !hasOverAllocation && !allocationExceedsTotal && !submitting && (paymentMethod !== 'check' || referenceNumber.trim() !== '');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit || submittingRef.current) return;
    submittingRef.current = true;
    setError('');
    setSubmitting(true);

    const rows = allocations.filter(row => (parsePaymentCents(row.allocation) ?? 0) > 0);

    let writeAttempted = false;
    let batchId: string | null = null;
    let expectedBatch: ReturnType<typeof withManualPaymentBatch> | null = null;
    try {
      // Advisory stale-snapshot check. A future transactional writer must enforce this under locks.
      const { data: latest, error: latestError } = await supabase.from('invoices')
        .select('id, amount_due, status')
        .eq('organization_id', loadedOrganizationId!)
        .eq('contact_id', contactId)
        .in('id', rows.map(row => row.id));
      if (latestError || !latest || !bulkBalancesUnchanged(rows, latest)) {
        setLoadedContactId(null);
        throw new Error('Invoice balances or statuses changed. Close and reopen this form before recording payment.');
      }

      const paymentNotes = convenienceFee > 0
        ? `${notes ? notes + '\n\n' : ''}${feeResult.label}: ${formatCurrency(convenienceFee)}`
        : notes || null;

      const usesProcessor = (paymentMethod === 'credit_card' || paymentMethod === 'bank_transfer') && paymentProcessor;
      // One insert statement: either all payment rows are recorded or none are.
      // Existing database triggers own invoice balances.
      const principalCents=rows.map(row=>parsePaymentCents(row.allocation)!);
      const paymentRows = buildBulkPaymentRows(rows.map(row => row.id), principalCents, Math.round(convenienceFee*100), {
        organizationId: loadedOrganizationId!,
        paymentDate,
        paymentMethod,
        referenceNumber: referenceNumber || null,
        notes: paymentNotes,
        paymentProcessor: usesProcessor ? paymentProcessor : null,
      });
      batchId = crypto.randomUUID();
      const batchRows = withManualPaymentBatch(paymentRows, batchId);
      expectedBatch = batchRows;
      writeAttempted = true;
      const ledgerFields = 'id,invoice_id,organization_id,company_id,manual_payment_batch_id,amount,convenience_fee_amount,payment_date,payment_method,reference_number,notes,payment_processor';
      // Draft staging integration: cash/check only; processor-backed methods retain existing recording path.
      const atomicManual = convenienceFee === 0 && ['cash', 'check'].includes(paymentMethod);
      if (atomicManual) {
        const { error: transactionError } = await supabase.rpc('record_manual_invoice_payment_batch', {
          p_batch_id: batchId,
          p_contact_id: contactId,
          p_method: paymentMethod,
          p_date: paymentDate,
          p_reference: referenceNumber || null,
          p_notes: paymentNotes,
          p_allocations: rows.map((row, index) => ({ invoice_id: row.id, principal_cents: principalCents[index], expected_due_cents: parsePaymentCents(String(row.amount_due)) })),
        });
        if (transactionError) throw transactionError;
      }
      const {data: recorded, error: paymentError} = atomicManual
        ? await supabase.from('payments').select(ledgerFields).eq('organization_id', loadedOrganizationId!).eq('manual_payment_batch_id', batchId)
        : await supabase.from('payments').insert(batchRows).select(ledgerFields);
      if(paymentError)throw paymentError;
      if (compareManualPaymentBatch(batchRows, recorded ?? []).status !== 'matched') throw new Error('Payment batch confirmation incomplete');
      const paymentByInvoice = confirmedPaymentIds(rows.map(row => row.id), recorded);
      if (!paymentByInvoice) throw new Error('Payment confirmation incomplete');

      if (convenienceFee > 0 || !sendReceipt || !contactEmail) {
        const paymentIds = [...paymentByInvoice.values()];
        if (paymentIds.length <= 100) setPreviewSelection({ contactId, paymentIds });
        setSavedNotice(convenienceFee > 0
          ? 'Payment recorded. Receipt delivery for fee-bearing payments remains unavailable.'
          : 'Payment recorded. No receipt email was requested or sent.');
        return;
      }

      if (convenienceFee === 0 && sendReceipt && contactEmail) {
        const bulkSummary = rows.map(row => ({
          paymentId: paymentByInvoice.get(row.id),
          invoiceId: row.id,
          invoiceNumber: row.invoice_number,
          amountApplied: parsePaymentCents(row.allocation)! / 100,
          previousAmountDue: row.amount_due,
          newBalance: paymentAllocationPreview(row.amount_due, row.allocation)!.remaining / 100,
        }));

        try {
          const { data: receiptResult, error: receiptError } = await supabase.functions.invoke('send-payment-receipt', {
            body: {
              bulkMode: true,
              contactId,
              contactEmail,
              contactName,
              totalPaid: totalAllocated,
              paymentMethod,
              paymentDate,
              referenceNumber: referenceNumber || undefined,
              bulkSummary,
              customMessage: customMessage.trim() || undefined,
            },
          });
          if (receiptError) throw receiptError;
          if (receiptResult?.deliveryStatus !== 'accepted') {
            if (paymentByInvoice.size <= 100) setPreviewSelection({ contactId, paymentIds: [...paymentByInvoice.values()] });
            setSavedNotice(receiptResult?.deliveryStatus === 'skipped'
              ? 'Payment recorded. No receipt was sent because the customer email address was unavailable.'
              : 'Payment recorded. Receipt delivery could not be confirmed. Review payment history before attempting to resend the receipt.');
            return;
          }
        } catch (emailErr) {
          console.error('Error sending bulk receipt:', emailErr);
          if (paymentByInvoice.size <= 100) setPreviewSelection({ contactId, paymentIds: [...paymentByInvoice.values()] });
          setSavedNotice('Payment recorded. Receipt delivery could not be confirmed. Review payment history before attempting to resend the receipt.');
          return;
        }
      }

      completion.complete();
    } catch (err) {
      console.error('Error recording bulk payment:', err);
      if (writeAttempted) {
        // An ambiguous response is not evidence of failure. Reconcile read-only by the original batch identity.
        if (batchId && expectedBatch && loadedOrganizationId) {
          try {
            const { data: persisted, error: reconciliationError } = await supabase.from('payments')
              .select('id,invoice_id,organization_id,company_id,manual_payment_batch_id,amount,convenience_fee_amount,payment_date,payment_method,reference_number,notes,payment_processor')
              .eq('organization_id', loadedOrganizationId)
              .eq('manual_payment_batch_id', batchId);
            const confirmation = compareManualPaymentBatch(expectedBatch, persisted ?? []);
            if (!reconciliationError && confirmation.status === 'matched') {
              // Do not resend receipts during recovery; staff can review the recorded payment.
              if (confirmation.paymentIds.length <= 100) setPreviewSelection({ contactId, paymentIds: confirmation.paymentIds });
              setSavedNotice('Payment recorded and verified. No receipt was sent during recovery. Review payment history if a receipt is needed.');
              return;
            }
          } catch (reconciliationError) {
            console.error('Error checking recorded payment batch:', reconciliationError);
          }
        }
        setLoadedContactId(null);
        setError(`Payment confirmation unavailable. Review the payment history before recording this payment again. Batch reference: ${batchId}`);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to record payment');
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function loadReceiptPreview() {
    if (!previewSelection || previewSelection.contactId !== contactId || previewLoading) return;
    setPreviewLoading(true);
    setPreviewError('');
    try {
      const { data, error: previewFailure } = await supabase.functions.invoke('send-payment-receipt', {
        body: { bulkMode: true, previewOnly: true, contactId: previewSelection.contactId, paymentIds: previewSelection.paymentIds },
      });
      if (previewFailure || data?.previewOnly !== true || typeof data.html !== 'string') throw new Error('Preview unavailable');
      setReceiptPreview({ selection: previewSelection, html: data.html });
    } catch {
      setPreviewError('Receipt preview unavailable. The payment is already recorded; review payment history before trying again.');
    } finally {
      setPreviewLoading(false);
    }
  }

  function requestClose() {
    if (!submittingRef.current) onClose();
  }

  const selectedMethod = METHOD_OPTIONS.find(m => m.value === paymentMethod);
  const SelectedIcon = selectedMethod?.icon || DollarSign;

  if (savedNotice) return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" aria-label="Payment recorded" className="w-full max-w-md bg-white rounded-2xl p-6 shadow-xl">
        <h2 className="text-lg font-bold text-gray-900">Payment recorded</h2>
        <p role="status" className="mt-3 text-sm text-gray-700">{savedNotice}</p>
        {previewSelection?.contactId === contactId && (
          <div className="mt-4 space-y-3">
            <button type="button" disabled={previewLoading} onClick={loadReceiptPreview} className="w-full rounded-xl border border-gray-300 py-2 font-semibold">
              {previewLoading ? 'Loading preview…' : 'Preview receipt (no email)'}
            </button>
            {previewError && <p role="alert" className="text-sm text-red-700">{previewError}</p>}
            {receiptPreview && receiptPreview.selection === previewSelection && <iframe title="Recorded payment receipt preview" sandbox="" referrerPolicy="no-referrer" srcDoc={receiptPreview.html} className="w-full h-64 border rounded-lg" />}
          </div>
        )}
        <button type="button" onClick={completion.finish} className="mt-5 w-full rounded-xl bg-green-600 text-white py-3 font-semibold">Continue</button>
      </div>
    </div>
  );

  if (completion.completed) return <CompletionDialog title="Payment applied!" theme="emerald" kind="payment" onContinue={completion.finish} />;

  return (
    <div
      className="fixed inset-0 bg-black/60 z-50 flex flex-col justify-end sm:items-center sm:justify-center sm:p-4"
      onClick={e => { if (e.target === e.currentTarget) requestClose(); }}
    >
      <div className="bg-white w-full sm:max-w-2xl sm:rounded-2xl rounded-t-2xl shadow-2xl flex flex-col max-h-[94vh] sm:max-h-[92vh]">

        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-5 pb-4 border-b border-gray-100 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 bg-green-100 rounded-xl flex items-center justify-center shrink-0">
              <DollarSign className="w-6 h-6 text-green-600" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-gray-900 leading-tight">Apply Payment</h2>
              <p className="text-sm text-gray-500 truncate">{contactName}</p>
            </div>
          </div>
          <button
            onClick={requestClose}
            disabled={submitting}
            aria-label="Close payment form"
            className="w-9 h-9 flex items-center justify-center text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-full transition-colors touch-manipulation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading ? (
          <div className="flex-1 flex items-center justify-center py-16">
            <div className="text-center">
              <div className="w-10 h-10 border-4 border-green-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
              <p className="text-sm text-gray-500">Loading open invoices...</p>
            </div>
          </div>
        ) : loadedContactId !== contactId ? (
          <div role="alert" className="flex-1 p-6 text-center text-red-700">{error || 'Dealer payment settings are unavailable.'}</div>
        ) : invoices.length === 0 ? (
          <div className="flex-1 flex items-center justify-center py-16 px-6 text-center">
            <div>
              <CheckCircle className="w-12 h-12 text-green-400 mx-auto mb-3" />
              <p className="text-gray-700 font-semibold">No open invoices</p>
              <p className="text-sm text-gray-400 mt-1">{contactName} has no unpaid invoices.</p>
            </div>
          </div>
        ) : (
          <form id="bulk-payment-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto overscroll-contain">
            <fieldset disabled={submitting} className="min-w-0 px-5 py-5 space-y-6">

              {error && (
                <div className="flex items-start gap-2.5 p-3.5 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  {error}
                </div>
              )}

              {/* Outstanding summary banner */}
              <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex items-center justify-between">
                <div>
                  <p className="text-xs text-blue-600 font-medium uppercase tracking-wide">Total Outstanding</p>
                  <p className="text-2xl font-bold text-blue-900">{formatCurrency(totalOutstanding)}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-blue-600 font-medium uppercase tracking-wide">Open Invoices</p>
                  <p className="text-2xl font-bold text-blue-900">{invoices.length}</p>
                </div>
              </div>

              {/* Total payment amount */}
              <div>
                <label className="block text-sm font-semibold text-gray-800 mb-2">
                  Amount to Apply to Invoices <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 font-medium text-lg">$</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={totalAmount}
                    onChange={e => handleTotalAmountChange(e.target.value)}
                    required
                    className="w-full pl-9 pr-4 py-3.5 border border-gray-300 rounded-xl focus:ring-2 focus:ring-green-500 focus:border-transparent text-lg font-semibold touch-manipulation"
                    placeholder="0.00"
                    inputMode="decimal"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleFillAll}
                  disabled={outstandingCents === null}
                  className="mt-2.5 w-full py-2.5 bg-slate-700 hover:bg-slate-800 active:bg-slate-900 rounded-xl text-sm font-semibold text-white transition-colors touch-manipulation"
                >
                  Pay All Open — {formatCurrency(totalOutstanding)}
                </button>
              </div>

              {/* Convenience fee */}
              {quotedFee > 0 && (
                <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 text-sm space-y-1.5">
                  <p className="font-semibold text-amber-900">{feeResult.label}</p>
                  <div className="flex justify-between text-amber-800">
                    <span>Payment Amount</span>
                    <span>{formatCurrency(totalEntered)}</span>
                  </div>
                  <div className="flex justify-between text-amber-800">
                    <span>Fee ({feeSettings?.cc_convenience_fee_type === 'percentage' ? `${((feeSettings?.cc_convenience_fee_percentage || 0) * 100).toFixed(2)}%` : 'Flat'})</span>
                    <span>{formatCurrency(quotedFee)}</span>
                  </div>
                  <div className="flex justify-between font-bold pt-1.5 border-t border-amber-300 text-amber-900 text-base">
                    <span>Estimated total with fee</span>
                    <span>{formatCurrency(totalEntered + quotedFee)}</span>
                  </div>
                  <label className="block font-medium mt-3" htmlFor="bulk-recorded-gross">Actual total collected, including any fee</label>
                  <input id="bulk-recorded-gross" type="number" min="0.01" step="0.01" required
                    value={recordedGross} onChange={e => setRecordedGross(e.target.value)}
                    className="w-full rounded-lg border border-amber-300 px-3 py-2" />
                  <p>Enter the actual transaction total. Record a fee only if it was collected on an eligible payment. This form does not charge the customer.</p>
                  {recordedGross !== '' && !validGross && <p role="alert">The total must match the invoice amount or the invoice amount plus the configured fee.</p>}
                </div>
              )}

              {rowTooLarge && <p role="alert" className="text-sm text-red-700">Payment including any collected fee exceeds the supported amount for an invoice. Reduce the allocation before recording.</p>}
              {batchTooLarge && <p role="alert" className="text-sm text-red-700">Cash and check payments can cover up to 100 invoices in one batch. Reduce the number of selected invoices before recording.</p>}
              {feeAllocationIncomplete && <p role="alert" className="text-sm text-amber-900">Allocate the entire payment before recording a total confirmed against the configured fee.</p>}
              {/* Payment method */}
              <div>
                <label className="block text-sm font-semibold text-gray-800 mb-2">Payment Method <span className="text-red-500">*</span></label>
                <button
                  type="button"
                  onClick={() => setShowMethodPicker(v => !v)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 border-2 border-gray-200 rounded-xl text-sm font-medium text-gray-800 hover:border-gray-300 transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <SelectedIcon className="w-4 h-4 text-gray-500" />
                    {selectedMethod?.label}
                  </div>
                  {showMethodPicker ? <ChevronUp className="w-4 h-4 text-gray-400" /> : <ChevronDown className="w-4 h-4 text-gray-400" />}
                </button>
                {showMethodPicker && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {METHOD_OPTIONS.map(opt => {
                      const Icon = opt.icon;
                      const selected = paymentMethod === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => { setRecordedGross(''); setPaymentMethod(opt.value); setShowMethodPicker(false); }}
                          className={`flex items-center gap-2.5 px-3 py-3 rounded-xl border-2 text-sm font-medium transition-all touch-manipulation ${
                            selected
                              ? 'border-green-500 bg-green-50 text-green-700'
                              : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                          }`}
                        >
                          <Icon className={`w-4 h-4 shrink-0 ${selected ? 'text-green-600' : 'text-gray-400'}`} />
                          <span className="truncate">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Processor info note for CC/ACH */}
              {(paymentMethod === 'credit_card' || paymentMethod === 'bank_transfer') && (
                <div className={`flex items-start gap-2.5 p-3 rounded-xl text-sm ${
                  paymentProcessor
                    ? 'bg-blue-50 border border-blue-200 text-blue-800'
                    : 'bg-amber-50 border border-amber-200 text-amber-800'
                }`}>
                  <Info className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>
                    {paymentProcessor
                      ? <>Processed via <strong className="capitalize">{paymentProcessor.replace('_', '.')}</strong>. Record the transaction here after payment is collected.</>
                      : <>No payment processor configured. Go to Admin &gt; Integrations &gt; Payment Processor to set one up.</>
                    }
                  </span>
                </div>
              )}

              {/* Date and reference */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-gray-800 mb-2">Payment Date <span className="text-red-500">*</span></label>
                  <input
                    type="date"
                    value={paymentDate}
                    onChange={e => setPaymentDate(e.target.value)}
                    required
                    className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-green-500 focus:border-transparent text-sm touch-manipulation"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-800 mb-2">
                    {paymentMethod === 'check' ? (
                      <>Check # <span className="text-red-500">*</span></>
                    ) : (
                      <>Reference # <span className="text-gray-400 font-normal ml-1 text-xs">optional</span></>
                    )}
                  </label>
                  <input
                    type="text"
                    value={referenceNumber}
                    onChange={e => setReferenceNumber(e.target.value)}
                    required={paymentMethod === 'check'}
                    placeholder={paymentMethod === 'check' ? 'Enter check number' : 'Transaction ID, etc.'}
                    className={`w-full px-4 py-3 border rounded-xl focus:ring-2 focus:ring-green-500 focus:border-transparent text-sm touch-manipulation ${
                      paymentMethod === 'check' ? 'border-gray-400 font-semibold' : 'border-gray-300'
                    }`}
                  />
                </div>
              </div>

              {/* Invoice allocation table */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-semibold text-gray-800">Invoice Allocations</h3>
                  <span className="text-xs text-gray-400">Oldest first — edit any amount below</span>
                </div>

                <div className="border border-gray-200 rounded-xl overflow-hidden">
                  <div className="hidden sm:grid grid-cols-[1fr_auto_auto_auto] gap-0 bg-gray-50 border-b border-gray-200 px-4 py-2.5 text-xs font-semibold text-gray-600 uppercase tracking-wide">
                    <span>Invoice</span>
                    <span className="text-right pr-4">Amount Due</span>
                    <span className="text-right pr-4">Apply</span>
                    <span className="text-right">Balance</span>
                  </div>
                  <div className="divide-y divide-gray-100">
                    {allocations.map((row, idx) => {
                      const preview = paymentAllocationPreview(row.amount_due, row.allocation);
                      const alloc = (preview?.applied ?? 0) / 100;
                      const newBalance = (preview?.remaining ?? 0) / 100;
                      const overAllocated = (preview?.excess ?? 0) > 0;
                      return (
                        <div key={row.id} className={`px-4 py-3 ${overAllocated ? 'bg-red-50' : idx % 2 === 0 ? 'bg-white' : 'bg-gray-50/50'}`}>
                          {/* Mobile layout */}
                          <div className="sm:hidden space-y-2">
                            <div className="flex items-center justify-between">
                              <div>
                                <span className="text-sm font-semibold text-gray-900">#{row.invoice_number}</span>
                                <span className="ml-2 text-xs text-gray-400">{new Date(row.invoice_date).toLocaleDateString()}</span>
                              </div>
                              <span className="text-xs font-semibold text-gray-700">{formatCurrency(row.amount_due)} due</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <div className="relative flex-1">
                                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  value={row.allocation}
                                  onChange={e => handleAllocationChange(row.id, e.target.value)}
                                  placeholder="0.00"
                                  inputMode="decimal"
                                  className={`w-full pl-7 pr-3 py-2 border rounded-lg text-sm font-semibold focus:ring-2 focus:ring-green-500 focus:border-transparent touch-manipulation ${overAllocated ? 'border-red-400 bg-red-50' : 'border-gray-300'}`}
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => handleFillInvoice(row.id)}
                                className="px-2.5 py-2 text-xs font-medium bg-gray-100 hover:bg-gray-200 rounded-lg text-gray-600 whitespace-nowrap"
                              >
                                Full
                              </button>
                            </div>
                            {overAllocated && (
                              <p className="text-xs text-red-600 font-medium flex items-center gap-1">
                                <AlertCircle className="w-3 h-3" /> Exceeds amount due by {formatCurrency((preview?.excess ?? 0) / 100)}
                              </p>
                            )}
                            {alloc > 0 && !overAllocated && (
                              <p className="text-xs text-gray-500">Balance after: <span className={`font-semibold ${newBalance <= 0 ? 'text-green-600' : 'text-gray-700'}`}>{formatCurrency(newBalance)}</span></p>
                            )}
                          </div>

                          {/* Desktop layout */}
                          <div className="hidden sm:grid grid-cols-[1fr_auto_auto_auto] gap-0 items-center">
                            <div>
                              <div className="text-sm font-semibold text-gray-900">#{row.invoice_number}</div>
                              <div className="text-xs text-gray-400 mt-0.5">{new Date(row.invoice_date).toLocaleDateString()}{row.due_date ? ` · Due ${new Date(row.due_date).toLocaleDateString()}` : ''}</div>
                            </div>
                            <div className="text-right pr-4">
                              <span className="text-sm font-semibold text-gray-700">{formatCurrency(row.amount_due)}</span>
                            </div>
                            <div className="pr-4">
                              <div className="flex items-center gap-1.5">
                                <div className="relative">
                                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    value={row.allocation}
                                    onChange={e => handleAllocationChange(row.id, e.target.value)}
                                    placeholder="0.00"
                                    inputMode="decimal"
                                    className={`w-28 pl-6 pr-2 py-2 border rounded-lg text-sm font-semibold focus:ring-2 focus:ring-green-500 focus:border-transparent touch-manipulation ${overAllocated ? 'border-red-400 bg-red-50' : 'border-gray-200'}`}
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleFillInvoice(row.id)}
                                  className="px-2 py-2 text-xs font-medium bg-gray-100 hover:bg-gray-200 rounded-lg text-gray-600 whitespace-nowrap"
                                >
                                  Full
                                </button>
                              </div>
                              {overAllocated && (
                                <p className="text-xs text-red-600 font-medium mt-1 flex items-center gap-1">
                                  <AlertCircle className="w-3 h-3" /> Over by {formatCurrency(alloc - row.amount_due)}
                                </p>
                              )}
                            </div>
                            <div className="text-right">
                              <span className={`text-sm font-semibold ${newBalance <= 0 && alloc > 0 ? 'text-green-600' : 'text-gray-700'}`}>
                                {alloc > 0 ? formatCurrency(newBalance) : '—'}
                              </span>
                              {newBalance <= 0 && alloc > 0 && (
                                <div className="text-xs text-green-600 font-medium">Paid in full</div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Internal notes */}
              <div>
                <label className="block text-sm font-semibold text-gray-800 mb-2">Internal Notes</label>
                <textarea
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  rows={2}
                  placeholder="Optional"
                  className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-green-500 focus:border-transparent text-sm resize-none touch-manipulation"
                />
              </div>

              {/* Fee-bearing receipts require server-side ledger reconciliation before enabling. */}
              {convenienceFee > 0 ? (
                <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Combined receipt is unavailable for payments with a recorded fee until receipt reconciliation is validated.</p>
              ) : (
              <div className={`rounded-xl border-2 transition-colors ${sendReceipt ? 'bg-green-50 border-green-300' : 'bg-gray-50 border-gray-200'}`}>
                <button
                  type="button"
                  onClick={() => setSendReceipt(v => !v)}
                  disabled={!contactEmail}
                  className="w-full flex items-center gap-3 p-4 text-left disabled:opacity-50 disabled:cursor-not-allowed touch-manipulation"
                >
                  <div className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 transition-colors ${sendReceipt ? 'border-green-500 bg-green-500' : 'border-gray-400 bg-white'}`}>
                    {sendReceipt && <Check className="w-4 h-4 text-white" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <Mail className="w-4 h-4 text-green-600 shrink-0" />
                      <span className="text-sm font-semibold text-gray-900">Send payment receipt</span>
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5 ml-6 leading-relaxed">
                      {contactEmail
                        ? <><span className="text-gray-700 font-medium">{contactEmail}</span> will receive a combined receipt</>
                        : 'No email address on file for this contact'
                      }
                    </p>
                  </div>
                </button>
                {sendReceipt && contactEmail && (
                  <div className="px-4 pb-4 pt-1 border-t border-green-200">
                    <label className="block text-xs font-semibold text-gray-600 mb-1.5 mt-2">
                      Personal note <span className="text-gray-400 font-normal">(optional)</span>
                    </label>
                    <textarea
                      value={customMessage}
                      onChange={e => setCustomMessage(e.target.value)}
                      rows={2}
                      placeholder="e.g. Thank you for the payment!"
                      className="w-full px-3 py-2.5 border border-gray-300 rounded-xl focus:ring-2 focus:ring-green-500 focus:border-transparent text-sm resize-none"
                    />
                  </div>
                )}
              </div>

              )}
              <div className="h-2" />
            </fieldset>
          </form>
        )}

        {/* Sticky footer tally + actions */}
        {!loading && loadedContactId === contactId && invoices.length > 0 && (
          <div className="border-t border-gray-100 bg-white shrink-0">
            {/* Tally bar */}
            <div className="px-5 py-3 bg-gray-50 border-b border-gray-100 grid grid-cols-3 gap-2 text-center">
              <div>
                <div className="text-xs text-gray-400 font-medium">Entered</div>
                <div className="text-sm font-bold text-gray-900">{formatCurrency(totalEntered)}</div>
              </div>
              <div>
                <div className="text-xs text-gray-400 font-medium">Allocated</div>
                <div className={`text-sm font-bold ${allocationExceedsTotal ? 'text-red-600' : 'text-gray-900'}`}>{formatCurrency(totalAllocated)}</div>
              </div>
              <div>
                <div className="text-xs text-gray-400 font-medium">Unallocated</div>
                <div className={`text-sm font-bold ${remaining < -0.005 ? 'text-red-600' : remaining > 0.005 ? 'text-amber-600' : 'text-green-600'}`}>
                  {formatCurrency(Math.abs(remaining))}{remaining < -0.005 ? ' over' : remaining > 0.005 ? ' left' : ''}
                </div>
              </div>
            </div>
            {/* Validation messages */}
            {((invalidCurrency && totalAmount.trim() !== '') || hasOverAllocation || allocationExceedsTotal) && (
              <div className="px-5 py-2 flex items-center gap-2 text-xs text-red-600 bg-red-50 border-b border-red-100">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                {invalidCurrency ? 'Enter valid currency amounts with no more than two decimal places.' : hasOverAllocation ? 'One or more allocations are negative or exceed the invoice amount due.' : 'Total allocations exceed the payment amount entered.'}
              </div>
            )}
            {/* Action buttons */}
            <div className="px-5 pb-5 pt-3">
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={requestClose}
                  disabled={submitting}
                  className="py-3.5 border-2 border-gray-300 text-gray-700 rounded-xl font-semibold hover:bg-gray-50 active:bg-gray-100 transition-colors disabled:opacity-50 text-sm touch-manipulation"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  form="bulk-payment-form"
                  disabled={!canSubmit}
                  className="py-3.5 bg-green-600 text-white rounded-xl font-bold hover:bg-green-700 active:bg-green-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-sm touch-manipulation"
                >
                  {submitting
                    ? 'Saving...'
                    : `Record ${formatCurrency(totalAllocated + convenienceFee)}`
                  }
                </button>
              </div>
              <div style={{ height: 'env(safe-area-inset-bottom, 0px)' }} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
