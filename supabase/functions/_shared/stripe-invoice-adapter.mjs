// Read-only merchant verification and checkout request construction. No network charge path.
export async function verifyStripeMerchant({secret,environment,expectedMerchantAccountId,allowInactive=false,fetcher=fetch}) {
 const prefix=environment==='sandbox'?'sk_test_':environment==='production'?'sk_live_':null;
 if (!prefix || typeof secret!=='string' || !secret.startsWith(prefix)) throw new Error('Stripe credential environment mismatch');
 const response=await fetcher('https://api.stripe.com/v1/account',{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+secret}});
 if (!response.ok) throw new Error('Stripe merchant verification failed');
 const account=await response.json();
 if (!account || typeof account.id !== 'string' || !/^acct_[A-Za-z0-9]+$/.test(account.id)||(!allowInactive&&account.charges_enabled!==true)) throw new Error('Stripe merchant not charge enabled');
 if (expectedMerchantAccountId !== undefined && account.id !== expectedMerchantAccountId) throw new Error('Stripe merchant account mismatch');
 return {merchantAccountId:account.id,environment,chargesEnabled:account.charges_enabled===true,payoutsEnabled:account.payouts_enabled===true,cardCapabilityActive:account.capabilities?.card_payments==='active'};
}
export function buildStripeInvoiceCheckout({invoiceId,organizationId,amountCents,currency,attemptId,successUrl,cancelUrl,returnOrigin,method}) {
 if (![invoiceId,organizationId,attemptId].every(v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(v)) || !Number.isSafeInteger(amountCents)||amountCents<=0||currency!=='usd'||!['card','ach'].includes(method)) throw new Error('Invalid invoice checkout');
 // The caller supplies the dealer's trusted portal origin from server configuration.
 const portal = new URL(returnOrigin);
 if (portal.protocol !== 'https:' || returnOrigin !== portal.origin) throw new Error('Invalid portal origin');
 for (const value of [successUrl, cancelUrl]) {
  const url = new URL(value);
  if (url.origin !== portal.origin || url.username || url.password) throw new Error('Invalid return URL');
 }
 return new URLSearchParams({'mode':'payment','client_reference_id':invoiceId,'metadata[organization_id]':organizationId,'metadata[attempt_id]':attemptId,'payment_intent_data[metadata][attempt_id]':attemptId,'payment_intent_data[metadata][organization_id]':organizationId,'payment_intent_data[metadata][invoice_id]':invoiceId,'payment_method_types[0]':method==='card'?'card':'us_bank_account','line_items[0][price_data][currency]':currency,'line_items[0][price_data][unit_amount]':String(amountCents),'line_items[0][price_data][product_data][name]':'Invoice payment','line_items[0][quantity]':'1',success_url:successUrl,cancel_url:cancelUrl});
}
// Explicit allowlist: never persist raw processor payloads or payment credentials.
export function stripePaymentDetails(charge) {
 const result={}; const card=charge?.payment_method_details?.card;
 const id=(v,p)=>typeof v==='string'&&new RegExp('^'+p+'_[A-Za-z0-9]+$').test(v);
 if(id(charge?.id,'ch')) result.charge_id=charge.id;
 if(id(charge?.balance_transaction,'txn')) result.balance_transaction_id=charge.balance_transaction;
 if(id(charge?.payment_intent,'pi')) result.payment_intent_id=charge.payment_intent;
 if(typeof card?.last4==='string'&&/^[0-9]{4}$/.test(card.last4)) result.last4=card.last4;
 if(card&&['visa','mastercard','amex','discover','diners','jcb','unionpay','unknown'].includes(card.brand)) result.card_brand=card.brand;
 if(card&&['credit','debit','prepaid','unknown'].includes(card.funding)) result.funding=card.funding;
 return result;
}
