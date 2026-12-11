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
