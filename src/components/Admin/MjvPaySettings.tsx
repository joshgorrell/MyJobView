import { Check } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';

import { MjvPayPricing } from './MjvPayPricing';
import { MjvPayHealth } from './MjvPayHealth';

type Action = 'status' | 'start_onboarding' | 'refresh' | 'activate' | 'deactivate';

interface ConnectStatus {
  connected: boolean;
  activated?: boolean;
  ready?: boolean;
  details_submitted?: boolean;
  requirements_due?: boolean;
  requirements_unavailable?: boolean;
  identity_document_due?: boolean;
  verification_pending?: boolean;
  restricted?: boolean;
  payouts_enabled?: boolean;
  charges_enabled?: boolean;
  card_active?: boolean;
  ach_active?: boolean;
  checked_at?: string;
}

const storageKey = 'mjv-pay-onboarding';
const messages: Record<string, string> = {
  sandbox_not_configured: 'MJV Pay sandbox setup is unavailable for this workspace.',
  provisioning_requires_review: 'Account setup needs review. Contact support to recover the existing provisioning attempt.',
  onboarding_origin_mismatch: 'Open Integrations from the configured sandbox site to continue setup.',
  status_changed: 'The account changed during this request. Refresh the status and try again.',
  account_not_provisioned: 'No sandbox account was found. Start Stripe setup to continue.',
};

function onboardingMarker() {
  try { return sessionStorage.getItem(storageKey); }
  catch { return null; }
}

function clearCallback() {
  const url = new URL(window.location.href);
  url.searchParams.delete('mjvPay');
  url.searchParams.set('integration', 'payment_processor');
  window.history.replaceState(window.history.state, '', url);
}

function progress(state: ConnectStatus) {
  if (!state.connected) return 'Setup required';
  if (state.activated) return 'Sandbox active';
  if (state.ready) return 'Ready for sandbox activation';
  if (state.requirements_unavailable && state.details_submitted) return 'Stripe status could not be confirmed';
  if (state.restricted || state.requirements_due) return 'Stripe needs more information';
  if (state.verification_pending) return 'Waiting for Stripe approval';
  if (!state.details_submitted) return 'Finish Stripe setup';
  return 'Waiting for Stripe to enable payments';
}

