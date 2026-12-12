import type { AcquisitionReport } from './monitoringAcquisition.ts';

export type ValuationCohort = 'known' | 'reviewed';

/** Scenario inputs are deliberately owner-supplied; no market multiples or
 * assumed transferability. A documented internal review is not legal advice. */
export function valuationCohort(report: AcquisitionReport, cohort: ValuationCohort) {
  if (cohort === 'reviewed' && !report.ownershipAvailable) return null;
  const rows = cohort === 'known' ? report.rows : report.rows.filter(row =>
    row.reviewStatus === 'current' && row.holder === 'dealer' && row.assignment === 'permitted' &&
    (row.signatureEvidence === 'electronic_document_recorded' || row.signatureEvidence === 'paper_attachment_recorded'));
  const rated = rows.filter(row => row.revenueCents !== null);
  const costs = rated.filter(row => row.grossProfitCents !== null);
  const sum = (values: number[]) => {
    const result = values.reduce((total, value) => total + value, 0);
    if (!Number.isSafeInteger(result)) throw new Error('Amount exceeds safe precision');
    return result;
  };
  return {
    count: rows.length,
    knownRates: rated.length,
    unknownRates: rows.length - rated.length,
    rmr: rated.length || !rows.length ? sum(rated.map(row => row.revenueCents!)) : null,
    completeCosts: costs.length,
    costCoveredRmr: costs.length ? sum(costs.map(row => row.revenueCents!)) : null,
    grossProfit: costs.length ? sum(costs.map(row => row.grossProfitCents!)) : null,
    outsideCohort: report.rows.length - rows.length,
  };
}

// Fixed-point hundredths avoid floating point rounding and guard large results.
function hundredths(input: string, max: number): number | null {
  const value = input.trim();
  if (!/^\d{1,4}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return result <= max * 100 ? result : null;
}

export function calculateMonitoringScenario(rmrCents: number | null, multiple: string, reductionPercent: string) {
  const multiplier = hundredths(multiple, 1000);
  const reduction = hundredths(reductionPercent, 100);
  if (rmrCents === null || !Number.isSafeInteger(rmrCents) || rmrCents < 0 || multiplier === null || reduction === null) return null;
  const remaining = BigInt(10000 - reduction);
  // Round once at final value, independently of the displayed adjusted RMR.
  const adjusted = (BigInt(rmrCents) * remaining + 5000n) / 10000n;
  const value = (BigInt(rmrCents) * remaining * BigInt(multiplier) + 500000n) / 1000000n;
  const baseline = (BigInt(rmrCents) * BigInt(multiplier) + 50n) / 100n;
  if ([adjusted, value, baseline].some(n => n > BigInt(Number.MAX_SAFE_INTEGER))) return null;
  return { adjustedRmr: Number(adjusted), value: Number(value), baseline: Number(baseline), reductionImpact: Number(baseline - value) };
}
