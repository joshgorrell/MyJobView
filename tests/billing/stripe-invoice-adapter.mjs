import assert from 'node:assert/strict';
import {verifyStripeMerchant,buildStripeInvoiceCheckout,stripePaymentDetails} from '../../supabase/functions/_shared/stripe-invoice-adapter.mjs';
let calls=0;
const fetcher=async(url,options)=>{calls++;assert.equal(url,'https://api.stripe.com/v1/account');assert.equal(options.method,undefined);assert.equal(options.redirect,'error');assert.ok(options.signal instanceof AbortSignal);return {ok:true,json:async()=>({id:'acct_123',charges_enabled:true,payouts_enabled:false})}};
assert.equal((await verifyStripeMerchant({secret:'sk_test_fake',environment:'sandbox',fetcher})).merchantAccountId,'acct_123');
await assert.rejects(verifyStripeMerchant({secret:'sk_live_fake',environment:'sandbox',fetcher}));assert.equal(calls,1);
await assert.rejects(verifyStripeMerchant({secret:'sk_test_fake',environment:'sandbox',fetcher:async()=>({ok:true,json:async()=>({id:'acct_123',charges_enabled:false})})}));
const base={invoiceId:'inv1',organizationId:'org1',amountCents:12345,currency:'usd',attemptId:'attempt1',returnOrigin:'https://example.test',successUrl:'https://example.test/success',cancelUrl:'https://example.test/cancel',method:'card'};
assert.equal(buildStripeInvoiceCheckout(base).get('line_items[0][price_data][unit_amount]'),'12345');
assert.equal(buildStripeInvoiceCheckout({...base,method:'ach'}).get('payment_method_types[0]'),'us_bank_account');
for(const amountCents of [0,-1,1.5,Infinity]) assert.throws(()=>buildStripeInvoiceCheckout({...base,amountCents}));
assert.throws(()=>buildStripeInvoiceCheckout({...base,successUrl:'http://example.test'}));
assert.deepEqual(stripePaymentDetails({id:'ch_123',payment_intent:'pi_123',payment_method_details:{card:{last4:'4242',brand:'visa',funding:'credit',number:'secret',cvc:'secret'}},secret:'secret'}),{charge_id:'ch_123',payment_intent_id:'pi_123',last4:'4242',card_brand:'visa',funding:'credit'});
console.log('Stripe invoice adapter checks passed');

for (const account of [null, [], { id: ['acct_123'], charges_enabled: true }]) {
  await assert.rejects(verifyStripeMerchant({ secret: 'sk_test_fake', environment: 'sandbox',
    fetcher: async () => ({ ok: true, json: async () => account }) }), /merchant not charge enabled/);
}
assert.deepEqual(stripePaymentDetails({ payment_method_details: { card: { last4: [4242] } } }), {});

await assert.rejects(verifyStripeMerchant({ secret: 'sk_test_fake', environment: 'sandbox',
  expectedMerchantAccountId: 'acct_other', fetcher }), /merchant account mismatch/);
assert.equal((await verifyStripeMerchant({ secret: 'sk_test_fake', environment: 'sandbox',
  expectedMerchantAccountId: 'acct_123', fetcher })).merchantAccountId, 'acct_123');

for (const [capabilities, expected] of [[{card_payments:'active'},true],[{card_payments:'pending'},false],[undefined,false]]) {
  const merchant = await verifyStripeMerchant({secret:'sk_test_fake',environment:'sandbox',
    fetcher:async()=>({ok:true,json:async()=>({id:'acct_123',charges_enabled:true,capabilities})})});
  assert.equal(merchant.cardCapabilityActive,expected);
}

for (const cancelUrl of ['https://other.test/cancel', 'https://user@example.test/cancel', 'https://example.test:444/cancel']) {
  assert.throws(() => buildStripeInvoiceCheckout({...base, cancelUrl}), /Invalid return URL/);
}
assert.throws(() => buildStripeInvoiceCheckout({...base, returnOrigin:'https://example.test/path'}), /Invalid portal origin/);

// Reconciliation can correlate either the checkout session or its PaymentIntent.
const params = buildStripeInvoiceCheckout(base);
assert.equal(params.get('client_reference_id'),base.invoiceId);
for (const [key, value] of Object.entries({organization_id:base.organizationId,invoice_id:base.invoiceId,attempt_id:base.attemptId})) {
  assert.equal(params.get(`payment_intent_data[metadata][${key}]`),value);
}