export function MjvPaySettings({ organizationId }: { organizationId?: string }) {
  const [state, setState] = useState<ConnectStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const mounted = useRef(false);

  const run = useCallback(async (action: Action) => {
    if (!organizationId || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { data, error: invocationError } = await supabase.functions.invoke(
        'mjv-pay-connect-status?action=' + action,
        { body: {} },
      );
      if (!mounted.current) return;
      if (invocationError) {
        const response = invocationError.context;
        const body = response instanceof Response ? await response.json().catch(() => null) : null;
        if (!mounted.current) return;
        setError(messages[body?.error] || 'Could not reach MJV Pay. Try again.');
        return;
      }
      if (action === 'start_onboarding' || action === 'refresh') {
        const link = new URL(data.url);
        if (link.origin !== 'https://connect.stripe.com' || link.username || link.password) {
          throw new Error('Invalid Stripe link');
        }
        try { sessionStorage.setItem(storageKey, action === 'refresh' ? organizationId + ':refreshed' : organizationId); }
        catch { /* The dealer can still resume setup after signing in. */ }
        window.location.assign(link.href);
        return;
      }
      setState(data);
      if (action === 'activate' && !data.activated) {
        setError('Stripe has not verified all requirements for sandbox activation.');
      }
      if (action === 'status' && new URLSearchParams(window.location.search).get('mjvPay') === 'return') {
        clearCallback();
        try { sessionStorage.removeItem(storageKey); } catch { /* Storage may be unavailable. */ }
        setMessage('Stripe account status updated.');
      }
    } catch {
      if (mounted.current) setError('Could not reach MJV Pay. Try again.');
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }, [organizationId]);

  useEffect(() => {
    mounted.current = true;
    const refresh = () => void run('status');
    if (organizationId && new URLSearchParams(window.location.search).get('mjvPay') === 'refresh') {
      if (onboardingMarker() === organizationId) {
        void run('refresh');
      } else {
        clearCallback();
        refresh();
      }
    } else {
      refresh();
    }
    window.addEventListener('focus', refresh);
    const timer = organizationId ? window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 60_000) : undefined;
    return () => {
      mounted.current = false;
      window.removeEventListener('focus', refresh);
      window.clearInterval(timer);
    };
  }, [organizationId, run]);

  const statusUnconfirmed = state?.connected && state.details_submitted && state.requirements_unavailable;
  const needsSetup = !statusUnconfirmed && state && (!state.connected || (!state.ready &&
    (state.requirements_due || state.restricted || (!state.details_submitted && !state.verification_pending))));
  const waitingForReview = state?.connected && state.verification_pending && !state.requirements_due && !state.restricted;

  const businessVerified = state?.ready || (state?.details_submitted
    && state.requirements_due === false && state.verification_pending === false
    && state.restricted === false && !state.requirements_unavailable);
  const cardAvailable = state?.charges_enabled && state.card_active;
  const achAvailable = state?.charges_enabled && state.ach_active;
  const setupStatuses = [
    {
      label: 'Business verification',
      complete: businessVerified,
      description: businessVerified ? 'Verified' : statusUnconfirmed ? 'Status unavailable'
        : state?.restricted || state?.requirements_due ? 'Check requirements in Stripe'
        : state?.verification_pending ? 'Under review' : 'In progress',
    },
    {
      label: 'Bank setup and payouts',
      complete: state?.payouts_enabled,
      description: state?.payouts_enabled ? 'Payouts enabled in Stripe' : 'Payouts pending',
    },
    {
      label: 'Card payments',
      complete: cardAvailable,
      description: cardAvailable ? 'Available in Stripe sandbox' : 'Pending',
    },
    {
      label: 'ACH payments',
      complete: achAvailable,
      description: achAvailable ? 'Available in Stripe sandbox' : waitingForReview ? 'Pending' : 'Unavailable',
    },
  ];

  return (
    <section aria-label="MJV Pay" className="space-y-3 rounded-lg border border-blue-300 p-4 sm:p-5">
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-4">
        <img src="/mjv-pay-logo.webp" alt="MJV Pay" width={768} height={256} className="h-auto w-40 max-w-full rounded" />
        <div>
          <p className="font-medium text-gray-900">Recommended payment processor</p>
          <p className="text-sm text-gray-600">{state ? progress(state) : 'Sandbox setup'}</p>
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm text-gray-600">
        <input type="radio" name="invoice-payment-processor" disabled />
        <span>Use MJVPay for live payments <span className="text-xs">(coming later)</span></span>
      </label>
      {!organizationId && <p className="text-sm text-gray-600">A dealer administrator can manage setup.</p>}
      {state && !state.connected && organizationId && (
        <p className="text-sm text-gray-600">Start Stripe setup to enter your business and payout details. Stripe will return you here when you finish.</p>
      )}
      {state?.ready && !state.activated && (
        <p className="text-sm text-gray-600">Stripe approved your setup. Activate sandbox when you're ready to test invoice payments.</p>
      )}
      {waitingForReview && (
        <p className="text-sm text-gray-600">
          Stripe is reviewing your information. Refresh status to check for approval. Once approved, you can activate sandbox payments here.
        </p>
      )}
      {statusUnconfirmed && (
        <p className="text-sm text-gray-600">Stripe did not return enough information to confirm setup. Refresh status to check again.</p>
      )}
      {state?.connected && !state.ready && !statusUnconfirmed && (state.requirements_due || state.restricted) && (
        <p className="text-sm text-gray-600">
          {state.identity_document_due
            ? 'Stripe needs an identity document. Choose Continue Stripe setup to submit it securely in Stripe.'
            : 'Choose Continue Stripe setup to see what Stripe needs from you.'}
        </p>
      )}
      {state?.connected && (
        <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          {setupStatuses.map(({ label, complete, description }) => (
            <div key={label}>
              <dt className="flex items-center gap-1.5 font-medium">
                {label}
                {complete && <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-green-600 dark:text-green-400" />}
              </dt>
              <dd>{description}</dd>
            </div>
          ))}
        </dl>
      )}
      {organizationId && (
        <div className="flex flex-wrap items-center gap-2">
          {needsSetup && (
            <button type="button" disabled={busy} onClick={() => void run('start_onboarding')} className="rounded-lg bg-blue-600 px-3 py-2 text-sm text-white disabled:opacity-50">
              {state.connected ? 'Continue Stripe setup' : 'Start Stripe setup'}
            </button>
          )}
          {state?.ready && !state.activated && (
            <button type="button" disabled={busy || Boolean(error)} onClick={() => void run('activate')} className="rounded-lg bg-blue-600 px-3 py-2 text-sm text-white disabled:opacity-50">
              Activate sandbox
            </button>
          )}
          {state?.activated && (
            <button type="button" disabled={busy} onClick={() => void run('deactivate')} className="rounded-lg border border-gray-300 px-3 py-2 text-sm disabled:opacity-50">
              Deactivate sandbox
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => void run('status')} className="rounded-lg border border-gray-300 px-3 py-2 text-sm disabled:opacity-50">
            Refresh status
          </button>
        </div>
      )}
      {(busy || message) && <p role="status" className="text-sm text-gray-600">{busy ? 'Checking MJV Pay…' : message}</p>}
      {organizationId && state?.connected && <MjvPayHealth key={'health-' + organizationId} organizationId={organizationId} />}
      {organizationId && state?.connected && <MjvPayPricing key={'pricing-' + organizationId} organizationId={organizationId} />}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </section>
  );
}
