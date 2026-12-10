import { notify } from '../../lib/feedback';
import { useState, useEffect } from 'react';
import { AlertTriangle, CheckCircle, XCircle, DollarSign, User, FileText, Eye } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { formatCurrency } from '../../lib/utils';
import { InvoiceDetailModal } from '../Invoices/InvoiceDetailModal';
import { getProjectTypeDisplayName, type TaxProjectType } from '../../lib/taxCalculations';

const buyoutTaxScenarios: TaxProjectType[] = [
  'original_construction', 'remodel', 'general_installation_repair', 'exempt_project',
  'design_services', 'maintenance_agreement', 'membership', 'security_monitoring',
];

interface Cancellation {
  id: string;
  contract_id: string;
  contact_id: string;
  cancellation_reason: string;
  custom_reason: string | null;
  requested_end_date: string;
  contract_end_date: string | null;
  months_remaining: number;
  monthly_rate: number;
  buyout_amount: number;
  buyout_review_required: boolean;
  buyout_override_amount: number | null;
  buyout_override_reason: string | null;
  is_early_termination: boolean;
  status: string;
  notes: string | null;
  created_at: string;
  contract: {
    contract_number: string;
  };
  contact: {
    first_name: string;
    last_name: string;
    full_name: string;
    email: string;
    phone: string;
  };
}

function needsBuyoutReview(cancellation: Cancellation) {
  return cancellation.buyout_review_required && cancellation.buyout_override_amount == null;
}

function buyoutDue(cancellation: Cancellation) {
  return Number(cancellation.buyout_override_amount ?? cancellation.buyout_amount ?? 0);
}

