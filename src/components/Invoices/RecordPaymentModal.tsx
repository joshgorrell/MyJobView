import { CompletionDialog } from '../Shared/CompletionDialog';
import { useCompletion } from '../../hooks/useCompletion';
import { useState, useEffect, useRef } from 'react';
import { X, DollarSign, Mail, FileText, Check, CreditCard, Banknote, Building2, Info } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatCurrency } from '../../lib/utils';
import { buildBulkPaymentRows, parsePaymentCents, confirmRecordedFee, exceedsPaymentRowLimit, isPayableInvoiceStatus, withManualPaymentBatch, compareManualPaymentBatch } from '../../lib/bulkPaymentFeeAllocation';
import { calculateConvenienceFee, ConvenienceFeeSettings } from '../../lib/convenienceFee';

interface RecordPaymentModalProps {
  invoice: {
    id: string;
    invoice_number: string | null;
    contact_id: string | null;
    total: number;
    amount_paid: number;
    amount_due: number;
    contact_email?: string;
  };
  onClose: () => void;
  onSuccess: () => void;
}

const METHOD_OPTIONS = [
  { value: 'cash', label: 'Cash', icon: Banknote },
  { value: 'check', label: 'Check', icon: FileText },
  { value: 'credit_card', label: 'Credit Card', icon: CreditCard },
  { value: 'bank_transfer', label: 'ACH / Bank Transfer', icon: Building2 },
];

