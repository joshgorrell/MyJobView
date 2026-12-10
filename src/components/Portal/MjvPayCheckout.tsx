import { storeMjvPayReturn } from './mjvPayReturn';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { formatCurrency } from '../../lib/utils';

type Method = 'card' | 'ach';
interface Quote {
  amountCents: number;
  reservedCents: number | null;
  methods: Method[];
}

export function MjvPayCheckout({ invoiceId, invoiceNumber, remainingInvoiceIds, onClose, onConfirmed }: { invoiceId: string; invoiceNumber?: string; remainingInvoiceIds: string[]; onClose: () => void; onConfirmed: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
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
            || data.amountCents < 50 || data.amountCents > 9999999999 || !Array.isArray(data.methods)) throw new Error();
        const methods = (['card', 'ach'] as const).filter(option => data.methods.includes(option));
        if (!methods.length) throw new Error();
        const reservedCents = data.reservedCents ?? null;
        if (reservedCents !== null && (!Number.isSafeInteger(reservedCents)
            || reservedCents < 50 || reservedCents > data.amountCents)) throw new Error();
        setQuote({ amountCents: data.amountCents, reservedCents, methods });
        setPaymentAmount(((reservedCents ?? data.amountCents) / 100).toFixed(2));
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

  const amountCents = /^\d{1,8}(?:\.\d{1,2})?$/.test(paymentAmount)
    ? Math.round(Number(paymentAmount) * 100) : 0;
  const validAmount = quote && amountCents >= 50 && amountCents <= quote.amountCents
    && (quote.reservedCents !== null ? amountCents === quote.reservedCents : amountCents === quote.amountCents || quote.amountCents - amountCents >= 50);

  async function openCheckout() {
    if (!quote || !validAmount || requestInFlight.current) return;
    requestInFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const { data, error } = await supabase.functions.invoke('mjv-pay-invoice-checkout', {
        body: { action: 'checkout', invoiceId, method, amountCents, balanceCents: quote.amountCents },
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
      if (typeof data.attemptId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.attemptId)) throw new Error();
      if (!storeMjvPayReturn({ invoiceId, attemptId: data.attemptId, remainingInvoiceIds })) {
        setError('Enable browser session storage to safely return from Stripe, then refresh the quote.');
        setQuote(null);
        return;
      }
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
      {invoiceNumber && <p className="mt-2 text-sm font-medium">{invoiceNumber}</p>}
      <p className="mt-2 text-sm text-gray-600">Use Stripe test payment details for this sandbox invoice.</p>
      {loading && <p role="status" className="mt-3 text-sm">Checking payment options…</p>}
      {paymentPending && <p role="status" className="mt-3 text-sm">Checkout is complete. Your invoice will update once Stripe confirms payment.</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {quote && (
        <fieldset disabled={busy} className="mt-4 space-y-2">
          <legend className="font-medium">Balance due {formatCurrency(quote.amountCents / 100)}</legend>
          <label className="block text-sm">
            Payment amount (USD)
            <input value={paymentAmount} onChange={event => setPaymentAmount(event.target.value)}
              inputMode="decimal" readOnly={quote.reservedCents !== null}
              aria-invalid={!validAmount} aria-describedby="mjv-payment-amount-help"
              className="mt-1 block w-full rounded border px-3 py-2" />
          </label>
          <p id="mjv-payment-amount-help" className="text-sm text-gray-600">
            {quote.reservedCents === null ? 'Pay the full balance or enter at least $0.50 and leave at least $0.50 due.' : 'This amount is reserved for your existing checkout.'}
          </p>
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
        {quote && <button type="button" disabled={busy || !validAmount} onClick={() => void openCheckout()} className="min-h-11 rounded-lg bg-blue-600 px-4 text-white disabled:opacity-50">
          {busy ? 'Opening Stripe…' : 'Continue to Stripe'}
        </button>}
        {(error || paymentPending) && <button type="button" onClick={() => setRevision(value => value + 1)} className="min-h-11 rounded-lg border px-4">Refresh quote</button>}
      </div>
    </dialog>
  );
}
