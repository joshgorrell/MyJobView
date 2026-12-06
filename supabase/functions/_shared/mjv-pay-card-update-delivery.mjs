import { appendPortalLink } from './mjv-pay-notification-utils.mjs';
import { mjvPaySandboxConfigured } from './mjv-pay-direct.mjs';
export async function deliverCardUpdateNotification({db,env,sendEmail}) {
 const to=env('MJV_PAY_SANDBOX_REMINDER_TEST_EMAIL'),from=env('MJV_PAY_SANDBOX_REMINDER_FROM_EMAIL');
 const valid=v=>typeof v==='string'&&/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(v);
 if(!mjvPaySandboxConfigured(env)||env('MJV_PAY_SANDBOX_REMINDER_DELIVERY_ENABLED')!=='true'||!valid(to)||!valid(from)||/@resend\.dev$/i.test(from))return 'disabled';
 const claim=await db.rpc('claim_mjv_pay_card_update_notification');
 if(claim.error)return 'review_required';
 const q=claim.data;if(!q)return 'empty';
 let status='review_required';
 try {
 const response=await sendEmail({method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{'Idempotency-Key':'mjv-pay-card-update:'+q.organization_id+':'+q.authorization_id},body:JSON.stringify({from,to:[to],subject:'[SANDBOX] Your payment method was updated',text:appendPortalLink('Your automatic payment method was successfully updated. Your existing authorization limit remains unchanged. If you did not request this change, contact your dealer immediately.',env)})});
 if(response.ok)status='accepted';
 }catch{/* preserve uncertain delivery for review */}
 const result=await db.rpc('finish_mjv_pay_card_update_notification',{p_org:q.organization_id,p_id:q.authorization_id,p_status:status});
 return result.error||result.data!==true?'review_required':status;
}
