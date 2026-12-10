import { mjvPaySandboxConfigured } from './mjv-pay-direct.mjs';
import { deliverExpirationReminder } from './mjv-pay-reminder-delivery.mjs';
export async function runExpirationReminderBatch({db,env,sendEmail,fetcher=fetch,after=null,now=new Date()}) {
 if(!mjvPaySandboxConfigured(env) || env('MJV_PAY_SANDBOX_REMINDER_DELIVERY_ENABLED')!=='true') return {status:'disabled'};
 let q=db.from('stripe_recurring_authorizations').select('id,organization_id,contact_id,merchant_account_id,stripe_customer_id,payment_method_id,connect_direct,revoked_at').eq('connect_direct',true).eq('payment_type','card').is('revoked_at',null).order('id').limit(5);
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

export async function runScheduledExpirationReminders(options) {
 const {db,env}=options;
 if(!mjvPaySandboxConfigured(env)||env('MJV_PAY_SANDBOX_REMINDER_DELIVERY_ENABLED')!=='true') return {status:'disabled'};
 const claim=await db.rpc('claim_mjv_pay_reminder_scan');
 if(claim.error) return {status:'review_required'};
 if(!claim.data?.token) return {status:'busy_or_unavailable'};
 let result={status:'review_required'};
 try { result=await runExpirationReminderBatch({...options,after:claim.data.cursor}); }
 catch { /* preserve cursor on failed batch */ }
 const finish=await db.rpc('finish_mjv_pay_reminder_scan',{p_token:claim.data.token,p_cursor:result.next??null,p_advance:result.status==='processed'});
 return finish.error||finish.data!==true?{status:'review_required'}:result;
}
