/** Shared policy for new compensation events; never use to cancel existing earnings. */
export type ProgramSettings = {
  sales_commissions_enabled: boolean;
  project_incentives_enabled: boolean;
  pm_allowance_bps: number;
  revision: number;
};
export type Program = 'sales' | 'project_incentive';
export function resolveNewCompensationPolicy(settings: ProgramSettings | null, program: Program) {
  if (!settings) return { status: 'legacy' as const };
  if (!Number.isSafeInteger(settings.revision) || settings.revision < 1 ||
      !Number.isInteger(settings.pm_allowance_bps) || settings.pm_allowance_bps < 0 || settings.pm_allowance_bps > 10000 ||
      typeof settings.sales_commissions_enabled !== 'boolean' || typeof settings.project_incentives_enabled !== 'boolean') {
    throw new RangeError('Invalid saved compensation configuration');
  }
  if (program !== 'sales' && program !== 'project_incentive') throw new RangeError('Unknown compensation program');
  const enabled = program === 'sales' ? settings.sales_commissions_enabled : settings.project_incentives_enabled;
  return { status: enabled ? 'enabled' as const : 'disabled' as const, revision: settings.revision };
}

/** Budgeting is independent of incentive participation; zero is a valid override. */
export function resolveProjectAllowanceBps(settings: ProgramSettings | null, projectOverrideBps: number | null, legacyAllowanceBps: number) {
  const value = projectOverrideBps ?? settings?.pm_allowance_bps ?? legacyAllowanceBps;
  if (!Number.isInteger(value) || value < 0 || value > 10000) throw new RangeError('Invalid PM allowance');
  return value;
}
