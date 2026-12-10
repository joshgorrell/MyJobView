import { appendPortalLink } from './mjv-pay-notification-utils.mjs';
import { mjvPaySandboxConfigured } from './mjv-pay-direct.mjs';
import { readRecurringCardSummary } from './mjv-pay-recurring-card-summary.mjs';
import { expirationReminder } from './mjv-pay-expiration-reminder.mjs';

// Only a configured test inbox may receive sandbox reminders.
export async function deliverExpirationReminder({db,env,authorization,sendEmail,fetcher=fetch,now=new Date()}) {
 const recipient=env('MJV_PAY_SANDBOX_REMINDER_TEST_EMAIL');
 const sender=env('MJV_PAY_SANDBOX_REMINDER_FROM_EMAIL');
 const validEmail=value=>typeof value==='string' && /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(value);
 if (!mjvPaySandboxConfigured(env) || env('MJV_PAY_SANDBOX_REMINDER_DELIVERY_ENABLED')!=='true' || !validEmail(recipient) || !validEmail(sender) || /@resend\.dev$/i.test(sender)) return 'disabled';
 try {
   const a=authorization;
   const scope=await db.rpc('read_mjv_pay_recurring_account',{p_org:a.organization_id,p_contact:a.contact_id});
   if(scope.error || scope.data!==a.merchant_account_id) return 'review_required';
   const card=await readRecurringCardSummary({authorization:a,secret:env('MJV_PAY_STRIPE_SANDBOX_SECRET'),fetcher,now});
   const reminder=expirationReminder({authorization:a,card,now});
   if(!reminder) return 'not_due';
   const args={p_org:a.organization_id,p_authorization:a.id,p_expiration:reminder.expiration+'-01',p_stage:reminder.stage};
   const reserved=await db.rpc('reserve_mjv_pay_expiration_reminder',args);
   if(reserved.error) return 'review_required';
   if(reserved.data!==true) return 'already_reserved';
   // A reservation is never released automatically after an ambiguous provider outcome.
   let status='review_required';
   try {
   const response=await sendEmail({method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{'Idempotency-Key':reminder.key},body:JSON.stringify({from:sender,to:[recipient],subject:'[SANDBOX] '+reminder.subject,text:appendPortalLink(reminder.message,env)})});
   status=response.ok?'accepted':'review_required';
   } catch { /* ambiguous transport result */ }
   const recorded=await db.rpc('record_mjv_pay_reminder_outcome',{...args,p_status:status});
   return recorded.error || recorded.data!==true ? 'review_required' : status;
 } catch {return 'review_required';}
}
