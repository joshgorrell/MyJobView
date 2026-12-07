/** Prorate approved tax cumulatively so rounding settles on the final draw. */
export function prorateBillingTax(
  amount: number,
  previouslyBilled: number,
  approvedTotal: number,
  approvedTax: number,
) {
  if (!approvedTotal) return 0;
  const taxAt = (gross: number) => Math.round((gross / approvedTotal) * Math.abs(approvedTax) * 100);
  const taxCents = taxAt(previouslyBilled + amount) - taxAt(previouslyBilled);
  return taxCents === 0 ? 0 : Math.sign(approvedTotal) * taxCents / 100;
}
