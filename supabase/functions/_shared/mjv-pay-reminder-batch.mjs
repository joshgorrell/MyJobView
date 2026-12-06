import { mjvPaySandboxConfigured } from './mjv-pay-direct.mjs';
import { deliverExpirationReminder } from './mjv-pay-reminder-delivery.mjs';
export async function runExpirationReminderBatch({db,env,sendEmail,fetcher=fetch,after=null,now=new Date()}) {
 if(!mjvPaySandboxConfigured(env) || env('MJV_PAY_SANDBOX_REMINDER_DELIVERY_ENABLED')!=='true') return {status:'disabled'};
 let q=db.from('stripe_recurring_authorizations').select('id,organization_id,contact_id,merchant_account_id,stripe_customer_id,payment_method_id,connect_direct,revoked_at').eq('connect_direct',true).is('revoked_at',null).order('id').limit(5);
 if(after) q=q.gt('id',after);
 const {data,error}=await q;
 if(error) return {status:'review_required'};
 const counts={};
 const started=Date.now();
 let next=null,processed=0;
 for(const authorization of data??[]) {
   if(Date.now()-started>12000) break;
   const status=await deliverExpirationReminder({db,env,authorization,sendEmail,fetcher,now});
   counts[status]=(counts[status]??0)+1;
   next=authorization.id;processed++;
 }
 return {status:'processed',counts,next:processed<(data?.length??0)||processed===5?next:null};
}
