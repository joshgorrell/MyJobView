import { useState } from 'react';
import { previewGoalQualifiedCommission, previewLaborBudget } from '../../lib/compensationPreview';

const money = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
const fields = [
  ['revenue', 'Eligible collected revenue ($)', '1000'],
  ['booked', 'Booked sales ($)', '75000'],
  ['goal', 'Sales goal ($)', '100000'],
  ['hours', 'Approved labor hours', '100'],
  ['allowance', 'PM labor allowance (%)', '10'],
  ['actual', 'Actual field hours', '80'],
] as const;
type Field = typeof fields[number][0];

export function CompensationPlanPreview({ maximumServiceRate }: { maximumServiceRate: number }) {
  const [values, setValues] = useState<Record<Field, string>>({ revenue: '1000', booked: '75000', goal: '100000', hours: '100', allowance: '10', actual: '80' });
  const number = (key: Field) => values[key].trim() === '' ? NaN : Number(values[key]);
  const valid = fields.every(([key]) => Number.isFinite(number(key)) && number(key) >= 0) && number('allowance') <= 100 && Number.isFinite(maximumServiceRate) && maximumServiceRate >= 0 && maximumServiceRate <= 100;
  const inputs = [number('revenue') * 100, number('booked') * 100, number('goal') * 100, number('hours') * 60, number('actual') * 60];
  const safe = valid && inputs.every(value => Number.isSafeInteger(Math.round(value)));
  const sales = safe ? previewGoalQualifiedCommission({ eligibleRevenueCents: Math.round(inputs[0]), maximumRateBps: Math.round(maximumServiceRate * 100), bookedSalesCents: Math.round(inputs[1]), goalCents: Math.round(inputs[2]) }) : null;
  const labor = safe ? previewLaborBudget({ approvedLaborMinutes: Math.round(inputs[3]), pmAllowanceBps: Math.round(number('allowance') * 100), actualFieldMinutes: Math.round(inputs[4]) }) : null;
  const hours = (minutes: number) => (minutes / 60).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' hrs';
  return (
    <section className="rounded-xl border border-gray-700 bg-gray-900/50 p-4 sm:p-5 space-y-4">
      <div>
        <h3 className="text-base font-semibold text-white">Compensation calculator</h3>
        <p className="text-sm text-gray-400 mt-1">Explore sample goal qualification and labor budgets. These examples do not save settings, change earnings or activate incentives.</p>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {(['sales', 'labor'] as const).map(group => (
          <div key={group} className="min-w-0 rounded-lg border border-gray-700 p-4 space-y-3">
            <h4 className="font-medium text-white">{group === 'sales' ? 'Goal-qualified sales commission' : 'Project labor budget'}</h4>
            {group === 'sales' && <p className="text-xs text-gray-400">Maximum service rate from current form: {maximumServiceRate}%</p>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(group === 'sales' ? fields.slice(0, 3) : fields.slice(3)).map(([key, label]) => (
                <label key={key} className="min-w-0 block text-xs text-gray-300">
                  {label}
                  <input type="number" min="0" max={key === 'allowance' ? 100 : undefined} step="0.01" value={values[key]} onChange={e => setValues(previous => ({ ...previous, [key]: e.target.value }))} className="mt-1 w-full rounded-lg border border-gray-600 bg-gray-800 px-3 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500" />
                </label>
              ))}
            </div>
            <div aria-live="polite" className="space-y-2 border-t border-gray-700 pt-3 text-sm">
              {!safe ? <p className="text-amber-300">Enter valid nonnegative amounts and percentages from 0 to 100.</p> : group === 'sales' ? sales?.status === 'preview' ? <>
                <p className="text-gray-300">Qualified rate <strong className="text-white">{(sales.qualifiedRateBps / 100).toFixed(2)}%</strong></p>
                <p className="text-gray-300">Example commission <strong className="text-green-400">{money(sales.qualifiedCents)}</strong></p>
                <p className="text-gray-300">Missed opportunity <strong className="text-white">{money(sales.missedOpportunityCents)}</strong></p>
              </> : <p className="text-amber-300">A zero goal requires an explicit qualification policy.</p> : labor && <>
                <p className="text-gray-300">PM reserve <strong className="text-white">{hours(labor.pmReserveMinutes)}</strong></p>
                <p className="text-gray-300">Field budget <strong className="text-white">{hours(labor.fieldBudgetMinutes)}</strong></p>
                <p className="text-gray-300">Field savings <strong className="text-green-400">{hours(labor.fieldSavingsMinutes)}</strong></p>
                <p className="text-gray-300">Field overrun <strong className="text-white">{hours(labor.fieldOverrunMinutes)}</strong></p>
              </>}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
