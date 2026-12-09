import { useEffect, useRef, useState } from 'react';
import type { Stripe, StripeElements, StripePaymentElement } from '@stripe/stripe-js';
import { supabase } from '../../lib/supabase';

type Method = 'card' | 'ach';
type Setup = { stripe: Stripe; elements: StripeElements; element: StripePaymentElement; id: string; customerId: string };

export function SecurityMjvPaySandboxEnrollment({ contractId }: { contractId: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 print-hide">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}
        className="min-h-11 rounded-lg border border-blue-700 px-3 font-semibold text-blue-800">
        {expanded ? 'Close MJVPay sandbox test' : 'Test MJVPay enrollment'}
      </button>
      {expanded && <SandboxForm contractId={contractId} />}
    </section>
  );
}

function SandboxForm({ contractId }: { contractId: string }) {
  const [methods, setMethods] = useState<Method[]>([]);
  const [method, setMethod] = useState<Method>('card');
  const [setup, setSetup] = useState<Setup | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [complete, setComplete] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const attempt = useRef<string | null>(null);
  const confirmed = useRef<string | null>(null);
  const locked = useRef(false);

  useEffect(() => {
    let active = true;
    void sandboxRequest(contractId, 'status').then(data => {
      if (active) setMethods((['card', 'ach'] as const).filter(type => data.methods?.includes(type)));
    }, (failure: Error) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [contractId]);

  useEffect(() => {
    if (!setup || !host.current) return;
    setup.element.mount(host.current);
    return () => setup.element.destroy();
  }, [setup]);

  async function run(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to complete the sandbox test.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function prepare() {
    return run(async () => {
      attempt.current ??= crypto.randomUUID();
      const data = await sandboxRequest(contractId, 'prepare', { requestId: attempt.current, paymentType: method });
      if (!/^pk_test_[A-Za-z0-9_]+$/.test(data.publishableKey) || !/^acct_[A-Za-z0-9]+$/.test(data.connectedAccountId)
        || !/^seti_[A-Za-z0-9]+$/.test(data.setupIntentId) || !/^cus_[A-Za-z0-9]+$/.test(data.customerId)
        || typeof data.clientSecret !== 'string' || !data.clientSecret.startsWith(data.setupIntentId + '_secret_')) {
        throw new Error('Stripe did not return a valid sandbox setup.');
      }
      const { loadStripe } = await import('@stripe/stripe-js/pure');
      const stripe = await loadStripe(data.publishableKey, { stripeAccount: data.connectedAccountId });
      if (!stripe) throw new Error('Stripe could not load. Try the sandbox test again.');
      const elements = stripe.elements({ clientSecret: data.clientSecret });
      setSetup({ stripe, elements, element: elements.create('payment'), id: data.setupIntentId, customerId: data.customerId });
    });
  }

  function verify() {
    if (!setup || !attempt.current) return;
    const requestId = attempt.current;
    return run(async () => {
      if (confirmed.current !== setup.id) {
        const result = await setup.stripe.confirmSetup({ elements: setup.elements, redirect: 'if_required' });
        if (result.error || result.setupIntent?.id !== setup.id || result.setupIntent.status !== 'succeeded') {
          throw new Error(result.error?.message || 'Stripe has not verified this test payment method.');
        }
        confirmed.current = setup.id;
      }
      const result = await sandboxRequest(contractId, 'verify', {
        requestId, paymentType: method, setupIntentId: setup.id, customerId: setup.customerId,
      });
      if (result.verified !== true) throw new Error('Stripe setup could not be verified for this agreement.');
      setSetup(null);
      setComplete(true);
    });
  }

  function reset() {
    attempt.current = null;
    confirmed.current = null;
    setSetup(null);
    setComplete(false);
    setError('');
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-700">Use Stripe test details only. This verifies enrollment for this draft without saving an AutoPay method or scheduling a payment.</p>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {complete ? (
        <>
          <p role="status" className="text-sm font-semibold text-green-800">Stripe sandbox enrollment verified for this draft.</p>
          <button type="button" className="min-h-11 rounded-lg border px-3" onClick={reset}>Start another test</button>
        </>
      ) : setup ? (
        <>
          <div ref={host} aria-label="Stripe sandbox payment details" />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void verify()} className="min-h-11 rounded-lg bg-blue-700 px-3 text-white disabled:opacity-50">Verify test payment method</button>
            <button type="button" disabled={busy} onClick={reset} className="min-h-11 rounded-lg border px-3">Start over</button>
          </div>
        </>
      ) : methods.length > 0 ? (
        <>
          <label className="block text-sm font-medium">
            Test payment method
            <select value={method} disabled={busy} onChange={event => { reset(); setMethod(event.target.value === 'ach' ? 'ach' : 'card'); }}
              className="mt-1 block min-h-11 rounded-lg border px-3">
              {methods.includes('card') && <option value="card">Test card</option>}
              {methods.includes('ach') && <option value="ach">Test US bank account</option>}
            </select>
          </label>
          <button type="button" disabled={busy} onClick={() => void prepare()} className="min-h-11 rounded-lg bg-blue-700 px-3 text-white disabled:opacity-50">Open Stripe sandbox</button>
        </>
      ) : !error && <p role="status" className="text-sm">Checking sandbox availability…</p>}
      {busy && <p role="status" className="text-sm">Contacting Stripe…</p>}
    </div>
  );
}

async function sandboxRequest(contractId: string, action: 'status' | 'prepare' | 'verify', payload?: Record<string, string>) {
  const { data, error } = await supabase.functions.invoke('security-mjvpay-sandbox-enrollment', {
    body: { action, contractId, ...payload },
  });
  if (error) {
    const detail = await error.context?.json?.().catch(() => null);
    throw new Error(detail?.error || 'MJVPay sandbox enrollment is unavailable.');
  }
  if (!data || data.error) throw new Error(data?.error || 'MJVPay sandbox enrollment is unavailable.');
  return data;
}
