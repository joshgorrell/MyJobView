/**
 * Pure preview calculations for compensation plans. Not a payout engine.
 * Callers must supply verified eligible amounts and approved policy inputs.
 */
export function previewGoalQualifiedCommission(input: {
  eligibleRevenueCents: number;
  maximumRateBps: number;
  bookedSalesCents: number;
  goalCents: number;
}) {
  const { eligibleRevenueCents, maximumRateBps, bookedSalesCents, goalCents } = input;
  for (const value of [eligibleRevenueCents, maximumRateBps, bookedSalesCents, goalCents]) {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Expected nonnegative safe integer inputs');
  }
  if (maximumRateBps > 10000) throw new RangeError('Rate exceeds 100%');
  if (goalCents === 0) return { status: 'policy_required' as const };
  const attainment = Math.min(1, bookedSalesCents / goalCents);
  const qualifiedRateBps = maximumRateBps * attainment;
  const maximumCents = Math.round(eligibleRevenueCents * (maximumRateBps / 10000));
  const qualifiedCents = Math.round(eligibleRevenueCents * (qualifiedRateBps / 10000));
  return { status: 'preview' as const, attainment, qualifiedRateBps, maximumCents, qualifiedCents, missedOpportunityCents: maximumCents - qualifiedCents };
}

/** PM reserve is not an incentive share or field labor savings. */
export function previewLaborBudget(input: {
  approvedLaborMinutes: number;
  pmAllowanceBps: number;
  actualFieldMinutes: number;
}) {
  const { approvedLaborMinutes, pmAllowanceBps, actualFieldMinutes } = input;
  for (const value of [approvedLaborMinutes, pmAllowanceBps, actualFieldMinutes]) {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Expected nonnegative safe integer inputs');
  }
  if (pmAllowanceBps > 10000) throw new RangeError('Allowance exceeds 100%');
  const pmReserveMinutes = Math.round(approvedLaborMinutes * (pmAllowanceBps / 10000));
  const fieldBudgetMinutes = approvedLaborMinutes - pmReserveMinutes;
  return { pmReserveMinutes, fieldBudgetMinutes, fieldSavingsMinutes: Math.max(0, fieldBudgetMinutes - actualFieldMinutes), fieldOverrunMinutes: Math.max(0, actualFieldMinutes - fieldBudgetMinutes) };
}
