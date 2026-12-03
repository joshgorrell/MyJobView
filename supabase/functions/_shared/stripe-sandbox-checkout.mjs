import {buildStripeInvoiceCheckout,verifyStripeMerchant,stripePaymentDetails} from './stripe-invoice-adapter.mjs';
export async function executeSandboxCheckout({attempt,secret,returnOrigin,successUrl,cancelUrl,fetcher=fetch,now=Date.now()}) {
 if(attempt.state!=='reserved'||!Number.isFinite(Date.parse(attempt.created_at))||now-Date.parse(attempt.created_at)>=23*3600000||now<Date.parse(attempt.created_at)) throw new Error('Attempt requires review');
 await verifyStripeMerchant({secret,environment:'sandbox',expectedMerchantAccountId:attempt.merchant_account_id,fetcher});
 const body=buildStripeInvoiceCheckout({invoiceId:attempt.invoice_id,organizationId:attempt.organization_id,attemptId:attempt.id,amountCents:attempt.amount_cents,currency:'usd',method:attempt.method,returnOrigin,successUrl,cancelUrl});
 const response=await fetcher('https://api.stripe.com/v1/checkout/sessions',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret,'Idempotency-Key':'mjv-invoice-'+attempt.id,'Content-Type':'application/x-www-form-urlencoded'},body});
 if(!response.ok) throw new Error('Checkout unavailable');
 const session=await response.json();
 if(session.livemode!==false||!/^cs_test_[A-Za-z0-9]+$/.test(session.id)||new URL(session.url).origin!=='https://checkout.stripe.com') throw new Error('Invalid checkout response');
 return {sessionId:session.id,url:session.url};
}
export function verifySandboxSettlement(attempt,session,intent,charge) {
 if(attempt.state!=='open'||session.id!==attempt.session_id||session.livemode!==false||session.status!=='complete'||session.payment_status!=='paid'||session.amount_total!==attempt.amount_cents||session.currency!=='usd'||session.client_reference_id!==attempt.invoice_id||session.metadata?.attempt_id!==attempt.id||session.metadata?.organization_id!==attempt.organization_id||session.payment_intent!==intent.id||intent.livemode!==false||intent.status!=='succeeded'||intent.amount_received!==attempt.amount_cents||intent.currency!=='usd'||intent.metadata?.attempt_id!==attempt.id||intent.metadata?.organization_id!==attempt.organization_id||intent.metadata?.invoice_id!==attempt.invoice_id||intent.latest_charge!==charge.id||charge.livemode!==false||charge.paid!==true||charge.refunded!==false||charge.amount_refunded!==0||charge.amount!==attempt.amount_cents||charge.currency!=='usd'||charge.payment_intent!==intent.id) throw new Error('Settlement requires review');
 return {paymentIntentId:intent.id,details:stripePaymentDetails(charge),sandbox:true};
}
