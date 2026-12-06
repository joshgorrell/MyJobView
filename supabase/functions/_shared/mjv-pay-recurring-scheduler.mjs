import { mjvPaySandboxConfigured } from './mjv-pay-direct.mjs';

// Never change the existing invoice generation outcome on payment dispatch failure.
export async function dispatchRecurringSandboxAfterGeneration(env, fetcher = fetch, action = 'dispatch_due') {
  if (!mjvPaySandboxConfigured(env) ||
      env('MJV_PAY_SANDBOX_SCHEDULER_ENABLED') !== 'true' ||
      env('MJV_PAY_SANDBOX_RECURRING_ENABLED') !== 'true' ||
      !env('MJV_PAY_CONNECT_WEBHOOK_SECRET')?.startsWith('whsec_') ||
      !env('SUPABASE_SERVICE_ROLE_KEY')) return { status: 'disabled' };
  try {
    const response = await fetcher(env('SUPABASE_URL') + '/functions/v1/mjv-pay-recurring-worker', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25000),
      headers: { authorization: 'Bearer ' + env('SUPABASE_SERVICE_ROLE_KEY'), 'content-type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    return { status: response.ok ? 'dispatched' : 'review_required', httpStatus: response.status };
  } catch {
    return { status: 'review_required' };
  }
}
