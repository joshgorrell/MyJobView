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
 return {p_org:receipt.organization_id,p_account:receipt.account_ref,p_payment:receipt.payment_ref,p_ref:reference,p_kind:kind,p_cents:v.amount};
}