export function RecordPaymentModal({ invoice, onClose, onSuccess }: RecordPaymentModalProps) {
  const completion = useCompletion(onSuccess);
  const [amount, setAmount] = useState(invoice.amount_due.toFixed(2));
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().split('T')[0]);
  const [paymentMethod, setPaymentMethod] = useState('check');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [previewSelection, setPreviewSelection] = useState<{ invoiceId: string; contactId: string; paymentIds: string[] } | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<{ selection: NonNullable<typeof previewSelection>; html: string } | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [error, setError] = useState('');

  const submittingRef = useRef(false);
  const [loadedInvoice, setLoadedInvoice] = useState<{ id: string; organizationId: string; contactId: string | null } | null>(null);
  const [recordedGross, setRecordedGross] = useState('');
  const [feeSettings, setFeeSettings] = useState<ConvenienceFeeSettings | null>(null);

  const [paymentProcessor, setPaymentProcessor] = useState<string | null>(null);

  const [contactEmail, setContactEmail] = useState(invoice.contact_email || '');
  const [sendReceipt, setSendReceipt] = useState(false);
  const [includePdf, setIncludePdf] = useState(false);
  const [customMessage, setCustomMessage] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function loadSettings() {
      setLoadedInvoice(null);
      setSavedNotice(null);
      setPreviewSelection(null);
      setReceiptPreview(null);
      setPreviewError('');
      setFeeSettings(null);
      setPaymentProcessor(null);
      setContactEmail('');
      setSendReceipt(false);
      setRecordedGross('');
      setAmount(invoice.amount_due.toFixed(2));
      setError('');
      try {
        const { data: selected, error: selectedError } = await supabase.from('invoices')
          .select('id, organization_id, contact_id').eq('id', invoice.id).maybeSingle();
        if (selectedError || !selected?.organization_id) throw new Error('Invoice dealer unavailable');
        const organizationId = selected.organization_id;
        const [settings, organization, contact] = await Promise.all([
          supabase.from('company_settings')
            .select('cc_convenience_fee_enabled, cc_convenience_fee_type, cc_convenience_fee_percentage, cc_convenience_fee_flat_amount, cc_convenience_fee_label')
            .eq('organization_id', organizationId).maybeSingle(),
          supabase.from('organizations').select('payment_processor').eq('id', organizationId).maybeSingle(),
          supabase.from('contacts').select('email').eq('id', selected.contact_id).eq('organization_id', organizationId).maybeSingle(),
        ]);
        if (settings.error || organization.error || !settings.data || !organization.data)
          throw new Error('Dealer payment settings unavailable');
        if (cancelled) return;
        setFeeSettings(settings.data as ConvenienceFeeSettings);
        setPaymentProcessor(organization.data.payment_processor || null);
        setContactEmail(contact.error ? '' : (contact.data?.email || ''));
        setSendReceipt(!contact.error && Boolean(contact.data?.email));
        setLoadedInvoice({ id: invoice.id, organizationId, contactId: selected.contact_id });
      } catch (err) {
        if (!cancelled) {
          console.error('Error loading payment settings:', err);
          setError('Unable to load dealer payment settings. Close and reopen this form.');
        }
      }
    }
    void loadSettings();
    return () => { cancelled = true; };
  }, [invoice.id, invoice.amount_due]);

  const feeResult = calculateConvenienceFee(parseFloat(amount) || 0, paymentMethod, feeSettings);
  const quotedFee = feeResult.feeAmount;
  const principalCents = parsePaymentCents(amount);
  const confirmedFee = confirmRecordedFee(principalCents, Math.round(quotedFee * 100), recordedGross);
  const convenienceFee = quotedFee > 0 ? (confirmedFee ?? 0) / 100 : 0;
  const totalWithFee = (principalCents ?? 0) / 100 + convenienceFee;
  const rowTooLarge = principalCents !== null && principalCents > 0
    && exceedsPaymentRowLimit([principalCents], Math.round(convenienceFee * 100));
  const hasEmail = !!contactEmail;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submittingRef.current || loadedInvoice?.id !== invoice.id) return;
    setError('');

    const paymentAmount = parseFloat(amount);
    if (principalCents === null || principalCents <= 0 || (quotedFee > 0 && confirmedFee === null)) {
      setError('Please enter a valid amount');
      return;
    }
    if (rowTooLarge) {
      setError('Payment including any collected fee exceeds the supported amount for an invoice.');
      return;
    }
    if (paymentAmount > invoice.amount_due) {
      setError('Payment amount cannot exceed amount due');
      return;
    }

    submittingRef.current = true;
    setLoading(true);

    let batchId: string | null = null;
    let expectedBatch: ReturnType<typeof withManualPaymentBatch> | null = null;
    const ledgerFields = 'id,invoice_id,organization_id,company_id,manual_payment_batch_id,amount,convenience_fee_amount,payment_date,payment_method,reference_number,notes,payment_processor';
    try {
      const { data: fresh, error: freshError } = await supabase.from('invoices').select('id, amount_due, status, contact_id')
        .eq('id', invoice.id).eq('organization_id', loadedInvoice.organizationId).maybeSingle();
      if (freshError || !fresh || !isPayableInvoiceStatus(fresh.status) || fresh.contact_id !== loadedInvoice.contactId
        || parsePaymentCents(String(fresh.amount_due)) !== parsePaymentCents(String(invoice.amount_due))) {
        setLoadedInvoice(null);
        throw new Error('Invoice balance or status changed. Close and reopen this form before recording.');
      }
      const paymentNotes = convenienceFee > 0
        ? `${notes ? notes + '\n\n' : ''}${feeResult.label}: ${formatCurrency(convenienceFee)}`
        : notes || null;

      const usesProcessor = (paymentMethod === 'credit_card' || paymentMethod === 'bank_transfer') && paymentProcessor;

      const [paymentRow] = buildBulkPaymentRows([invoice.id], [principalCents], Math.round(convenienceFee * 100), {
        organizationId: loadedInvoice.organizationId,
        paymentDate,
        paymentMethod,
        referenceNumber: referenceNumber || null,
        notes: paymentNotes,
        paymentProcessor: usesProcessor ? paymentProcessor : null,
      });
      batchId = crypto.randomUUID();
      const batchRows = withManualPaymentBatch([paymentRow], batchId);
      expectedBatch = batchRows;
      // Use the validated draft transaction where its contact and reference contract applies.
      // Preserve the legacy recording path for contactless invoices and optional check references.
      const atomicManual = convenienceFee === 0 && Boolean(loadedInvoice.contactId)
        && (paymentMethod === 'cash' || (paymentMethod === 'check' && referenceNumber.trim() !== ''));
      if (atomicManual) {
        const { error: transactionError } = await supabase.rpc('record_manual_invoice_payment_batch', {
          p_batch_id: batchId,
          p_contact_id: loadedInvoice.contactId!,
          p_method: paymentMethod,
          p_date: paymentDate,
          p_reference: referenceNumber || null,
          p_notes: paymentNotes,
          p_allocations: [{ invoice_id: invoice.id, principal_cents: principalCents, expected_due_cents: parsePaymentCents(String(fresh.amount_due)) }],
        });
        if (transactionError) throw transactionError;
      }
      const { data: recorded, error: paymentError } = atomicManual
        ? await supabase.from('payments').select(ledgerFields).eq('organization_id', loadedInvoice.organizationId).eq('manual_payment_batch_id', batchId)
        : await supabase.from('payments').insert(batchRows).select(ledgerFields);
      if (paymentError) throw paymentError;
      const confirmation = compareManualPaymentBatch(batchRows, recorded ?? []);
      if (confirmation.status !== 'matched') throw new Error('Payment confirmation incomplete');
      const paymentId = confirmation.paymentIds[0];

      // The database payment trigger recalculates invoice principal and balance.
      // Do not overwrite it with the client-side invoice snapshot.

      if (loadedInvoice.contactId) {
        setPreviewSelection({ invoiceId: invoice.id, contactId: loadedInvoice.contactId, paymentIds: [paymentId] });
      }
      if (!sendReceipt || !hasEmail) {
        setSavedNotice('Payment recorded. No receipt email was requested or sent.');
        return;
      }
      if (sendReceipt && hasEmail) {
        try {
          const { data: receiptResult, error: receiptError } = await supabase.functions.invoke('send-payment-receipt', {
            body: {
              paymentId,
              includePdf,
              customMessage: customMessage.trim() || undefined,
            },
          });
          if (receiptError) throw receiptError;
          if (receiptResult?.deliveryStatus !== 'accepted') {
            setSavedNotice(receiptResult?.deliveryStatus === 'skipped'
              ? 'Payment recorded. No receipt was sent because the customer email address was unavailable.'
              : 'Payment recorded. Receipt delivery could not be confirmed. Review payment history before attempting to resend the receipt.');
            return;
          }
        } catch (emailError) {
          console.error('Error sending payment receipt:', emailError);
          setSavedNotice('Payment recorded. Receipt delivery could not be confirmed. Review payment history before attempting to resend the receipt.');
          return;
        }
      }

      completion.complete();
    } catch (err) {
      console.error('Error recording payment:', err);
      if (batchId && expectedBatch) {
        // A missing response does not establish that a payment failed to persist.
        try {
          const { data: persisted, error: reconciliationError } = await supabase.from('payments')
            .select(ledgerFields)
            .eq('organization_id', loadedInvoice.organizationId)
            .eq('manual_payment_batch_id', batchId);
          const confirmation = compareManualPaymentBatch(expectedBatch, persisted ?? []);
          if (!reconciliationError && confirmation.status === 'matched') {
            if (loadedInvoice.contactId) setPreviewSelection({ invoiceId: invoice.id, contactId: loadedInvoice.contactId, paymentIds: confirmation.paymentIds });
            setSavedNotice('Payment recorded and verified. No receipt was sent during recovery. Review payment history if a receipt is needed.');
            return;
          }
        } catch (reconciliationError) {
          console.error('Error checking recorded payment:', reconciliationError);
        }
        setLoadedInvoice(null);
        setError(`Payment confirmation unavailable. Review the payment history before recording this payment again. Batch reference: ${batchId}`);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to record payment');
      }
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  }

  async function loadReceiptPreview() {
    if (!previewSelection || previewSelection.invoiceId !== invoice.id || previewLoading) return;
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

  if (savedNotice) return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" aria-label="Payment recorded" className="w-full max-w-md bg-white rounded-2xl p-6 shadow-xl">
        <h2 className="text-lg font-bold text-gray-900">Payment recorded</h2>
        <p role="status" className="mt-3 text-sm text-gray-700">{savedNotice}</p>
        {previewSelection?.invoiceId === invoice.id && (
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

  if (completion.completed) return <CompletionDialog title="Payment recorded!" theme="emerald" kind="payment" onContinue={completion.finish} />;

  return (
    <div
      className="fixed inset-0 bg-black/60 z-50 flex flex-col justify-end sm:items-center sm:justify-center sm:p-4"
      onClick={e => { if (e.target === e.currentTarget) requestClose(); }}
    >
      <div className="bg-white w-full sm:max-w-md sm:rounded-2xl rounded-t-2xl shadow-2xl flex flex-col max-h-[92vh] sm:max-h-[90vh]">

        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-5 pb-4 border-b border-gray-100 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 bg-green-100 rounded-xl flex items-center justify-center shrink-0">
              <DollarSign className="w-6 h-6 text-green-600" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-gray-900 leading-tight">Record Payment</h2>
              <p className="text-xs text-gray-500">{invoice.invoice_number ? `Invoice #${invoice.invoice_number}` : 'Invoice number pending'}</p>
            </div>
          </div>
          <button
            onClick={requestClose}
            className="w-9 h-9 flex items-center justify-center text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-full transition-colors touch-manipulation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <form id="record-payment-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto overscroll-contain">
          <fieldset disabled={loading} className="min-w-0 px-5 py-4 space-y-5">

            {rowTooLarge && <p role="alert" className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">Payment including any collected fee exceeds the supported amount for an invoice.</p>}
            {error && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">{error}</div>
            )}

            {/* Invoice summary */}
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
              <div className="flex justify-between items-center mb-2">
                <span className="text-sm text-gray-600">Invoice Total</span>
                <span className="font-semibold text-gray-900">{formatCurrency(invoice.total)}</span>
              </div>
              {invoice.amount_paid > 0 && (
                <div className="flex justify-between items-center mb-2">
                  <span className="text-sm text-gray-600">Previously Paid</span>
                  <span className="font-semibold text-green-600">{formatCurrency(invoice.amount_paid)}</span>
                </div>
              )}
              <div className="flex justify-between items-center pt-2.5 border-t border-blue-200">
                <span className="text-sm font-semibold text-gray-900">Amount Due</span>
                <span className="text-xl font-bold text-red-600">{formatCurrency(invoice.amount_due)}</span>
              </div>
            </div>

            {/* Payment amount */}
            <div>
              <label className="block text-sm font-semibold text-gray-800 mb-2">
                Payment Amount <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 font-medium text-lg">$</span>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={invoice.amount_due}
                  value={amount}
                  onChange={e => { setRecordedGross(''); setAmount(e.target.value); }}
                  required
                  className="w-full pl-9 pr-4 py-3.5 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent text-lg font-semibold touch-manipulation"
                  placeholder="0.00"
                  inputMode="decimal"
                />
              </div>
              <div className="mt-3">
                <button
                  type="button"
                  onClick={() => { setRecordedGross(''); setAmount(invoice.amount_due.toFixed(2)); }}
                  className="w-full py-2.5 bg-slate-700 hover:bg-slate-800 active:bg-slate-900 rounded-xl text-sm font-semibold text-white transition-colors touch-manipulation"
                >
                  Full Amount — {formatCurrency(invoice.amount_due)}
                </button>
              </div>
            </div>

            {/* Payment method — large tap targets */}
            <div>
              <label className="block text-sm font-semibold text-gray-800 mb-2">
                Payment Method <span className="text-red-500">*</span>
              </label>
              <div className="grid grid-cols-2 gap-2">
                {METHOD_OPTIONS.map(opt => {
                  const Icon = opt.icon;
                  const selected = paymentMethod === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => { setRecordedGross(''); setPaymentMethod(opt.value); }}
                      className={`flex items-center gap-2.5 px-3 py-3 rounded-xl border-2 text-sm font-medium transition-all touch-manipulation ${
                        selected
                          ? 'border-blue-500 bg-blue-50 text-blue-700'
                          : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300 active:bg-gray-50'
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${selected ? 'text-blue-600' : 'text-gray-400'}`} />
                      <span className="truncate">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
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

            {/* Convenience fee alert */}
            {quotedFee > 0 && (
              <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 text-sm space-y-2">
                <p className="font-semibold text-amber-900">{feeResult.label}</p>
                <div className="flex justify-between text-amber-800">
                  <span>Payment Amount</span>
                  <span>{formatCurrency(parseFloat(amount))}</span>
                </div>
                <div className="flex justify-between text-amber-800">
                  <span>Fee ({feeSettings?.cc_convenience_fee_type === 'percentage' ? `${((feeSettings?.cc_convenience_fee_percentage || 0) * 100).toFixed(2)}%` : 'Flat'})</span>
                  <span>{formatCurrency(quotedFee)}</span>
                </div>
                <div className="flex justify-between font-bold pt-2 border-t border-amber-300 text-amber-900 text-base">
                  <span>Estimated total with fee</span>
                  <span>{formatCurrency(feeResult.totalWithFee)}</span>
                </div>
                <label htmlFor="single-recorded-gross" className="block font-medium">Actual total collected, including any fee</label>
                <input id="single-recorded-gross" type="number" min="0.01" step="0.01" required value={recordedGross}
                  onChange={e => setRecordedGross(e.target.value)} className="w-full rounded-lg border border-amber-300 px-3 py-2" />
                <p>Record a fee only if collected on an eligible payment. This form does not charge the customer.</p>
                {recordedGross !== '' && confirmedFee === null && <p role="alert">Enter the invoice amount or the amount including the configured fee.</p>}
              </div>
            )}

            {/* Date */}
            <div>
              <label className="block text-sm font-semibold text-gray-800 mb-2">
                Payment Date <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                value={paymentDate}
                onChange={e => setPaymentDate(e.target.value)}
                required
                className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm touch-manipulation"
              />
            </div>

            {/* Reference number */}
            <div>
              <label className="block text-sm font-semibold text-gray-800 mb-2">
                Reference #
                <span className="text-gray-400 font-normal ml-1 text-xs">check #, transaction ID, etc.</span>
              </label>
              <input
                type="text"
                value={referenceNumber}
                onChange={e => setReferenceNumber(e.target.value)}
                placeholder="Optional"
                className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm touch-manipulation"
              />
            </div>

            {/* Internal notes */}
            <div>
              <label className="block text-sm font-semibold text-gray-800 mb-2">Internal Notes</label>
              <textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                rows={2}
                placeholder="Optional"
                className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm resize-none touch-manipulation"
              />
            </div>

            {/* Receipt section */}
            <div className={`rounded-xl border-2 transition-colors ${
              sendReceipt ? 'bg-green-50 border-green-300' : 'bg-gray-50 border-gray-200'
            }`}>
              <button
                type="button"
                onClick={() => setSendReceipt(v => !v)}
                disabled={!hasEmail}
                className="w-full flex items-center gap-3 p-4 text-left disabled:opacity-50 disabled:cursor-not-allowed touch-manipulation"
              >
                <div className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 transition-colors ${
                  sendReceipt ? 'border-green-500 bg-green-500' : 'border-gray-400 bg-white'
                }`}>
                  {sendReceipt && <Check className="w-4 h-4 text-white" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <Mail className="w-4 h-4 text-green-600 shrink-0" />
                    <span className="text-sm font-semibold text-gray-900">Send payment receipt</span>
                  </div>
                  <p className="text-xs text-gray-500 mt-0.5 ml-6 leading-relaxed">
                    {hasEmail
                      ? <><span className="text-gray-700 font-medium">{contactEmail}</span> will receive a confirmation</>
                      : 'No email address on file for this contact'
                    }
                  </p>
                </div>
              </button>

              {sendReceipt && hasEmail && (
                <div className="px-4 pb-4 pt-3 space-y-3 border-t border-green-200">
                  <button
                    type="button"
                    onClick={() => setIncludePdf(v => !v)}
                    className="w-full flex items-center gap-3 text-left touch-manipulation py-1"
                  >
                    <div className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 transition-colors ${
                      includePdf ? 'border-green-500 bg-green-500' : 'border-gray-400 bg-white'
                    }`}>
                      {includePdf && <Check className="w-4 h-4 text-white" />}
                    </div>
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4 text-gray-500 shrink-0" />
                      <span className="text-sm text-gray-700">Attach invoice PDF</span>
                    </div>
                  </button>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1.5">
                      Personal note <span className="text-gray-400 font-normal">(optional)</span>
                    </label>
                    <textarea
                      value={customMessage}
                      onChange={e => setCustomMessage(e.target.value)}
                      rows={2}
                      placeholder="e.g. Thank you for the quick payment!"
                      className="w-full px-3 py-2.5 border border-gray-300 rounded-xl focus:ring-2 focus:ring-green-500 focus:border-transparent text-sm resize-none"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Bottom padding for safe area */}
            <div className="h-2" />
          </fieldset>
        </form>

        {/* Footer — sticky action buttons */}
        <div className="px-5 pb-5 pt-3 border-t border-gray-100 shrink-0 bg-white">
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={requestClose}
              disabled={loading}
              className="py-3.5 border-2 border-gray-300 text-gray-700 rounded-xl font-semibold hover:bg-gray-50 active:bg-gray-100 transition-colors disabled:opacity-50 text-sm touch-manipulation"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="record-payment-form"
              disabled={loading || rowTooLarge || loadedInvoice?.id !== invoice.id || principalCents === null || principalCents <= 0 || (quotedFee > 0 && confirmedFee === null)}
              className="py-3.5 bg-green-600 text-white rounded-xl font-bold hover:bg-green-700 active:bg-green-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-sm touch-manipulation"
            >
              {loading
                ? 'Recording...'
                : convenienceFee > 0
                  ? `Record ${formatCurrency(totalWithFee)}`
                  : 'Record Payment'
              }
            </button>
          </div>
          <div style={{ height: 'env(safe-area-inset-bottom, 0px)' }} />
        </div>
      </div>
    </div>
  );
}
