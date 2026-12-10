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
 const expectedMethod = {card:'card', ach:'us_bank_account'}[attempt.method];
 if (!expectedMethod || charge.payment_method_details?.type !== expectedMethod ||
     charge.disputed !== false || charge.captured !== true || charge.amount_captured !== attempt.amount_cents) {
   throw new Error('Settlement requires review');
 }
 if(!/^pi_[A-Za-z0-9]+$/.test(intent.id??'')||!/^ch_[A-Za-z0-9]+$/.test(charge.id??'')||session.mode!=='payment'||intent.amount!==attempt.amount_cents||attempt.state!=='open'||session.id!==attempt.session_id||session.livemode!==false||session.status!=='complete'||session.payment_status!=='paid'||session.amount_total!==attempt.amount_cents||session.currency!=='usd'||session.client_reference_id!==attempt.invoice_id||session.metadata?.attempt_id!==attempt.id||session.metadata?.organization_id!==attempt.organization_id||session.payment_intent!==intent.id||intent.livemode!==false||intent.status!=='succeeded'||intent.amount_received!==attempt.amount_cents||intent.currency!=='usd'||intent.metadata?.attempt_id!==attempt.id||intent.metadata?.organization_id!==attempt.organization_id||intent.metadata?.invoice_id!==attempt.invoice_id||intent.latest_charge!==charge.id||charge.livemode!==false||charge.paid!==true||charge.refunded!==false||charge.amount_refunded!==0||charge.amount!==attempt.amount_cents||charge.currency!=='usd'||charge.payment_intent!==intent.id) throw new Error('Settlement requires review');
 return {paymentIntentId:intent.id,details:stripePaymentDetails(charge),sandbox:true};
}

export async function retrieveSandboxSettlement({attempt,secret,allowInactive=false,fetcher=fetch}) {
 if(attempt.state!=='open'||!/^cs_test_[A-Za-z0-9]+$/.test(attempt.session_id))throw new Error('Attempt unavailable');
 await verifyStripeMerchant({secret,environment:'sandbox',expectedMerchantAccountId:attempt.merchant_account_id,allowInactive,fetcher});
 async function get(path){const response=await fetcher('https://api.stripe.com/v1/'+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret}});if(!response.ok)throw new Error('Settlement unavailable');return response.json();}
 const session=await get('checkout/sessions/'+attempt.session_id);
 if(!/^pi_[A-Za-z0-9]+$/.test(session.payment_intent))throw new Error('Payment pending');
 const intent=await get('payment_intents/'+session.payment_intent);
 if(!/^ch_[A-Za-z0-9]+$/.test(intent.latest_charge))throw new Error('Payment pending');
 const charge=await get('charges/'+intent.latest_charge);
 return verifySandboxSettlement(attempt,session,intent,charge);
}

export async function inspectSandboxCheckoutSession({attempt,secret,fetcher=fetch}) {
 if(attempt.state!=='open'||!attempt.connect_direct||!/^cs_test_[A-Za-z0-9]+$/.test(attempt.session_id)) {
   throw Error('Checkout attempt unavailable');
 }
 const get=async path=>{
   const response=await fetcher('https://api.stripe.com/v1/'+path,{
     method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret},
   });
   if(!response.ok)throw Error('Checkout session unavailable');
   return response.json();
 };
 const session=await get('checkout/sessions/'+attempt.session_id);
 if(session.id!==attempt.session_id||session.livemode!==false||session.mode!=='payment'||session.currency!=='usd'
   ||session.amount_total!==attempt.amount_cents||session.client_reference_id!==attempt.invoice_id
   ||session.metadata?.attempt_id!==attempt.id||session.metadata?.organization_id!==attempt.organization_id)throw Error('Checkout session mismatch');
 if(session.status==='open'&&session.payment_status==='unpaid')return 'open';
 if(session.status==='complete') {
   if(session.payment_status==='paid')return 'payment_ready';
   if(session.payment_status==='unpaid')return 'payment_pending';
   throw Error('Checkout requires review');
 }
 if(session.status!=='expired'||session.payment_status!=='unpaid')throw Error('Checkout requires review');
 if(session.payment_intent===null)return 'expired';
 if(!/^pi_[A-Za-z0-9]+$/.test(session.payment_intent))throw Error('Checkout payment requires review');
 const intent=await get('payment_intents/'+session.payment_intent);
 if(intent.id!==session.payment_intent||intent.livemode!==false||intent.status!=='canceled'
   ||intent.currency!=='usd'||intent.amount!==attempt.amount_cents||intent.amount_received!==0||intent.latest_charge!==null
   ||intent.metadata?.attempt_id!==attempt.id||intent.metadata?.organization_id!==attempt.organization_id
   ||intent.metadata?.invoice_id!==attempt.invoice_id)throw Error('Checkout payment requires review');
 return 'expired';
}

export async function reconcilePortalSandboxCheckout({attempt,secret,fetcher=fetch,postSettlement}){
 const state=await inspectSandboxCheckoutSession({attempt,secret,fetcher});
 if(state!=='payment_ready')return state;
 const evidence=await retrieveSandboxSettlement({attempt,secret,allowInactive:true,fetcher});
 await postSettlement(evidence);
 return 'payment_confirmed';
}
