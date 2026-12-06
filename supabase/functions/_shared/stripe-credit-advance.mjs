// Sandbox-only provider verification. The caller must load the attempt from the
// private database and resolve the merchant credential from trusted configuration.
export async function verifyStripeAdvance({attempt,secret,fetcher=fetch}) {
 if (!attempt || attempt.processor!=='stripe' || !/^acct_[A-Za-z0-9]+$/.test(attempt.account_ref) || !/^pi_[A-Za-z0-9]+$/.test(attempt.payment_ref) || !/^sk_test_/.test(secret||'')) throw new Error('Invalid sandbox advance binding');
 const principal=Number(attempt.principal_cents), fee=Number(attempt.fee_cents);
 if (!Number.isSafeInteger(principal)||principal<=0||!Number.isSafeInteger(fee)||fee<0||!Number.isSafeInteger(principal+fee)) throw new Error('Invalid advance amount');
 const response=await fetcher('https://api.stripe.com/v1/payment_intents/'+encodeURIComponent(attempt.payment_ref)+'?expand%5B%5D=latest_charge',{headers:{Authorization:'Bearer '+secret,'Stripe-Account':attempt.account_ref}});
 if (!response.ok) throw new Error('Advance provider verification failed');
 const p=await response.json(), charge=p.latest_charge;
 if(p.id!==attempt.payment_ref||p.livemode!==false||p.status!=='succeeded'||p.currency!=='usd'||p.amount!==principal+fee||p.amount_received!==principal+fee||p.metadata?.credit_checkout_attempt_id!==attempt.id||p.metadata?.organization_id!==attempt.organization_id||!charge||charge.payment_intent!==p.id||charge.livemode!==false||charge.currency!=='usd'||charge.amount!==principal+fee||charge.amount_captured!==principal+fee||charge.paid!==true||charge.captured!==true||charge.refunded!==false||charge.amount_refunded!==0||charge.disputed!==false||!Number.isSafeInteger(charge.created)||charge.created<=0||charge.created>Date.now()/1000) throw new Error('Advance settlement evidence mismatch');
 return {p_org:attempt.organization_id,p_attempt:attempt.id,p_processor:'stripe',p_account:attempt.account_ref,p_payment:p.id,p_gross:principal+fee,p_settled:new Date(charge.created*1000).toISOString()};
}
