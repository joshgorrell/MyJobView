export interface ProviderCost {
  monthlyOverrideCents: number | null;
  monthlyDefaultCents: number | null;
}
function validCost(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value >= 0;
}
export function monitoringProfitability(
  revenueCents: number | null,
  providers: ProviderCost[],
  otherMonthlyCostCents: number | null,
  financingMonthlyCents: number | null,
) {
  const costs = providers.map(p => p.monthlyOverrideCents ?? p.monthlyDefaultCents);
  const all = [...costs, otherMonthlyCostCents, financingMonthlyCents];
  const missingCosts = all.filter(c => !validCost(c)).length + (providers.length === 0 ? 1 : 0);
  const knownCostCents = all.reduce<number>((sum, c) => sum + (validCost(c) ? c : 0), 0);
  const complete = missingCosts === 0 && validCost(revenueCents) && Number.isSafeInteger(knownCostCents);
  const grossProfitCents = complete ? revenueCents! - knownCostCents : null;
  return {
    knownCostCents, missingCosts, grossProfitCents,
    grossMarginPercent: grossProfitCents !== null && revenueCents! > 0 ? grossProfitCents / revenueCents! * 100 : null,
    annualGrossProfitCents: grossProfitCents === null ? null : grossProfitCents * 12,
  };
}
