export type RateAdjustment = { kind: 'fixed'; cents: number } | { kind: 'percentage'; basisPoints: number };
export interface RateCandidate {
  id: string;
  monthlyRateCents: number | null;
  status: string;
  initialTermEnd: string | null;
  eligibility: 'verified' | 'ineligible' | 'unknown';
  earliestAllowedDate: string | null;
  paidThrough: string | null;
  excluded: boolean;
}
function validDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}
export function previewRateAdjustment(row: RateCandidate, adjustment: RateAdjustment, effectiveDate: string) {
  const reasons: string[] = [];
  const rate = row.monthlyRateCents;
  if (!validDate(effectiveDate)) reasons.push('Invalid effective date');
  if (row.status !== 'active') reasons.push('Not active');
  if (row.excluded) reasons.push('Excluded');
  if (!validDate(row.initialTermEnd) || row.initialTermEnd >= effectiveDate) reasons.push('Initial term not confirmed ended');
  if (row.eligibility !== 'verified') reasons.push('Contractual eligibility not verified');
  if (!validDate(row.earliestAllowedDate) || row.earliestAllowedDate > effectiveDate) reasons.push('Notice or authorization timing not verified');
  if (!validDate(row.paidThrough) || row.paidThrough >= effectiveDate) reasons.push('Prepaid period not cleared');
  if (rate === null || !Number.isSafeInteger(rate) || rate < 0) reasons.push('Invalid current rate');
  const input = adjustment.kind === 'fixed' ? adjustment.cents : adjustment.basisPoints;
  if (!Number.isSafeInteger(input) || input <= 0) reasons.push('Invalid increase');
  const increase = rate === null ? 0 : adjustment.kind === 'fixed' ? input : Math.round(rate * input / 10000);
  if (!Number.isSafeInteger(increase) || increase <= 0 || !Number.isSafeInteger((rate ?? 0) + increase)) reasons.push('Invalid proposed rate');
  return { id: row.id, currentRateCents: rate, proposedRateCents: reasons.length ? null : rate! + increase, incrementalRmrCents: reasons.length ? null : increase, reasons };
}

/** Planning estimate only; never establishes legal eligibility. Clamp month-end dates. */
export function estimateInitialTermEnd(start: string | null, months: number | null): string | null {
  if (!validDate(start) || months === null || !Number.isInteger(months) || months < 1 || months > 1200) return null;
  const d = new Date(start + 'T00:00:00Z');
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(d.getTime());
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  d.setUTCDate(Math.min(day, last.getUTCDate()));
  return d.toISOString().slice(0,10);
}
