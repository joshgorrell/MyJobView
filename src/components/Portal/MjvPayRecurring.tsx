import { useEffect, useRef, useState } from 'react';
import type { Stripe, StripeCardElement, StripeElements, StripePaymentElement } from '@stripe/stripe-js';
import { supabase } from '../../lib/supabase';
import { formatCurrency } from '../../lib/utils';

type PaymentType = 'card' | 'ach';

interface Authorization {
  id: string;
  max_amount_cents: number;
  authorized_at: string;
  payment_type?: PaymentType;
  bank?: { name: string | null; last4: string } | null;
  card?: { brand: string; last4: string; expMonth: number; expYear: number; status: string } | null;
}

interface RecurringIssue {
  invoice_id: string;
  amount_cents: number;
  issue: string;
}

type Setup = {
  clientSecret: string;
  setupIntentId: string;
  customerId: string;
  stripe: Stripe;
} & (
  { type: 'card'; element: StripeCardElement } |
  { type: 'ach'; element: StripePaymentElement; elements: StripeElements }
);

const endpoint = 'mjv-pay-recurring-enrollment';

export function MjvPayRecurring() {
  const [authorizations, setAuthorizations] = useState<Authorization[]>([]);
  const [issues, setIssues] = useState<RecurringIssue[]>([]);
  const [canEnroll, setCanEnroll] = useState(false);
  const [canEnrollAch, setCanEnrollAch] = useState(false);
  const [paymentType, setPaymentType] = useState<PaymentType>('card');
  const [replacement, setReplacement] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const cardHost = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const request = useRef<{ id: string; amountCents: number } | null>(null);
  const lock = useRef(false);
  const confirmedSetupId = useRef<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    void supabase.functions.invoke(endpoint, { body: { action: 'status' } })
      .then(({ data, error }) => {
        if (!mounted.current || error) return;
        setCanEnroll(data?.canEnroll === true);
        setCanEnrollAch(data?.canEnrollAch === true);
        if (Array.isArray(data?.issues)) setIssues(data.issues);
        if (Array.isArray(data?.authorizations)) setAuthorizations(data.authorizations);
      }).catch(() => {});
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!setup || !cardHost.current) return;
    setup.element.mount(cardHost.current);
    return () => { setup.element.unmount(); };
  }, [setup]);

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch {
      if (mounted.current) setError('Unable to update your sandbox payment authorization. Try again.');
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function changeAmount(value: string) {
    setAmount(value);
    setAccepted(false);
    request.current = null;
  }

  async function prepare() {
    const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(amount.trim());
    const amountCents = match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : 0;
    if (!accepted || amountCents < 1) {
      setError('Enter a valid limit and authorize recurring sandbox payments.');
      return;
    }
    const current = request.current ?? { id: crypto.randomUUID(), amountCents };
    request.current = current;
    await run(async () => {
      const { data, error } = await supabase.functions.invoke(endpoint, {
        body: { action: 'prepare', accepted: true, requestId: current.id, maxAmountCents: current.amountCents, paymentType, replaceAuthorizationId: replacement },
      });
      if (error || !/^pk_test_[A-Za-z0-9_]+$/.test(data?.publishableKey)
          || !/^acct_[A-Za-z0-9]+$/.test(data?.connectedAccountId)
          || !/^seti_[A-Za-z0-9]+$/.test(data?.setupIntentId)
          || !/^cus_[A-Za-z0-9]+$/.test(data?.customerId)
          || typeof data?.clientSecret !== 'string' || !data.clientSecret.startsWith(data.setupIntentId + '_secret_')) throw new Error();
      const { loadStripe } = await import('@stripe/stripe-js/pure');
      const stripe = await loadStripe(data.publishableKey, { stripeAccount: data.connectedAccountId });
      if (!stripe) throw new Error();
      if (!mounted.current) return;
      const binding = { stripe, clientSecret: data.clientSecret, customerId: data.customerId, setupIntentId: data.setupIntentId };
      if (paymentType === 'ach') {
        const elements = stripe.elements({ clientSecret: data.clientSecret });
        setSetup({ ...binding, type: 'ach', elements, element: elements.create('payment') });
      } else {
        setSetup({ ...binding, type: 'card', element: stripe.elements().create('card', { hidePostalCode: false }) });
      }
    });
  }

  async function save() {
    const current = request.current;
    if (!setup || !current) return;
    await run(async () => {
      if (confirmedSetupId.current !== setup.setupIntentId) {
        const result = setup.type === 'ach'
          ? await setup.stripe.confirmSetup({ elements: setup.elements, redirect: 'if_required' })
          : await setup.stripe.confirmCardSetup(setup.clientSecret, { payment_method: { card: setup.element } });
        if (!mounted.current) return;
        if (result.error || result.setupIntent?.id !== setup.setupIntentId || result.setupIntent.status !== 'succeeded') {
          setError(setup.type === 'ach' ? 'Stripe could not verify the test bank account and confirm its authorization.'
            : 'Stripe could not confirm the test card. Check your card details and try again.');
          return;
        }
        // Keep the same SetupIntent if recording the consent needs a retry.
        confirmedSetupId.current = setup.setupIntentId;
      }
      const { data, error } = await supabase.functions.invoke(endpoint, {
        body: { action: 'enroll', accepted: true, requestId: current.id, maxAmountCents: current.amountCents,
          setupIntentId: setup.setupIntentId, customerId: setup.customerId, paymentType: setup.type, replaceAuthorizationId: replacement },
      });
      if (!mounted.current) return;
      if (error || typeof data?.authorizationId !== 'string') throw new Error();
      const id = data.authorizationId;
      setAuthorizations(previous => previous.some(item => item.id === id) ? previous.filter(item => item.id !== replacement)
        : [{ id, max_amount_cents: current.amountCents, authorized_at: new Date().toISOString(), payment_type: setup.type, bank: data.bank }, ...previous.filter(item => item.id !== replacement)]);
      setSetup(null);
      changeAmount('');
      setNotice(replacement ? 'Payment method updated.' : 'Sandbox recurring payment authorization saved.');
      setReplacement(null);
    });
  }

  function revoke(id: string) {
    return run(async () => {
      const { data, error } = await supabase.functions.invoke(endpoint, { body: { action: 'revoke', authorizationId: id } });
      if (!mounted.current) return;
      if (error || data?.revoked !== true) throw new Error();
      setAuthorizations(previous => previous.filter(item => item.id !== id));
      setNotice('Sandbox recurring payment authorization revoked.');
    });
  }

  if (!canEnroll && !authorizations.length && !issues.length && !notice) return null;

  return (
    <section aria-labelledby="mjv-recurring-title" className="mb-6 space-y-4 rounded-xl border border-gray-200 bg-white p-4">
      <h2 id="mjv-recurring-title" className="font-semibold text-gray-900">MJV Pay recurring payments (sandbox)</h2>
      {issues.length > 0 && (
        <div role="alert" className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <p className="font-semibold">Recurring payments need attention</p>
          {issues.map(item => (
            <p key={item.invoice_id}>{formatCurrency(item.amount_cents / 100)} — {item.issue === 'card_declined' ? 'Payment method declined' : item.issue === 'authentication_required' ? 'Additional authentication required' : item.issue === 'canceled' ? 'Payment canceled' : 'Payment under review'}</p>
          ))}
          <p>Contact your dealer to resolve these invoices. Do not submit another payment until the previous attempt has been reviewed.</p>
        </div>
      )}
      {authorizations.map(item => (
        <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 text-sm">
          <div className="space-y-1">
            <p>{formatCurrency(item.max_amount_cents / 100)} per invoice · Authorized {new Date(item.authorized_at).toLocaleDateString()}</p>
            {item.payment_type === 'ach' ? (
              <p>{item.bank ? `${item.bank.name || 'Bank account'} •••• ${item.bank.last4}` : 'Bank account details unavailable.'}</p>
            ) : item.card ? <>
              <p className="capitalize">{item.card.brand} •••• {item.card.last4} · Expires {String(item.card.expMonth).padStart(2, '0')}/{item.card.expYear}</p>
              {item.card.status !== 'current' && <p role="alert" className="text-amber-800">{item.card.status === 'expired' ? 'Card expired.' : 'Card expiring soon.'} Update your payment method to avoid interruption.</p>}
            </> : <p className="text-gray-500">Current card details unavailable.</p>}
          </div>
          {canEnroll && item.payment_type !== 'ach' && <button type="button" disabled={busy || setup !== null} onClick={() => { setPaymentType('card'); setReplacement(item.id); changeAmount((item.max_amount_cents / 100).toFixed(2)); }} className="min-h-11 rounded-lg border px-3">Update Payment Method</button>}
          <button type="button" disabled={busy || setup !== null || replacement !== null} onClick={() => void revoke(item.id)} className="min-h-11 rounded-lg border px-3">Revoke authorization</button>
        </div>
      ))}
      {canEnroll && (setup ? (
        <div className="space-y-3">
          <p className="text-sm">Test {setup.type === 'ach' ? 'bank account' : 'card'} authorization for up to {formatCurrency((request.current?.amountCents ?? 0) / 100)} per eligible recurring invoice.</p>
          <div ref={cardHost} aria-label={setup.type === 'ach' ? 'Stripe test bank account details' : 'Stripe test card details'} className="rounded-lg border p-3" />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void save()} className="min-h-11 rounded-lg bg-blue-600 px-4 text-white disabled:opacity-50">Save recurring authorization</button>
            <button type="button" disabled={busy} onClick={() => { setSetup(null); setReplacement(null); changeAmount(''); setError(''); }} className="min-h-11 rounded-lg border px-4">Cancel</button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {replacement && <p className="text-sm">Replacing your existing card. Your current payment authorization stays active until the new card is verified. <button type="button" disabled={busy} onClick={() => { setReplacement(null); changeAmount(''); }} className="underline">Cancel update</button></p>}
          {canEnrollAch && !replacement && (
            <label className="block text-sm font-medium">
              Payment method
              <select value={paymentType} disabled={busy} onChange={event => {
                setPaymentType(event.target.value === 'ach' ? 'ach' : 'card');
                setAccepted(false);
                request.current = null;
              }} className="mt-1 block min-h-11 rounded-lg border px-3">
                <option value="card">Test card</option>
                <option value="ach">Test US bank account</option>
              </select>
            </label>
          )}
          <label className="block text-sm font-medium">
            Maximum per recurring invoice (USD)
            <input type="text" inputMode="decimal" value={amount} maxLength={11} disabled={busy || replacement !== null} onChange={event => changeAmount(event.target.value)} className="mt-1 block min-h-11 rounded-lg border px-3" />
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={accepted} disabled={busy} onChange={event => setAccepted(event.target.checked)} className="mt-1" />
            I authorize MJV Pay to {paymentType === 'ach' ? 'debit my test bank account' : 'charge my test card'} off-session for eligible recurring sandbox invoices up to this limit per invoice. I can revoke this authorization here.
          </label>
          <button type="button" disabled={busy || !accepted} onClick={() => void prepare()} className="min-h-11 rounded-lg bg-blue-600 px-4 text-white disabled:opacity-50">{paymentType === 'ach' ? 'Enter test bank account' : 'Enter test card'}</button>
        </div>
      ))}
      {busy && <p role="status" className="text-sm">Contacting Stripe…</p>}
      {notice && <p role="status" className="text-sm text-green-800">{notice}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </section>
  );
}
