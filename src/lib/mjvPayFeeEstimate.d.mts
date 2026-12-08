export interface DealerProcessingPricing {
  card_basis_points: number;
  card_fixed_cents: number;
  ach_basis_points: number;
  ach_fixed_cents: number;
  ach_cap_cents: number | null;
}
export function estimateDealerProcessingFee(amountCents: number, method: 'card' | 'ach', pricing: DealerProcessingPricing): number;
