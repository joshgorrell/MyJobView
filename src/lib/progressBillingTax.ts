/** Prorate approved tax cumulatively so rounding settles on the final draw. */
export function prorateBillingTax(
  amount: number,
  previouslyBilled: number,
  approvedTotal: number,
  approvedTax: number,
) {
  const totalCents = Math.round(approvedTotal * 100);
  if (!totalCents) return 0;
  const approvedTaxCents = Math.round(Math.abs(approvedTax) * 100);
  const previouslyBilledCents = Math.round(previouslyBilled * 100);
  const amountCents = Math.round(amount * 100);
  const taxAt = (grossCents: number) => Math.round(grossCents * approvedTaxCents / totalCents);
  const taxCents = taxAt(previouslyBilledCents + amountCents) - taxAt(previouslyBilledCents);
  return taxCents === 0 ? 0 : Math.sign(approvedTotal) * taxCents / 100;
}
