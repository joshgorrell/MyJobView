// Only invoke after signed event routing and trusted receipt lookup.
// Fee-bearing receipts are deliberately review-only until fee allocation is defined.
export async function verifyAdvanceReversal({receipt,kind,reference,secret,fetcher=fetch}){
 if(receipt?.processor!=='stripe'||receipt.environment!=='sandbox'||!/^acct_[A-Za-z0-9]+$/.test(receipt.account_ref)||!/^pi_[A-Za-z0-9]+$/.test(receipt.payment_ref)||!/^sk_test_/.test(secret||''))throw Error('Invalid reversal binding');
 const principal=Number(receipt.principal_cents);
 if(!Number.isSafeInteger(principal)||principal<=0||Number(receipt.fee_cents)!==0)throw Error('Advance reversal requires fee review');
 const refund=kind==='refund';
 if(!refund&&kind!=='ach_return'||!(refund?/^re_[A-Za-z0-9]+$/:/^dp_[A-Za-z0-9]+$/).test(reference))throw Error('Invalid reversal reference');
 const headers={Authorization:'Bearer '+secret,'Stripe-Account':receipt.account_ref};
 const get=async path=>{const res=await fetcher('https://api.stripe.com/v1/'+path,{headers});if(!res.ok)throw Error('Reversal verification unavailable');return res.json()};
 const v=await get((refund?'refunds/':'disputes/')+reference);
 if(v.id!==reference||v.livemode!==false||v.currency!=='usd'||v.payment_intent!==receipt.payment_ref||v.status!==(refund?'succeeded':'lost')||!Number.isSafeInteger(v.amount)||v.amount<=0||v.amount>principal||!/^ch_[A-Za-z0-9]+$/.test(v.charge))throw Error('Reversal evidence mismatch');
 const charge=await get('charges/'+v.charge);
 if(charge.id!==v.charge||charge.payment_intent!==receipt.payment_ref||charge.livemode!==false||charge.currency!=='usd'||charge.amount!==principal||(!refund&&(charge.payment_method_details?.type!=='us_bank_account'||charge.disputed!==true||v.amount!==principal))||(refund&&charge.amount_refunded<v.amount))throw Error('Reversal charge mismatch');
 const requestId=refund?v.metadata?.mjv_credit_refund_request:undefined;
 if(requestId!==undefined&&!/^[\da-f-]{36}$/i.test(requestId))throw Error('Refund request identity mismatch');
 return {...(requestId?{p_request:requestId}:{}),p_org:receipt.organization_id,p_account:receipt.account_ref,p_payment:receipt.payment_ref,p_ref:reference,p_kind:kind,p_cents:v.amount};
}

export async function requestStripeAdvanceRefund({receipt, request, amount, secret, fetcher = fetch}) {
 const principal=Number(receipt?.principal_cents);
 if(receipt?.processor!=='stripe'||receipt.environment!=='sandbox'||!/^acct_[A-Za-z0-9]+$/.test(receipt.account_ref)
   ||!/^pi_[A-Za-z0-9]+$/.test(receipt.payment_ref)||!/^sk_test_/.test(secret||'')
   ||!Number.isSafeInteger(principal)||Number(receipt.fee_cents)!==0||!Number.isSafeInteger(amount)
   ||amount<=0||amount>principal||!/^[\da-f-]{36}$/i.test(request))throw Error('Invalid refund request');
 const headers={Authorization:'Bearer '+secret,'Stripe-Account':receipt.account_ref};
 const original=await fetcher('https://api.stripe.com/v1/payment_intents/'+receipt.payment_ref,{headers});
 if(!original.ok)throw Error('Original payment unavailable');
 const intent=await original.json();
 if(intent.id!==receipt.payment_ref||intent.livemode!==false||intent.currency!=='usd'
   ||intent.status!=='succeeded'||intent.amount_received!==principal)throw Error('Original payment requires review');
 const body=new URLSearchParams({payment_intent:receipt.payment_ref,amount:String(amount),
   'metadata[mjv_credit_refund_request]':request});
 const response=await fetcher('https://api.stripe.com/v1/refunds',{method:'POST',
   headers:{...headers,'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':'mjv-credit-refund-'+request},body});
 if(!response.ok)throw Error('Refund outcome requires review');
 const refund=await response.json();
 if(!/^re_[A-Za-z0-9]+$/.test(refund.id)||refund.livemode!==false||refund.currency!=='usd'
   ||refund.payment_intent!==receipt.payment_ref||refund.amount!==amount
   ||refund.metadata?.mjv_credit_refund_request!==request)throw Error('Refund evidence mismatch');
 if(refund.status==='pending')return null;
 if(refund.status!=='succeeded')throw Error('Refund outcome requires review');
 const evidence=await verifyAdvanceReversal({receipt,kind:'refund',reference:refund.id,secret,fetcher});
 if(evidence.p_request!==request||evidence.p_cents!==amount)throw Error('Refund evidence mismatch');
 return evidence;
}
