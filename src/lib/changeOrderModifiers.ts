import type { COModifierSnapshot } from './coAuditTrail';

type ParentModifierSettings = Partial<{
  [K in keyof COModifierSnapshot]: COModifierSnapshot[K] | null;
}>;

/** The existing CO pricing fields, copied once from the parent proposal. */
export function inheritChangeOrderModifiers(parent: ParentModifierSettings | ParentModifierSettings[] | null = {}): COModifierSnapshot {
  const settings = (Array.isArray(parent) ? parent[0] : parent) || {};
  const rate = (value: number | null | undefined) => Number.isFinite(value) ? Number(value) : 0;
  const discount = rate(settings.discount_percent);
  const management = rate(settings.project_management_percent);
  const design = rate(settings.project_design_percent);
  const system = rate(settings.system_design_percent);
  const misc = rate(settings.misc_parts_percent);
  const custom1 = rate(settings.custom_modifier_1_percent);
  const custom2 = rate(settings.custom_modifier_2_percent);

  return {
    discount_percent: discount,
    project_management_percent: management,
    project_design_percent: design,
    system_design_percent: system,
    // Card processing is handled by the payment method, not contract pricing.
    credit_card_fee_percent: 0,
    misc_parts_percent: misc,
    custom_modifier_1_percent: custom1,
    custom_modifier_2_percent: custom2,
    custom_modifier_1_label: settings.custom_modifier_1_label || null,
    custom_modifier_2_label: settings.custom_modifier_2_label || null,
    apply_discount: discount > 0,
    apply_project_management: management > 0,
    apply_project_design: design > 0,
    apply_system_design: system > 0,
    apply_credit_card_fee: false,
    apply_misc_parts: misc > 0,
    apply_custom_modifier_1: custom1 > 0,
    apply_custom_modifier_2: custom2 > 0,
  };
}

export function excludeChangeOrderModifiers(modifiers: COModifierSnapshot): COModifierSnapshot {
  return {
    ...modifiers,
    apply_discount: false,
    apply_project_management: false,
    apply_project_design: false,
    apply_system_design: false,
    apply_credit_card_fee: false,
    apply_misc_parts: false,
    apply_custom_modifier_1: false,
    apply_custom_modifier_2: false,
  };
}

/** Match calculate_change_order_totals: modifiers act on the signed CO delta,
 * never the original contract total. Payment-method fees are excluded. */
export function changeOrderModifierSubtotal(base: number, modifiers: COModifierSnapshot): number {
  const amount = (apply: boolean, percent: number) => apply && percent > 0 ? base * percent / 100 : 0;
  return base
    - amount(modifiers.apply_discount, modifiers.discount_percent)
    + amount(modifiers.apply_project_management, modifiers.project_management_percent)
    + amount(modifiers.apply_project_design, modifiers.project_design_percent)
    + amount(modifiers.apply_system_design, modifiers.system_design_percent)
    + amount(modifiers.apply_misc_parts, modifiers.misc_parts_percent)
    + amount(modifiers.apply_custom_modifier_1, modifiers.custom_modifier_1_percent)
    + amount(modifiers.apply_custom_modifier_2, modifiers.custom_modifier_2_percent);
}
