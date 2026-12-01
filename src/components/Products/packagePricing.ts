export interface PackagePriceLine {
  quantity: number;
  include_labor: boolean;
  package_unit_price?: number | null;
  labor_hours?: number | null;
  package_labor_rate?: number | null;
  product?: { our_price?: number | null; default_labor_hours?: number | null; labor_phases?: { default_price?: number | null } };
}

/** Stored package-specific values override master defaults, including explicit zero. */
export function packageItemTotal(item: PackagePriceLine): number {
  const quantity = Number(item.quantity);
  const price = Number(item.package_unit_price ?? item.product?.our_price ?? 0);
  const hours = Number(item.labor_hours ?? item.product?.default_labor_hours ?? 0);
  const rate = Number(item.package_labor_rate ?? item.product?.labor_phases?.default_price ?? 0);
  return (price + (item.include_labor ? hours * rate : 0)) * quantity;
}
