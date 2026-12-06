import { appendPortalLink } from './mjv-pay-notification-utils.mjs';
import { mjvPaySandboxConfigured } from './mjv-pay-direct.mjs';
export async function deliverFailureNotification({db,env,sendEmail}) {
 const to=env('MJV_PAY_SANDBOX_REMINDER_TEST_EMAIL'),from=env('MJV_PAY_SANDBOX_REMINDER_FROM_EMAIL');
 const valid=v=>typeof v==='string'&&/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(v);
 if(!mjvPaySandboxConfigured(env)||env('MJV_PAY_SANDBOX_FAILURE_NOTIFICATIONS_ENABLED')!=='true'||env('MJV_PAY_SANDBOX_REMINDER_DELIVERY_ENABLED')!=='true'||!valid(to)||!valid(from)||/@resend\.dev$/i.test(from)) return 'disabled';
 const claim=await db.rpc('claim_mjv_pay_failure_notification');
 if(claim.error)return 'review_required';
 const q=claim.data;
 if(!q)return 'empty';
 let status='review_required';
 try {
 const reason={card_declined:'Your automatic payment was declined.',authentication_required:'Your automatic payment requires additional authentication.',canceled:'Your automatic payment was canceled.'}[q.issue];
 if(!reason)throw Error('Unknown issue');
 const response=await sendEmail({method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{'Idempotency-Key':'mjv-pay-failure:'+q.organization_id+':'+q.attempt_id},body:JSON.stringify({from,to:[to],subject:'[SANDBOX] Automatic payment needs attention',text:appendPortalLink(reason+' Sign in to your customer portal or contact your dealer for assistance. Do not submit another payment until the existing attempt has been reviewed.',env)})});
 if(response.ok)status='accepted';
 }catch{/* do not retry uncertain sends */}
 const result=await db.rpc('finish_mjv_pay_failure_notification',{p_org:q.organization_id,p_attempt:q.attempt_id,p_status:status});
 return result.error||result.data!==true?'review_required':status;
}
