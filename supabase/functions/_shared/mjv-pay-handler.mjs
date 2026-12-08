import {
  createConnectOnboardingLink,
  createSandboxConnectAccount,
  readConnectAccount,
  readSandboxPlatformId,
  readStripeManagedAccountModel,
} from './mjv-pay-connect.mjs';
import { validateOnboardingCallbacks } from './mjv-pay-onboarding.mjs';

const actions = ['status', 'provision', 'start_onboarding', 'onboard', 'refresh', 'activate', 'deactivate', 'health', 'account_model', 'dispute_activity', 'pricing'];

function publicStatus(row) {
  const ready = row.details_submitted && row.charges_enabled && row.payouts_enabled && row.card_active
    && !row.requirements_due && !row.verification_pending && !row.restricted;
  return {
    connected: true,
    // Reserved for the actual payment routing gate. Batch 1 only records sandbox activation.
    enabled: false,
    activated: Boolean(row.activated_at) && ready,
    ready,
    details_submitted: row.details_submitted,
    requirements_due: row.requirements_due,
    verification_pending: row.verification_pending,
    restricted: row.restricted,
    payouts_enabled: row.payouts_enabled,
    charges_enabled: row.charges_enabled,
    card_active: row.card_active,
    ach_active: row.ach_active,
    checked_at: row.checked_at,
  };
}

function callbackUrls(returnUrl, refreshUrl) {
  const urls = [returnUrl, refreshUrl].map(value => new URL(value));
  validateOnboardingCallbacks(returnUrl, refreshUrl);
  return urls.map((url, index) => {
    url.searchParams.set('settingsTab', 'integrations');
    url.searchParams.set('integration', 'payment_processor');
    url.searchParams.set('mjvPay', index === 0 ? 'return' : 'refresh');
    return url.href;
  });
}

