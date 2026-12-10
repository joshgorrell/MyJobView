// Informational estimates only; never used to create a Stripe charge.
export function estimateDealerProcessingFee(amountCents,method,pricing){
 if(!Number.isSafeInteger(amountCents)||amountCents<1||amountCents>9999999999||!['card','ach'].includes(method)||!pricing)throw Error('Invalid fee estimate');
 const bps=pricing[method+'_basis_points'],fixed=pricing[method+'_fixed_cents'];
 if(!Number.isInteger(bps)||bps<0||bps>10000||!Number.isInteger(fixed)||fixed<0||fixed>10000)throw Error('Invalid pricing');
 let fee=Math.floor((amountCents*bps+5000)/10000)+fixed;
 if(method==='ach'&&pricing.ach_cap_cents!=null){
 const cap=pricing.ach_cap_cents;
 if(!Number.isInteger(cap)||cap<0||cap>1000000)throw Error('Invalid cap');
 fee=Math.min(fee,cap);
 }
 return fee;
}
