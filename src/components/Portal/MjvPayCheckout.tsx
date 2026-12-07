import { storeMjvPayReturn } from './mjvPayReturn';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { formatCurrency } from '../../lib/utils';

type Method = 'card' | 'ach';
interface Quote {
  amountCents: number;
  methods: Method[];
}

export function MjvPayCheckout({ invoiceId, onClose, onConfirmed }: { invoiceId: string; onClose: () => void; onConfirmed: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [method, setMethod] = useState<Method>('card');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [paymentPending, setPaymentPending] = useState(false);
  const [revision, setRevision] = useState(0);
  const requestInFlight = useRef(false);
  const confirmedCallback = useRef(onConfirmed);
  confirmedCallback.current = onConfirmed;
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    dialog.current?.showModal();
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let canceled = false;
    setLoading(true);
    setQuote(null);
    setError('');
    setPaymentPending(false);
    async function loadQuote() {
      try {
        const { data, error } = await supabase.functions.invoke('mjv-pay-invoice-checkout', {
          body: { action: 'quote', invoiceId },
        });
        if (canceled) return;
        if (!error && data?.status === 'payment_confirmed') {
          confirmedCallback.current();
          return;
        }
        if (!error && data?.status === 'payment_pending') {
          setPaymentPending(true);
          return;
        }
        if (error || data?.currency !== 'usd' || !Number.isSafeInteger(data?.amountCents)
            || data.amountCents <= 0 || !Array.isArray(data.methods)) throw new Error();
        const methods = (['card', 'ach'] as const).filter(option => data.methods.includes(option));
        if (!methods.length) throw new Error();
        setQuote({ amountCents: data.amountCents, methods });
        setMethod(methods[0]);
      } catch {
        if (!canceled) setError('MJV Pay sandbox checkout is unavailable for this invoice.');
      } finally {
        if (!canceled) setLoading(false);
      }
    }
    void loadQuote();
    return () => { canceled = true; };
  }, [invoiceId, revision]);

  async function openCheckout() {
    if (!quote || requestInFlight.current) return;
    requestInFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const { data, error } = await supabase.functions.invoke('mjv-pay-invoice-checkout', {
        body: { action: 'checkout', invoiceId, method, amountCents: quote.amountCents },
      });
      if (!mounted.current) return;
      if (!error && data?.status === 'payment_confirmed') {
        onConfirmed();
        return;
      }
      if (!error && data?.status === 'payment_pending') {
        setQuote(null);
        setPaymentPending(true);
        return;
      }
      if (error || typeof data?.url !== 'string') throw new Error();
      const url = new URL(data.url);
      if (url.origin !== 'https://checkout.stripe.com' || url.username || url.password) throw new Error();
      if (typeof data.attemptId === 'string') storeMjvPayReturn({ invoiceId, attemptId: data.attemptId });
      window.location.assign(url.href);
    } catch {
      if (mounted.current) {
        setQuote(null);
        setError('Could not open checkout. Refresh the quote before trying again.');
      }
    } finally {
      requestInFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="mjv-pay-checkout-title" className="w-full max-w-md rounded-xl bg-white p-6 text-gray-900 shadow-lg backdrop:bg-black/50"
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
      <h2 id="mjv-pay-checkout-title" className="text-lg font-semibold">MJV Pay sandbox checkout</h2>
      <p className="mt-2 text-sm text-gray-600">Use Stripe test payment details for this sandbox invoice.</p>
      {loading && <p role="status" className="mt-3 text-sm">Checking payment options…</p>}
      {paymentPending && <p role="status" className="mt-3 text-sm">Checkout is complete. Your invoice will update once Stripe confirms payment.</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {quote && (
        <fieldset disabled={busy} className="mt-4 space-y-2">
          <legend className="font-medium">Pay {formatCurrency(quote.amountCents / 100)}</legend>
          {quote.methods.map(option => (
            <label key={option} className="flex min-h-11 items-center gap-2 text-sm">
              <input name="mjv-pay-method" type="radio" checked={method === option} onChange={() => setMethod(option)} />
              {option === 'card' ? 'Card' : 'Bank account (ACH)'}
            </label>
          ))}
        </fieldset>
      )}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" disabled={busy} onClick={onClose} className="min-h-11 rounded-lg border px-4">Close</button>
        {quote && <button type="button" disabled={busy} onClick={() => void openCheckout()} className="min-h-11 rounded-lg bg-blue-600 px-4 text-white disabled:opacity-50">
          {busy ? 'Opening Stripe…' : 'Continue to Stripe'}
        </button>}
        {(error || paymentPending) && <button type="button" onClick={() => setRevision(value => value + 1)} className="min-h-11 rounded-lg border px-4">Refresh quote</button>}
      </div>
    </dialog>
  );
}
