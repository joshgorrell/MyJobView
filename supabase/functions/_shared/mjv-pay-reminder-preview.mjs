import { mjvPaySandboxConfigured } from './mjv-pay-direct.mjs';
import { readRecurringCardSummary } from './mjv-pay-recurring-card-summary.mjs';
import { expirationReminder } from './mjv-pay-expiration-reminder.mjs';

// Sandbox preview only: no mail transport and no consumption of delivery reservations.
export async function previewExpirationReminders({ db, env, fetcher = fetch, now = new Date(), after = null }) {
 if (!mjvPaySandboxConfigured(env) || env('MJV_PAY_SANDBOX_REMINDER_PREVIEW_ENABLED') !== 'true') return { status: 'disabled' };
 let query = db.from('stripe_recurring_authorizations').select('id,organization_id,contact_id,merchant_account_id,stripe_customer_id,payment_method_id,connect_direct,revoked_at').eq('connect_direct',true).eq('payment_type','card').is('revoked_at',null).order('id').limit(10);
 if (after) query = query.gt('id',after);
 const { data, error } = await query;
 if (error) return { status: 'review_required' };
 const counts = { eligible: 0, current: 0, review: 0 };
 for (const a of data ?? []) {
   try {
     const scope = await db.rpc('read_mjv_pay_recurring_account',{p_org:a.organization_id,p_contact:a.contact_id});
     if (scope.error || scope.data !== a.merchant_account_id) { counts.review++; continue; }
     const card = await readRecurringCardSummary({authorization:a,secret:env('MJV_PAY_STRIPE_SANDBOX_SECRET'),fetcher,now});
     if (expirationReminder({authorization:a,card,now})) counts.eligible++;
     else counts.current++;
   } catch { counts.review++; }
 }
 return { status: 'preview', ...counts, next: data?.length === 10 ? data[9].id : null };
}
