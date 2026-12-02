export interface ConvenienceFeeSettings {
  cc_convenience_fee_enabled: boolean | null;
  cc_convenience_fee_type: string | null;
  cc_convenience_fee_percentage: number | null;
  cc_convenience_fee_flat_amount: number | null;
  cc_convenience_fee_label: string | null;
}

export interface ConvenienceFeeResult {
  feeAmount: number;
  totalWithFee: number;
  label: string;
  applies: boolean;
}

export const DEFAULT_FEE_LABEL = 'Credit Card Convenience Fee';

export function calculateConvenienceFee(
  paymentAmount: number,
  paymentMethod: string,
  settings: ConvenienceFeeSettings | null
): ConvenienceFeeResult {
  if (!Number.isFinite(paymentAmount) || paymentAmount <= 0 || !settings?.cc_convenience_fee_enabled || paymentMethod !== 'credit_card') {
    return { feeAmount: 0, totalWithFee: paymentAmount, label: '', applies: false };
  }

  const label = settings.cc_convenience_fee_label?.trim() || DEFAULT_FEE_LABEL;
  const noFee = { feeAmount: 0, totalWithFee: paymentAmount, label: '', applies: false };
  const result = (fee: number): ConvenienceFeeResult => {
    const feeCents = Math.round(fee * 100);
    const totalCents = Math.round(paymentAmount * 100) + feeCents;
    if (!Number.isSafeInteger(feeCents) || feeCents <= 0 || !Number.isSafeInteger(totalCents)) return noFee;
    return { feeAmount: feeCents / 100, totalWithFee: totalCents / 100, label, applies: true };
  };

  if (settings.cc_convenience_fee_type === 'flat') {
    const fee = Number(settings.cc_convenience_fee_flat_amount) || 0;
    return result(fee);
  }

  if (settings.cc_convenience_fee_type && settings.cc_convenience_fee_type !== 'percentage') return noFee;
  const percent = Number(settings.cc_convenience_fee_percentage) || 0;
  const fee = Math.round(paymentAmount * percent * 100) / 100;
  return result(fee);
}

export function formatFeeLine(result: ConvenienceFeeResult): string {
  if (!result.applies || !Number.isFinite(result.feeAmount) || !(result.feeAmount > 0)) return '';
  return `${result.label}: +$${result.feeAmount.toFixed(2)}`;
}