export function createMjvPayHandler({ createClient, env, fetcher = fetch, defaultAction = 'status' }) {
  return async function handleRequest(req) {
    const origin = req.headers.get('origin');
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization, apikey, x-client-info, content-type',
      'access-control-allow-methods': 'POST, OPTIONS',
      'cache-control': 'no-store',
      'content-type': 'application/json',
    };
    const reply = (status, data) => Response.json(data, { status, headers });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });

    const authorization = req.headers.get('authorization');
    if (!authorization?.startsWith('Bearer ')) return reply(401, { error: 'unauthorized' });

    const url = env('SUPABASE_URL');
    const anon = env('SUPABASE_ANON_KEY');
    const service = env('SUPABASE_SERVICE_ROLE_KEY');
    const secret = env('MJV_PAY_STRIPE_SANDBOX_SECRET');
    if (!url || !anon || !service || !/^sk_test_[A-Za-z0-9_]+$/.test(secret)
        || env('MJV_PAY_CONNECT_SANDBOX_PROJECT_URL') !== url) {
      return reply(503, { error: 'sandbox_not_configured' });
    }

    try {
      const action = new URL(req.url).searchParams.get('action') ?? defaultAction;
      if (!actions.includes(action)) return reply(400, { error: 'unknown_action' });
      const auth = createClient(url, anon, { auth: { persistSession: false } });
      const { data: { user }, error: authError } = await auth.auth.getUser(authorization.slice(7));
      if (authError || !user) return reply(401, { error: 'unauthorized' });

      const db = createClient(url, service, { auth: { persistSession: false } });
      const { data: profile, error: profileError } = await db.from('profiles')
        .select('organization_id,role,is_active').eq('id', user.id).maybeSingle();
      if (profileError || !profile?.organization_id || profile.role !== 'admin' || profile.is_active !== true) {
        return reply(403, { error: 'admin_required' });
      }
      const organizationId = profile.organization_id;
      if(action==='pricing'){
        const {data,error}=await db.rpc('read_mjv_pay_dealer_pricing',{p_org:organizationId});
        return error?reply(503,{error:'sandbox_pricing_unavailable'}):reply(200,{pricing:data??null,applied:false});
      }
      if(action==='dispute_activity'){
        const {data,error}=await db.rpc('read_mjv_pay_dispute_activity',{p_org:organizationId});
        return error||!data?reply(503,{error:'sandbox_health_unavailable'}):reply(200,data);
      }
      if (action === 'health') {
        const {data,error}=await db.rpc('read_mjv_pay_notification_health',{p_org:organizationId});
        if(error||!data)return reply(503,{error:'sandbox_health_unavailable'});
        return reply(200,data);
      }
      const accounts = () => db.from('mjv_pay_connect_accounts');
      const binding = async () => {
        const { data, error } = await accounts().select('stripe_account_id,activated_at,revision')
          .eq('organization_id', organizationId).eq('environment', 'sandbox').maybeSingle();
        if (error) throw error;
        return data;
      };

      const linkAction = ['start_onboarding', 'onboard', 'refresh'].includes(action);
      let redirects;
      if (linkAction) {
        redirects = callbackUrls(
          env('MJV_PAY_CONNECT_RETURN_URL') || env('MJV_PAY_ONBOARDING_RETURN_URL'),
          env('MJV_PAY_CONNECT_REFRESH_URL') || env('MJV_PAY_ONBOARDING_REFRESH_URL'),
        );
        if (origin && origin !== new URL(redirects[0]).origin) {
          return reply(403, { error: 'onboarding_origin_mismatch' });
        }
      }

      let account = await binding();
      if (!account && (action === 'provision' || action === 'start_onboarding')) {
        const platformAccountId = await readSandboxPlatformId({ secret, fetcher });
        const { data: reserved, error } = await db.rpc('reserve_mjv_pay_connect_account', {
          p_organization_id: organizationId,
          p_platform_account_id: platformAccountId,
        });
        if (error) throw error;
        account = await binding();
        if (!account) {
          if (!reserved) return reply(409, { error: 'provisioning_requires_review' });
          const accountId = await createSandboxConnectAccount({ secret, organizationId, fetcher });
          const { error: insertError } = await accounts().upsert({
            organization_id: organizationId, stripe_account_id: accountId,
          }, { onConflict: 'organization_id', ignoreDuplicates: true });
          if (insertError) throw insertError;
          account = await binding();
          if (account?.stripe_account_id !== accountId) return reply(409, { error: 'binding_changed' });
        }
      }

      if (!account) {
        if (action === 'status' || action === 'deactivate') return reply(200, { connected: false, enabled: false });
        return reply(409, { error: 'account_not_provisioned' });
      }
      const accountId = account.stripe_account_id;
      if(action==='account_model')return reply(200,{model:await readStripeManagedAccountModel({secret,accountId,fetcher}),revenue_share:'not_verified'});
      const scopedUpdate = values => accounts().update({ ...values, revision: account.revision + 1 })
        .eq('organization_id', organizationId).eq('stripe_account_id', accountId)
        .eq('revision', account.revision).select().maybeSingle();

      if (action === 'deactivate') {
        // Invalidate any activation request that began before deactivation.
        for (let attempt = 0; attempt < 3; attempt++) {
          const { data, error } = await scopedUpdate({ activated_at: null });
          if (error) throw error;
          if (data) return reply(200, publicStatus(data));
          account = await binding();
          if (account?.stripe_account_id !== accountId) break;
        }
        return reply(409, { error: 'status_changed' });
      }

      if (redirects) {
        const [returnUrl, refreshUrl] = redirects;
        const link = await createConnectOnboardingLink({ secret, accountId, returnUrl, refreshUrl, fetcher });
        return reply(200, { ...link, expires_at: link.expiresAt, enabled: false });
      }

      const state = await readConnectAccount({ secret, accountId, fetcher });
      const eligible = publicStatus(state).ready;
      const checkedAt = new Date().toISOString();
      const activatedAt = eligible
        ? account.activated_at ?? (action === 'activate' ? checkedAt : null)
        : null;
      const { data, error } = await scopedUpdate({ ...state, activated_at: activatedAt, checked_at: checkedAt });
      if (error) throw error;
      if (!data) return reply(409, { error: 'status_changed' });
      return reply(200, publicStatus(data));
    } catch {
      return reply(503, { error: 'sandbox_connect_unavailable' });
    }
  };
}
