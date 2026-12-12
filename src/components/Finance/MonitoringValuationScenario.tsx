import { useState } from 'react';
import { formatCurrency } from '../../lib/utils';
import type { AcquisitionHistory, AcquisitionReport } from '../../lib/monitoringAcquisition';
import { calculateMonitoringScenario, valuationCohort, type ValuationCohort } from '../../lib/monitoringValuation';

const currency = (cents: number | null) => cents === null ? 'Unavailable' : formatCurrency(cents / 100);

export default function MonitoringValuationScenario({ report, history }: { report: AcquisitionReport; history: AcquisitionHistory }) {
  const [cohort, setCohort] = useState<ValuationCohort>('known');
  const [multiples, setMultiples] = useState(['', '', '']);
  const [reduction, setReduction] = useState('0');
  const selectedCohort = cohort === 'reviewed' && !report.ownershipAvailable ? null : cohort;
  let base: ReturnType<typeof valuationCohort> = null;
  try { if (selectedCohort) base = valuationCohort(report, selectedCohort); } catch { /* invalid totals remain unavailable */ }
  const cohortLoss = history.movement.openingCohortLossPercent;
  return <section className="rounded-lg border border-gray-200 p-4 space-y-4">
    <div>
      <h5 className="font-semibold text-gray-900">Monitoring portfolio valuation scenarios</h5>
      <p className="text-sm text-gray-600 mt-1">Explore possible transaction prices using your own negotiated or adviser-supplied monthly RMR multiples. This is sensitivity analysis, not an appraisal, market quote, or guaranteed sale proceeds.</p>
    </div>
    <div className="grid sm:grid-cols-2 gap-3">
      <label className="text-sm font-medium text-gray-700">Revenue basis
        <select value={cohort} onChange={e => setCohort(e.target.value as ValuationCohort)} className="mt-1 block w-full rounded-lg border border-gray-300 p-2">
          <option value="known">All active agreements — known RMR</option>
          <option value="reviewed" disabled={!report.ownershipAvailable}>Dealer-held with recorded transfer permission</option>
        </select>
      </label>
      <label className="text-sm font-medium text-gray-700">Hypothetical reduction in selected RMR (%)
        <input type="text" inputMode="decimal" value={reduction} onChange={e => setReduction(e.target.value)} className="mt-1 block w-full rounded-lg border border-gray-300 p-2" />
        <span className="block text-xs font-normal text-gray-500 mt-1">0–100%; optional sensitivity, not a prediction or automatic attrition adjustment.</span>
      </label>
    </div>
    {!base ? <p role="status" className="text-sm text-amber-700">Selected revenue basis is unavailable. Verify the ownership report or select all known RMR.</p> : <>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-lg bg-gray-50 p-3"><p className="text-xs text-gray-600">Selected known monthly RMR</p><strong className="text-lg">{currency(base.rmr)}</strong><p className="text-xs text-gray-500">{base.knownRates} of {base.count} agreement rates known; {base.outsideCohort} outside the selected cohort</p></div>
        <div className="rounded-lg bg-gray-50 p-3"><p className="text-xs text-gray-600">Monthly direct gross profit</p><strong className="text-lg">{currency(base.grossProfit)}</strong><p className="text-xs text-gray-500">{base.completeCosts} of {base.count} agreements with complete inputs; {currency(base.costCoveredRmr)}/mo RMR on same cohort; not EBITDA</p></div>
        <div className="rounded-lg bg-gray-50 p-3"><p className="text-xs text-gray-600">Recorded 12-month opening-cohort loss</p><strong className="text-lg">{cohortLoss===null?'Unavailable':cohortLoss.toFixed(1)+'%'}</strong><p className="text-xs text-gray-500">Entire recorded agreement cohort, not a revenue forecast</p></div>
      </div>
      {base.unknownRates > 0 && <p role="status" className="text-sm text-amber-700">{base.unknownRates} selected agreements have unknown rates. Scenario amounts cover only known RMR, not the complete portfolio.</p>}
      {cohort === 'reviewed' && <p className="text-xs text-gray-600">This narrower cohort includes only current recorded dealer-holder and permission findings with signed-document evidence. It does not establish enforceability or consent, equipment ownership, or legal transfer readiness.</p>}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {['Scenario A','Scenario B','Scenario C'].map((label,index) => {
          const result = calculateMonitoringScenario(base.rmr,multiples[index],reduction);
          return <div key={label} className="rounded-lg border p-3 space-y-2">
            <label className="block text-sm font-medium">{label} scenario — monthly RMR multiple
              <input type="text" inputMode="decimal" placeholder="Enter multiple" value={multiples[index]} onChange={e => setMultiples(old => old.map((v,i)=>i===index?e.target.value:v))} className="mt-1 block w-full rounded-lg border border-gray-300 p-2" />
            </label>
            <p className="text-xs text-gray-500">Illustrative gross portfolio price</p>
            <strong className="text-xl text-gray-900">{result ? currency(result.value) : '—'}</strong>
            {result && <p className="text-xs text-gray-500">Adjusted RMR {currency(result.adjustedRmr)}/mo · prior to hypothetical reduction {currency(result.baseline)}</p>}
            {!result && multiples[index].trim() && <p role="status" className="text-xs text-amber-700">Check numeric inputs and revenue availability.</p>}
          </div>;
        })}
      </div>
      <p className="text-xs text-gray-500">Calculation: selected known monthly RMR × (1 − hypothetical reduction) × monthly RMR multiple. Gross price excludes transaction costs, debt, taxes, earnouts, holdbacks and working-capital adjustments. Inputs are not saved, sent, or included in the acquisition export.</p>
    </>}
  </section>;
}
