/** Contracted monitoring revenue only. Payment collection and ownership are separate measures. */
export interface MonitoringContractRate {
  agreement_type: string | null;
  monthly_price: number | null;
  mail_invoice_fee: number | null;
}

export function isMonitoringAgreement(contract: MonitoringContractRate): boolean {
  // Legacy agreements predate the type column; the migration defaults these to monitoring.
  return (contract.agreement_type ?? 'monitoring') === 'monitoring';
}

export function monitoringRmrCents(contract: MonitoringContractRate): number | null {
  if (!isMonitoringAgreement(contract)) return 0;
  if (contract.monthly_price === null || !Number.isFinite(contract.monthly_price)) return null;
  const fee = contract.mail_invoice_fee ?? 0;
  if (!Number.isFinite(fee) || fee < 0) return null;
  const cents = Math.round(contract.monthly_price * 100) - Math.round(fee * 100);
  return cents >= 0 ? cents : null;
}

export function summarizeMonitoringRates(contracts: MonitoringContractRate[]) {
  let cents = 0;
  let unknownCount = 0;
  let count = 0;
  for (const contract of contracts) {
    if (!isMonitoringAgreement(contract)) continue;
    count++;
    const rate = monitoringRmrCents(contract);
    if (rate === null) unknownCount++;
    else cents += rate;
  }
  return { cents, unknownCount, count };
}