export function ContractCancellationQueue() {
  const { profile } = useAuth();
  const [cancellations, setCancellations] = useState<Cancellation[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'completed'>('pending');
  const [selectedCancellation, setSelectedCancellation] = useState<Cancellation | null>(null);
  const [processing, setProcessing] = useState(false);
  const [notes, setNotes] = useState('');
  const [overrideAmount, setOverrideAmount] = useState('');
  const [overrideReason, setOverrideReason] = useState('');

  const [invoiceId, setInvoiceId] = useState<string | null>(null);
  const [taxSetupId, setTaxSetupId] = useState<string | null>(null);
  const [taxClasses, setTaxClasses] = useState<Array<{ id: string; label: string }>>([]);
  const [taxClassId, setTaxClassId] = useState('');
  const [taxScenario, setTaxScenario] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const canManageBilling = profile?.role === 'admin';

  async function prepareBuyoutInvoice(action: 'open' | 'tax' | 'discount') {
    if (!selectedCancellation || processing) return;
    setProcessing(true);
    try {
      const { data, error } = await supabase.rpc('security_buyout_invoice', {
        p_cancellation_id: selectedCancellation.id,
        p_tax_classification_id: action === 'tax' ? taxClassId : null,
        p_tax_project_type: action === 'tax' ? taxScenario : null,
        p_discount_reason: action === 'discount' ? discountReason.trim() : null,
      });
      if (error) throw new Error(error.message);
      if (!data.review_tax) {
        setTaxSetupId(null);
        setDiscountReason('');
        setInvoiceId(data.invoice_id);
        return;
      }
      const { data: classes, error: taxError } = await supabase.from('tax_classifications')
        .select('id,label').eq('is_active', true).order('sort_order');
      if (taxError) throw new Error(taxError.message);
      setTaxClasses(classes ?? []);
      setTaxClassId('');
      setTaxScenario('');
      setTaxSetupId(selectedCancellation.id);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Unable to prepare the buyout invoice.', { theme: 'emerald', tone: 'error' });
    } finally {
      setProcessing(false);
    }
  }

  async function saveBuyoutOverride() {
    if (!selectedCancellation || processing) return;
    const value = Number(overrideAmount);
    if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(overrideAmount.trim()) || !overrideReason.trim()) {
      notify('Enter a valid buyout amount and a reason.', { theme: 'emerald', tone: 'warning' });
      return;
    }
    setProcessing(true);
    try {
      const { data, error } = await supabase.from('security_contract_cancellations')
        .update({ buyout_override_amount: value, buyout_override_reason: overrideReason.trim() })
        .eq('id', selectedCancellation.id)
        .select('buyout_override_amount,buyout_override_reason').single();
      if (error) throw error;
      setSelectedCancellation(current => current?.id === selectedCancellation.id ? { ...current, ...data } : current);
      await loadCancellations();
      notify('Buyout override saved.', { theme: 'emerald', tone: 'success' });
    } catch (error) {
      notify(error instanceof Error ? error.message : 'The buyout override could not be saved.', { theme: 'emerald', tone: 'error' });
    } finally {
      setProcessing(false);
    }
  }

  useEffect(() => {
    loadCancellations();
  }, [filter]);

  async function loadCancellations() {
    try {
      let query = supabase
        .from('security_contract_cancellations')
        .select(`
          *,
          contract:security_contracts(contract_number),
          contact:contacts(first_name, last_name, full_name, email, phone)
        `)
        .order('created_at', { ascending: false });

      if (filter !== 'all') {
        query = query.eq('status', filter);
      }

      const { data, error } = await query;

      if (error) throw error;

      setCancellations(data || []);
    } catch (error) {
      console.error('Error loading cancellations:', error);
    } finally {
      setLoading(false);
    }
  }

  async function updateCancellationStatus(id: string, status: string) {
    setProcessing(true);

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { error } = await supabase
        .from('security_contract_cancellations')
        .update({
          status,
          notes: notes || null,
          processed_by: user.id,
          processed_at: new Date().toISOString(),
        })
        .eq('id', id);

      if (error) throw error;

      setSelectedCancellation(null);
      setNotes('');
      loadCancellations();
    } catch (error) {
      console.error('Error updating cancellation:', error);
      notify(error && typeof error === 'object' && 'message' in error ? String(error.message) : 'Failed to update cancellation status', { theme: 'emerald', tone: 'error' });
    } finally {
      setProcessing(false);
    }
  }

  const reasonLabels: Record<string, string> = {
    found_better_company: 'Found a company I like better',
    moving: "I'm moving",
    not_using_enough: "I don't use it enough",
    found_better_price: 'Found a better price',
    financial_reasons: 'Financial reasons',
    switching_to_self_monitoring: 'Switching to self-monitoring',
    other: 'Other',
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold text-white">Contract Cancellation Requests</h2>
        <div className="flex gap-2">
          <button
            onClick={() => setFilter('all')}
            className={`px-4 py-2 rounded-lg transition-colors ${
              filter === 'all'
                ? 'bg-blue-600 text-white'
                : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
            }`}
          >
            All
          </button>
          <button
            onClick={() => setFilter('pending')}
            className={`px-4 py-2 rounded-lg transition-colors ${
              filter === 'pending'
                ? 'bg-blue-600 text-white'
                : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
            }`}
          >
            Pending
          </button>
          <button
            onClick={() => setFilter('approved')}
            className={`px-4 py-2 rounded-lg transition-colors ${
              filter === 'approved'
                ? 'bg-blue-600 text-white'
                : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
            }`}
          >
            Approved
          </button>
          <button
            onClick={() => setFilter('completed')}
            className={`px-4 py-2 rounded-lg transition-colors ${
              filter === 'completed'
                ? 'bg-blue-600 text-white'
                : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
            }`}
          >
            Completed
          </button>
        </div>
      </div>

      {cancellations.length === 0 ? (
        <div className="bg-gray-800 rounded-lg p-12 text-center">
          <FileText className="w-16 h-16 text-gray-600 mx-auto mb-4" />
          <p className="text-gray-400">No cancellation requests found</p>
        </div>
      ) : (
        <div className="grid gap-4">
          {cancellations.map((cancellation) => (
            <div key={cancellation.id} className="bg-gray-800 rounded-lg p-6">
              <div className="flex items-start justify-between mb-4">
                <div>
                  <div className="flex items-center gap-3 mb-2">
                    <h3 className="text-lg font-semibold text-white">
                      {cancellation.contract.contract_number}
                    </h3>
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-semibold ${
                        cancellation.status === 'pending'
                          ? 'bg-yellow-900 text-yellow-200'
                          : cancellation.status === 'approved'
                          ? 'bg-blue-900 text-blue-200'
                          : cancellation.status === 'completed'
                          ? 'bg-green-900 text-green-200'
                          : 'bg-red-900 text-red-200'
                      }`}
                    >
                      {cancellation.status.toUpperCase()}
                    </span>
                    {cancellation.is_early_termination && (
                      <span className="px-3 py-1 bg-orange-900 text-orange-200 rounded-full text-xs font-semibold">
                        EARLY TERMINATION
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-gray-400 text-sm">
                    <User className="w-4 h-4" />
                    <span>{cancellation.contact.full_name}</span>
                    <span>•</span>
                    <span>{cancellation.contact.email}</span>
                    <span>•</span>
                    <span>{cancellation.contact.phone}</span>
                  </div>
                </div>
                <button
                  onClick={() => {
                    setOverrideAmount(needsBuyoutReview(cancellation) ? '' : buyoutDue(cancellation).toFixed(2));
                    setOverrideReason(cancellation.buyout_override_reason ?? '');
                    setTaxSetupId(null);
                    setDiscountReason('');
                    setSelectedCancellation(cancellation);
                  }}
                  className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                >
                  <Eye className="w-4 h-4" />
                  Review
                </button>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
                <div>
                  <p className="text-xs text-gray-500 mb-1">Reason</p>
                  <p className="text-sm text-white font-medium">
                    {reasonLabels[cancellation.cancellation_reason] || cancellation.cancellation_reason}
                  </p>
                  {cancellation.custom_reason && (
                    <p className="text-xs text-gray-400 mt-1">{cancellation.custom_reason}</p>
                  )}
                </div>
                <div>
                  <p className="text-xs text-gray-500 mb-1">Cancellation Effective Date</p>
                  <p className="text-sm text-white font-medium">
                    {new Date(cancellation.requested_end_date + 'T00:00:00').toLocaleDateString()}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-gray-500 mb-1">Months Remaining</p>
                  <p className="text-sm text-white font-medium">{cancellation.months_remaining}</p>
                </div>
                <div>
                  <p className="text-xs text-gray-500 mb-1">Buyout Amount</p>
                  <p className="text-sm text-white font-medium">
                    {needsBuyoutReview(cancellation) ? 'Pending Admin review' : buyoutDue(cancellation) > 0
                      ? formatCurrency(buyoutDue(cancellation))
                      : 'None'}
                  </p>
                </div>
              </div>

              <div className="text-xs text-gray-500">
                Submitted {new Date(cancellation.created_at).toLocaleString()}
              </div>
            </div>
          ))}
        </div>
      )}

      {selectedCancellation && !invoiceId && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-gray-800 rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="sticky top-0 bg-gray-800 border-b border-gray-700 px-6 py-4 flex items-center justify-between">
              <h3 className="text-xl font-bold text-white">Review Cancellation Request</h3>
              <button
                onClick={() => {
                  setSelectedCancellation(null);
                  setNotes('');
                }}
                className="text-gray-400 hover:text-white"
              >
                <XCircle className="w-6 h-6" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              <div className="bg-gray-900 rounded-lg p-4">
                <h4 className="font-semibold text-white mb-3">Contract Information</h4>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="text-gray-400">Contract Number</p>
                    <p className="text-white font-medium">{selectedCancellation.contract.contract_number}</p>
                  </div>
                  <div>
                    <p className="text-gray-400">Monthly Rate</p>
                    <p className="text-white font-medium">{formatCurrency(selectedCancellation.monthly_rate)}</p>
                  </div>
                  <div>
                    <p className="text-gray-400">Contract End Date</p>
                    <p className="text-white font-medium">
                      {selectedCancellation.contract_end_date ? new Date(selectedCancellation.contract_end_date + 'T00:00:00').toLocaleDateString() : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-gray-400">Months Remaining</p>
                    <p className="text-white font-medium">{selectedCancellation.months_remaining}</p>
                  </div>
                </div>
              </div>

              <div className="bg-gray-900 rounded-lg p-4">
                <h4 className="font-semibold text-white mb-3">Customer Information</h4>
                <div className="space-y-2 text-sm">
                  <div>
                    <p className="text-gray-400">Name</p>
                    <p className="text-white">{selectedCancellation.contact.full_name}</p>
                  </div>
                  <div>
                    <p className="text-gray-400">Email</p>
                    <p className="text-white">{selectedCancellation.contact.email}</p>
                  </div>
                  <div>
                    <p className="text-gray-400">Phone</p>
                    <p className="text-white">{selectedCancellation.contact.phone}</p>
                  </div>
                </div>
              </div>

              <div className="bg-gray-900 rounded-lg p-4">
                <h4 className="font-semibold text-white mb-3">Cancellation Details</h4>
                <div className="space-y-3 text-sm">
                  <div>
                    <p className="text-gray-400">Reason</p>
                    <p className="text-white">
                      {reasonLabels[selectedCancellation.cancellation_reason] ||
                        selectedCancellation.cancellation_reason}
                    </p>
                    {selectedCancellation.custom_reason && (
                      <p className="text-gray-300 mt-1">{selectedCancellation.custom_reason}</p>
                    )}
                  </div>
                  <div>
                    <p className="text-gray-400">Cancellation Effective Date</p>
                    <p className="text-white">
                      {new Date(selectedCancellation.requested_end_date + 'T00:00:00').toLocaleDateString()}
                    </p>
                  </div>
                </div>
              </div>

              {(selectedCancellation.is_early_termination || selectedCancellation.buyout_review_required) && (
                <div className="bg-orange-900 bg-opacity-20 border border-orange-600 rounded-lg p-4">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="w-6 h-6 text-orange-400 flex-shrink-0 mt-0.5" />
                    <div>
                      <h4 className="font-semibold text-orange-200 mb-2">Early termination buyout</h4>
                      <div className="flex items-center gap-2">
                        {needsBuyoutReview(selectedCancellation) ? <span>Pending Admin review</span> : <>
                        <DollarSign className="w-5 h-5 text-orange-400" />
                        <span className="text-2xl font-bold text-orange-200">
                          {formatCurrency(buyoutDue(selectedCancellation)).replace('$', '')}
                        </span></>}
                      </div>
                      <p className="text-sm text-orange-300 mt-2">
                        {selectedCancellation.buyout_review_required
                          ? 'Review the agreement and enter the amount due. Enter $0 to waive the buyout.'
                          : <>Original estimate {formatCurrency(selectedCancellation.buyout_amount)} for {selectedCancellation.months_remaining} months at {formatCurrency(selectedCancellation.monthly_rate)}/month.</>}
                        {selectedCancellation.buyout_override_amount != null && <span className="block mt-1">Admin override: {selectedCancellation.buyout_override_reason}</span>}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {profile?.role === 'admin' && ['pending', 'approved'].includes(selectedCancellation.status)
                && (selectedCancellation.buyout_review_required || (selectedCancellation.buyout_amount > 0
                  && selectedCancellation.contract_end_date && selectedCancellation.requested_end_date < selectedCancellation.contract_end_date)) && (
                  <div className="space-y-2">
                    <label className="block text-sm text-gray-300">{selectedCancellation.buyout_review_required ? 'Confirmed buyout amount (USD)' : 'Override buyout amount (USD)'}
                      <input type="number" min="0" step="0.01" value={overrideAmount} onChange={event => setOverrideAmount(event.target.value)}
                        className="mt-1 block w-full rounded-lg border border-gray-700 bg-gray-900 p-2 text-white" />
                    </label>
                    <label className="block text-sm text-gray-300">Reason for override
                      <input value={overrideReason} maxLength={500} onChange={event => setOverrideReason(event.target.value)}
                        className="mt-1 block w-full rounded-lg border border-gray-700 bg-gray-900 p-2 text-white" />
                    </label>
                    <button type="button" disabled={processing} onClick={() => void saveBuyoutOverride()}
                      className="rounded-lg border border-blue-500 px-3 py-2 text-blue-200 disabled:opacity-50">{selectedCancellation.buyout_review_required ? 'Save buyout decision' : 'Save buyout override'}</button>
                  </div>
              )}

              {canManageBilling && selectedCancellation.status === 'completed'
                && (selectedCancellation.buyout_override_amount ?? 0) > 0 && (
                  <div className="space-y-3 rounded-lg border border-gray-700 p-4">
                    <h4 className="font-semibold text-white">Buyout Invoice</h4>
                    {taxSetupId === selectedCancellation.id ? (
                      <>
                        <p className="text-sm text-gray-300">Choose the applicable tax settings. Review the draft before submitting it.</p>
                        <label className="block text-sm text-gray-300">Tax Scenario
                          <select value={taxScenario} onChange={event => setTaxScenario(event.target.value)}
                            className="mt-1 block w-full rounded-lg border border-gray-700 bg-gray-900 p-2 text-white">
                            <option value="">Select a scenario</option>
                            {buyoutTaxScenarios.map(scenario => (
                              <option key={scenario} value={scenario}>{getProjectTypeDisplayName(scenario)}</option>
                            ))}
                          </select>
                        </label>
                        <label className="block text-sm text-gray-300">Tax Classification
                          <select value={taxClassId} onChange={event => setTaxClassId(event.target.value)}
                            className="mt-1 block w-full rounded-lg border border-gray-700 bg-gray-900 p-2 text-white">
                            <option value="">Select a classification</option>
                            {taxClasses.map(taxClass => <option key={taxClass.id} value={taxClass.id}>{taxClass.label}</option>)}
                          </select>
                        </label>
                        {taxClasses.length === 0 && <p className="text-sm text-amber-300">Configure an active tax classification before drafting the invoice.</p>}
                        <button type="button" disabled={processing || !taxClassId || !taxScenario}
                          onClick={() => void prepareBuyoutInvoice('tax')}
                          className="rounded-lg bg-blue-600 px-3 py-2 text-sm text-white disabled:opacity-50">
                          Save Tax Settings and Open Invoice
                        </button>
                      </>
                    ) : (
                      <button type="button" disabled={processing} onClick={() => void prepareBuyoutInvoice('open')}
                        className="rounded-lg border border-blue-500 px-3 py-2 text-sm text-blue-200 disabled:opacity-50">
                        Review Buyout Invoice
                      </button>
                    )}
                    <div className="border-t border-gray-700 pt-3">
                      <label className="block text-sm text-gray-300">Reason for a Full Buyout Discount
                        <input value={discountReason} onChange={event => setDiscountReason(event.target.value)} maxLength={500}
                          className="mt-1 block w-full rounded-lg border border-gray-700 bg-gray-900 p-2 text-white" />
                      </label>
                      <button type="button" disabled={processing || !discountReason.trim()}
                        onClick={() => void prepareBuyoutInvoice('discount')}
                        className="mt-2 rounded-lg border border-gray-500 px-3 py-2 text-sm text-white disabled:opacity-50">
                        Apply Full Discount and Clear Invoice
                      </button>
                    </div>
                  </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">Internal Notes</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={4}
                  className="w-full px-4 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  placeholder="Add notes about this cancellation request..."
                />
              </div>

              {selectedCancellation.status === 'pending' && (
                <div className="flex gap-3">
                  <button
                    onClick={() => updateCancellationStatus(selectedCancellation.id, 'cancelled')}
                    disabled={processing}
                    className="flex-1 px-4 py-3 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors disabled:opacity-50"
                  >
                    Reject Request
                  </button>
                  <button
                    onClick={() => updateCancellationStatus(selectedCancellation.id, 'approved')}
                    disabled={processing}
                    className="flex-1 px-4 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                  >
                    Approve Cancellation Form
                  </button>
                </div>
              )}

              {selectedCancellation.status === 'approved' && (
                <button
                  onClick={() => updateCancellationStatus(selectedCancellation.id, 'completed')}
                  disabled={processing || needsBuyoutReview(selectedCancellation)}
                  className="w-full px-4 py-3 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  <CheckCircle className="w-5 h-5" />
                  Mark as Completed
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {invoiceId && <InvoiceDetailModal invoiceId={invoiceId} onClose={() => setInvoiceId(null)} onDeleted={() => setInvoiceId(null)} />}
    </div>
  );
}
