export interface AdditionalLaborPhase {
  phase_id: string;
  hours: number;
}

export interface LaborPhaseOption {
  id: string;
  name: string;
  default_price: number | null;
}

export function validAdditionalLaborPhases(rows: AdditionalLaborPhase[], primaryPhase: string | null) {
  if (!rows.length) return true;
  return !!primaryPhase && new Set(rows.map(row => row.phase_id)).size === rows.length &&
    rows.every(row => row.phase_id && row.phase_id !== primaryPhase && Number.isFinite(row.hours) && row.hours > 0 && row.hours <= 9999);
}

export function additionalLaborPerUnit(rows: AdditionalLaborPhase[], phases: LaborPhaseOption[]) {
  return rows.reduce((total, row) => total + row.hours * (phases.find(phase => phase.id === row.phase_id)?.default_price ?? 0), 0);
}

export function snapshotAdditionalLabor(rows: AdditionalLaborPhase[], phases: LaborPhaseOption[], quantity: number) {
  return rows.map(row => {
    const phase = phases.find(candidate => candidate.id === row.phase_id);
    if (!phase) throw new Error('Replace any unavailable labor phases before adding this item.');
    const rate = phase.default_price ?? 0;
    return { ...row, name: phase.name, rate, total: row.hours * quantity * rate };
  });
}

export default function AdditionalLaborPhases({ rows, phases, primaryPhase, onChange }: {
  rows: AdditionalLaborPhase[];
  phases: LaborPhaseOption[];
  primaryPhase: string | null;
  onChange?: (rows: AdditionalLaborPhase[]) => void;
}) {
  const available = phases.filter(phase => phase.id !== primaryPhase && !rows.some(row => row.phase_id === phase.id));
  return <div className="space-y-2">
    {rows.map((row, index) => {
      const phase = phases.find(option => option.id === row.phase_id);
      if (!onChange) return <p key={row.phase_id} className="text-xs">{phase?.name || 'Unavailable phase'} · {row.hours} h / unit</p>;
      const change = (patch: Partial<AdditionalLaborPhase>) =>
        onChange(rows.map((entry, position) => position === index ? { ...entry, ...patch } : entry));
      return <div key={index} className="grid grid-cols-[minmax(0,1fr)_5.5rem_auto] items-center gap-1">
        <select aria-label={`Labor phase ${index + 2}`} value={row.phase_id} onChange={event => change({ phase_id: event.target.value })} className="min-w-0 rounded border bg-gray-50 p-2 text-sm">
          <option value="">Select phase</option>
          {row.phase_id && !phase && <option value={row.phase_id}>Unavailable phase</option>}
          {phase && <option value={phase.id}>{phase.name}</option>}
          {available.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
        </select>
        <input aria-label={`Hours per unit, phase ${index + 2}`} type="number" min="0" max="9999" step="any" value={row.hours || ''} onChange={event => change({ hours: Number(event.target.value) })} className="min-w-0 rounded border bg-gray-50 p-2 text-sm" />
        <button type="button" aria-label={`Remove labor phase ${index + 2}`} onClick={() => onChange(rows.filter((_, position) => position !== index))} className="rounded px-2 py-1 text-gray-500 hover:text-red-600">×</button>
      </div>;
    })}
    {onChange && available.length > 0 && <button type="button" disabled={!primaryPhase} onClick={() => onChange([...rows, { phase_id: '', hours: 0 }])} className="rounded py-1 text-sm font-medium text-blue-600 disabled:opacity-50">+ Add phase</button>}
    {rows.length > 0 && <p className="text-xs text-gray-500">{additionalLaborPerUnit(rows, phases).toLocaleString('en-US', { style: 'currency', currency: 'USD' })} additional labor / unit</p>}
  </div>;
}
