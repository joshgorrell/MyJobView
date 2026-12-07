import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { formatCurrency } from '../../lib/utils';

type RefundCapacity = { payment_id: string; available_cents: number; pending: boolean };

export function useInvoiceRefunds(invoiceId: string, enabled: boolean) {
  const [result, setResult] = useState<{ invoiceId: string; payments: RefundCapacity[] } | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void supabase.rpc('read_finance_mjv_pay_invoice_refunds', { p_invoice: invoiceId })
      .then(({ data, error }) => {
        if (active && !error) setResult({ invoiceId, payments: data ?? [] });
      });
    return () => { active = false; };
  }, [enabled, invoiceId, revision]);
  return { payments: enabled && result?.invoiceId === invoiceId ? result.payments : [], refresh: () => setRevision(value => value + 1) };
}

export function InvoiceRefundControl({ invoiceId, payment, onSettled }: {
  invoiceId: string;
  payment: RefundCapacity;
  onSettled: () => void;
}) {
  const [request, setRequest] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const cents = Math.round(Number(amount) * 100);
  const maximum = Number(payment.available_cents);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!request || busy || !Number.isSafeInteger(cents) || cents < 1 || cents > maximum) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke('credit-finance-action', {
        body: { action: 'invoice_refund', invoiceId, id: payment.payment_id, request, cents },
      });
      if (error) throw error;
      setMessage(data?.status === 'confirmed' ? 'Refund posted.'
        : data?.status === 'pending' ? 'Refund submitted. Awaiting Stripe confirmation.'
        : 'Refund requires Finance review.');
    } catch {
      setMessage('Unable to confirm the refund. Review payment activity before trying again.');
    } finally {
      setRequest(null);
      setBusy(false);
      onSettled();
    }
  }

  if (payment.pending) return <p role="status">Refund awaiting confirmation or Finance review.</p>;

  return <div className="space-y-2">
    {message && <p role="status">{message}</p>}
    {request ? (
      <form onSubmit={submit} className="flex flex-wrap items-end justify-end gap-2">
        <label className="text-xs">
          Refund amount, up to {formatCurrency(maximum / 100)}
          <input className="mt-1 block w-32 rounded border bg-white p-1" type="number" min="0.01"
            max={maximum / 100} step="0.01" required value={amount} disabled={busy}
            onChange={event => setAmount(event.target.value)} />
        </label>
        <button type="button" disabled={busy} className="rounded border px-2 py-1" onClick={() => setRequest(null)}>Cancel</button>
        <button disabled={busy || !Number.isSafeInteger(cents) || cents < 1 || cents > maximum}
          className="rounded bg-blue-600 px-2 py-1 text-white disabled:opacity-50">Confirm refund</button>
      </form>
    ) : maximum > 0 && (
      <button type="button" onClick={() => { setAmount(''); setMessage(''); setRequest(crypto.randomUUID()); }}
        className="rounded border px-2 py-1 text-sm">Refund payment</button>
    )}
  </div>;
}
