export interface DashboardSubscription {
  custom_amount: number | null;
  calendar_billing_months?: number | null;
  billing_interval_days?: number | null;
  recurring_plans: { amount: number | null; billing_frequency: string; plan_type?: string } | null;
}

export function subscriptionEstimate(sub: DashboardSubscription) {
  const amount = sub.custom_amount ?? sub.recurring_plans?.amount;
  if (amount == null || !Number.isFinite(amount) || amount < 0) return null;
  const months = sub.calendar_billing_months;
  if (months != null) {
    if (![1, 3, 12].includes(months)) return null;
    return { frequency: months === 1 ? 'monthly' : months === 3 ? 'quarterly' : 'yearly', amount, mrr: amount / months };
  }
  const days = sub.billing_interval_days;
  if (days != null) {
    if (!Number.isFinite(days) || days <= 0) return null;
    return { frequency: `${days}-day interval`, amount, mrr: amount * 365 / (12 * days) };
  }
  const frequency = sub.recurring_plans?.billing_frequency;
  const factors: Record<string, number> = { monthly: 1, quarterly: 1/3, yearly: 1/12, weekly: 52/12, daily: 365/12 };
  if (!frequency || !Object.prototype.hasOwnProperty.call(factors, frequency)) return null;
  return { frequency, amount, mrr: amount * factors[frequency] };
}
