import { useEffect, useState, type FormEvent } from 'react';
import type { FixedIncentiveRule } from '../Commissions/FixedIncentiveRuleSettings';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';

type Share = { key: string; employeeId: string; assignment: 'Technician' | 'Project manager'; amount: string };
type Review = { id: string; status: string; fixed: boolean; amount: number; actualHours: number | null; canApprove: boolean };
type Evaluation = { rule: FixedIncentiveRule | null; review: Review | null };
const blankShare = (): Share => ({ key: crypto.randomUUID(), employeeId: '', assignment: 'Technician', amount: '' });
const money = (value: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);

export function ProjectIncentiveEvaluation({ projectId }: { projectId: string }) {
  const { profile } = useAuth();
  if (!profile?.organization_id || !profile.is_active || !['admin','finance','production_manager'].includes(profile.role)) return null;
  return <EvaluationForm key={profile.id + ':' + projectId} projectId={projectId} organizationId={profile.organization_id}
    canSubmit={profile.role !== 'finance'} />;
}

function EvaluationForm({ projectId, organizationId, canSubmit }: { projectId: string; organizationId: string; canSubmit: boolean }) {
  const [review, setReview] = useState<Evaluation | null>(null);
  const [employees, setEmployees] = useState<{ id: string; full_name: string }[]>([]);
  const [shares, setShares] = useState<Share[]>(() => [blankShare()]);
  const [quality, setQuality] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void supabase.rpc('get_fixed_project_incentive', { p_project: projectId }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error || !data) { setError('Unable to verify the project incentive.'); return; }
      setReview(data);
    });
    if (canSubmit) void supabase.from('profiles').select('id,full_name').eq('organization_id',organizationId)
      .eq('is_active',true).is('contact_id',null).order('full_name').abortSignal(controller.signal)
      .then(({ data }) => { if (!controller.signal.aborted) setEmployees(data || []); });
    return () => controller.abort();
  }, [projectId, organizationId, canSubmit, reload]);

  function updateShare(key: string, value: Partial<Share>) {
    setShares(old => old.map(share => share.key === key ? { ...share, ...value } : share));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review?.rule || busy) return;
    setBusy(true); setError('');
    try {
      const { error } = await supabase.rpc('submit_fixed_project_incentive', {
        p_project: projectId, p_revision: review.rule.revision, p_quality: quality,
        p_allocations: shares.map(share => ({ employee_id: share.employeeId, assignment: share.assignment, amount_cents: Math.round(Number(share.amount) * 100) })),
      });
      if (error) setError(error.message);
      else setReload(value => value + 1);
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!review?.review || busy) return;
    setBusy(true); setError('');
    try {
      const { error } = await supabase.rpc('approve_fixed_project_incentive', { p_calculation: review.review.id });
      if (error) setError(error.message);
      else setReload(value => value + 1);
    } finally {
      setBusy(false);
    }
  }

  if (!review?.rule && !review?.review && !error) return null;
  const cents = shares.reduce((sum, share) => sum + Math.round(Number(share.amount) * 100), 0);
  const input = 'mt-1 block w-full rounded border border-gray-600 bg-gray-900 p-2';
  const primary = 'rounded bg-blue-600 px-3 py-2 text-sm text-white disabled:opacity-50';
  return <section className="space-y-3 rounded-lg border border-gray-700 bg-gray-800 p-4">
    <h3 className="font-semibold text-white">Project incentive</h3>
    {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    {review?.review ? <>
      <p className="text-sm text-gray-300">{money(review.review.amount)} · {review.review.status === 'provisional' ? 'Pending review' : review.review.status}</p>
      {review.review.actualHours !== null && <p className="text-sm text-gray-400">{review.review.actualHours} approved project hours at submission</p>}
      {review.review.fixed && review.review.status === 'provisional' && review.review.canApprove &&
        <button type="button" disabled={busy} onClick={() => void approve()} className={primary}>Approve incentive</button>}
    </> : canSubmit && review?.rule && <form onSubmit={save} className="space-y-3 text-sm text-gray-300">
      <p>Approved pool <strong>{money(review.rule.amountCents / 100)}</strong></p>
      {shares.map(share => <div key={share.key} className="grid items-end gap-2 sm:grid-cols-4">
        <label>Recipient
          <select value={share.employeeId} required onChange={event => updateShare(share.key,{ employeeId: event.target.value })} className={input}>
            <option value="">Choose employee</option>
            {employees.map(employee => <option key={employee.id} value={employee.id}>{employee.full_name}</option>)}
          </select>
        </label>
        <label>Assignment
          <select value={share.assignment} onChange={event => updateShare(share.key,{ assignment: event.target.value as Share['assignment'] })} className={input}>
            <option>Technician</option><option>Project manager</option>
          </select>
        </label>
        <label>Amount ($)
          <input type="number" min=".01" step=".01" value={share.amount} required onChange={event => updateShare(share.key,{ amount: event.target.value })} className={input} />
        </label>
        {shares.length > 1 && <button type="button" onClick={() => setShares(old => old.filter(row => row.key !== share.key))} className="justify-self-start underline">Remove recipient</button>}
      </div>)}
      <button type="button" disabled={shares.length >= 30} onClick={() => setShares(old => [...old,blankShare()])} className="underline disabled:opacity-50">Add recipient</button>
      <p>Allocated {money(cents / 100)}</p>
      <label className="flex items-center gap-2"><input checked={quality} onChange={event => setQuality(event.target.checked)} type="checkbox" required /> Project passed quality review</label>
      <button type="submit" disabled={busy || !quality || cents !== review.rule.amountCents} className={primary}>Submit for approval</button>
    </form>}
  </section>;
}
