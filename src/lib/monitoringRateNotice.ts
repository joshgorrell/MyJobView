export function monitoringRateNotice(input: { customer: string; originalCents: number; proposedCents: number; effectiveDate: string }) {
  const {customer,originalCents,proposedCents,effectiveDate}=input;
  if (!Number.isSafeInteger(originalCents) || originalCents < 0 || !Number.isSafeInteger(proposedCents) || proposedCents <= originalCents) throw new Error('Invalid proposed rate');
  const date=new Date(effectiveDate+'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10)!==effectiveDate) throw new Error('Invalid effective date');
  const money=(cents:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
  return {subject:'Proposed monitoring service rate adjustment',body:`Dear ${customer.trim() || 'Customer'},\n\nWe are preparing an adjustment to your monitoring service rate from ${money(originalCents)} to ${money(proposedCents)} per month, proposed to take effect on ${effectiveDate}. Your billing frequency and any applicable agreement terms will determine when the adjusted amount appears on your invoice.\n\nPlease contact our office with any questions.\n\nThank you.`};
}
