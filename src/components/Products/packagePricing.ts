export interface PackagePriceLine {
  quantity: number;
  include_labor: boolean;
  package_unit_price?: number | null;
  labor_hours?: number | string | null;
  package_labor_per_line?: boolean;
  package_labor_rate?: number | null;
  product?: { our_price?: number | null; default_labor_hours?: number | null; labor_phases?: { default_price?: number | null } };
}

export function fixedPackageLaborTotal(hours: number, rate: number): number {
  const amount = hours * rate;
  return Math.round((amount + amount * Number.EPSILON) * 100) / 100;
}

/** Stored package-specific values override master defaults, including explicit zero. */
export function packageItemTotal(item: PackagePriceLine): number {
  const quantity = Number(item.quantity);
  const price = Number(item.package_unit_price ?? item.product?.our_price ?? 0);
  const hours = Number(item.labor_hours ?? item.product?.default_labor_hours ?? 0);
  const rate = Number(item.package_labor_rate ?? item.product?.labor_phases?.default_price ?? 0);
  if (!item.include_labor) return price * quantity;
  const labor = item.package_labor_per_line ? fixedPackageLaborTotal(hours, rate) : quantity * hours * rate;
  return price * quantity + labor;
}
