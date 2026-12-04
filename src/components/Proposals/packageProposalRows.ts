import type { ProductPackage } from './InlineProductSearch';
import { fixedPackageLaborTotal } from '../Products/packagePricing';

/** Copy package snapshots without repricing the catalog or allocating a discount. */
export function buildPackageLines(pkg: ProductPackage) {
  if (!pkg.is_active || !pkg.items?.length) throw new Error('Package has no available products');
  const lines = pkg.items.flatMap(item => {
    const product = item.product;
    if (!product?.is_active) throw new Error('Package contains an unavailable product');
    const quantity = Number(item.quantity);
    const price = Number(item.package_unit_price ?? product.our_price ?? 0);
    const cost = Number(product.cost ?? 0);
    const hours = item.include_labor ? Number(item.package_labor_hours ?? product.default_labor_hours ?? 0) : 0;
    const rate = item.include_labor ? Number(item.package_labor_rate ?? product.labor_phases?.default_price ?? 0) : 0;
    const savedPhase = item.package_labor_hours != null ? item.package_labor_phase_id : product.labor_phase_id;
    const phase = item.include_labor ? savedPhase ?? null : null;
    if (![quantity, price, cost, hours, rate].every(Number.isFinite) || quantity <= 0 || [price,cost,hours,rate].some(value => value < 0)) throw new Error('Package contains invalid pricing or quantities');
    const hasLineLabor = Boolean(item.package_labor_per_line && hours > 0);
    const materialRow = {
      product_id: product.id, description: product.description || product.name, quantity,
      unit: product.unit || 'ea', unit_price: price, cost, line_total: quantity * price,
      labor_hours: hasLineLabor ? 0 : hours, labor_rate: hasLineLabor ? 0 : rate,
      labor_total: hasLineLabor ? 0 : quantity * hours * rate, labor_phase_id: hasLineLabor ? null : phase,
      item_type: product.item_type || 'material', is_taxable: product.is_taxable !== false, is_custom: false,
    };
    if (!hasLineLabor) return [materialRow];

    // Proposal labor hours are stored per unit to two decimals. Use a quantity
    // of one for fixed labor so the hours survive saving and subsequent edits.
    return [materialRow, {
      product_id: null, description: `Labor — ${product.manufacturer_model_number || product.name}`,
      quantity: 1, unit: 'ea', unit_price: 0, cost: 0, line_total: 0,
      labor_hours: hours, labor_rate: rate, labor_total: fixedPackageLaborTotal(hours, rate), labor_phase_id: phase,
      item_type: 'labor', is_taxable: true, is_custom: true,
    }];
  });
  const total = lines.reduce((sum, line) => sum + line.line_total + line.labor_total, 0);
  if (pkg.package_price == null || !Number.isFinite(Number(pkg.package_price)) || Math.round(total * 100) !== Math.round(Number(pkg.package_price) * 100)) {
    throw new Error('Package line prices do not match its saved total. Review and save the package in Catalog first.');
  }
  return lines;
}

export function buildPackageProposalRows(pkg: ProductPackage, proposalId: string, roomIds: string[], classId: string | null) {
  const lines = buildPackageLines(pkg);
  return (roomIds.length ? [...new Set(roomIds)] : [null]).flatMap(roomId => lines.map((line, index) => ({
    ...line, proposal_id: proposalId, room_id: roomId, class_id: classId, sort_order: 9999 + index,
  })));
}
