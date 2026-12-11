// Presentation style is intentionally independent of pricing/content visibility.
export const proposalStyles = {
  classic: { name: 'Classic', eyebrow: 'Proposal', background: '#0f2347', accent: '#2563eb', font: 'Arial, sans-serif', headingFont: 'Arial, sans-serif', compact: false },
  residential_signature: { name: 'Residential Signature', eyebrow: 'Custom technology proposal', background: '#132b34', accent: '#b18447', font: 'Arial, sans-serif', headingFont: 'Georgia, serif', compact: false },
  commercial_professional: { name: 'Commercial Professional', eyebrow: 'Project proposal', background: '#19344d', accent: '#245c82', font: 'Arial, sans-serif', headingFont: 'Arial, sans-serif', compact: true },
} as const;
export type ProposalPresentationStyle = keyof typeof proposalStyles;
export function resolveProposalPresentation(value: unknown) {
  const key: ProposalPresentationStyle = value === 'residential_signature' || value === 'commercial_professional' ? value : 'classic';
  return { key, ...proposalStyles[key] };
}

// Display saved financial amounts; toggles select rows, never recalculate the offer.
export function proposalModifierRows(proposal: object, settings: object = {}, visibility: {
  showDiscount?: boolean; showManagementFee?: boolean; showDesignFee?: boolean; showCardFee?: boolean; showCustomModifiers?: boolean;
} = {}) {
  const p = proposal as Record<string, unknown>, s = settings as Record<string, unknown>;
  const rows: { label: string; percent: number; amount: number }[] = [];
  const add = (label: string, prefix: string, visible: boolean | undefined, sign = 1) => {
    if (!label || visible === false) return;
    const percent = Number(p[prefix + '_percent'] ?? s[prefix + '_percent'] ?? 0);
    const amount = Number(p[prefix + '_amount'] ?? Number(p.subtotal ?? 0) * percent / 100);
    if (amount !== 0 && Number.isFinite(amount) && Number.isFinite(percent)) rows.push({ label, percent, amount: sign < 0 ? -Math.abs(amount) : amount });
  };
  add('Discount', 'discount', visibility.showDiscount, -1);
  add('Project Management', 'project_management', visibility.showManagementFee);
  add('Project Design', 'project_design', visibility.showDesignFee);
  add('System Design', 'system_design', visibility.showDesignFee);
  add('Credit Card Fee', 'credit_card_fee', visibility.showCardFee);
  add('Misc Parts', 'misc_parts', visibility.showCustomModifiers);
  add(String(p.custom_modifier_1_label ?? s.custom_modifier_1_label ?? ''), 'custom_modifier_1', visibility.showCustomModifiers);
  add(String(p.custom_modifier_2_label ?? s.custom_modifier_2_label ?? ''), 'custom_modifier_2', visibility.showCustomModifiers);
  return rows;
}
