import { useEffect, useState } from 'react';
import SentFeedbackEmailViewer from './SentFeedbackEmailViewer';
import { supabase } from '../../lib/supabase';

const programs = [
  ['proposal_check', 'Proposal Check'],
  ['lost_opportunity', 'Lost Opportunity'],
  ['job_completion', 'Job Completion'],
  ['service_completion', 'Service Resolution'],
  ['support_completion', 'Support Resolution'],
  ['test_tune', 'Test & Tune'],
  ['one_year', 'Annual Check-In'],
] as const;
type Step = { delay_days: number; template_key: string };
type Draft = { timeline_key: string; steps: Step[] };
type MilestoneBatch = {
  run_date: string;
  projects_examined: number;
  test_tune_recorded: number;
  annual_check_in_recorded: number;
  next_after: string | null;
};
type PreviewRow = { timeline_key: string; suppression_reason: string | null; step_count: number };
type Preview = { status: 'loading' | 'error' } | { status: 'ready'; rows: PreviewRow[] };
const previewReasons: Record<string, string> = {
  delivery_already_recorded: 'Delivery already recorded',
  unavailable_template: 'Template unavailable',
  incompatible_template: 'Template incompatible',
  customer_responded: 'Customer already responded',
  legacy_work_order_feedback_exists: 'Work order feedback already sent',
  legacy_proposal_check_exists: 'Proposal check-in already sent',
  legacy_lost_review_exists: 'Lost opportunity feedback already sent',
  service_ineligible: 'Service request no longer qualifies',
  support_ineligible: 'Support request no longer qualifies',
  missing_source: 'Source record unavailable',
  missing_source_contact: 'Source record has no contact',
  missing_contact: 'Contact unavailable for this dealer',
  invalid_recipient: 'Contact email is missing or invalid',
  recipient_opted_out: 'Recipient opted out',
  recipient_consent_unverified: 'Recipient consent is unverified',
  test_tune_access_unavailable: 'Test & Tune access unavailable',
  project_milestone_unavailable: 'Project milestone date unavailable',
  project_milestone_changed: 'Project milestone date changed',
};

export default function FeedbackTimelines({ organizationId }: { organizationId: string }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [milestoneRun, setMilestoneRun] = useState<MilestoneBatch | null>(null);
  const [checkingMilestones, setCheckingMilestones] = useState(false);
  const [milestoneError, setMilestoneError] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<{id:string;source_id:string;recipient:string;subject:string;sent_at:string}[]>([]);
  const [historyState, setHistoryState] = useState<'loading'|'ready'|'error'>('loading');
  const [selectedEmail, setSelectedEmail] = useState<string|null>(null);
  useEffect(() => {
    let current = true;
    setHistory([]); setSelectedEmail(null); setHistoryState('loading');
    if (historyOpen) void (async () => {
      try {
        const result = await supabase.from('feedback_sent_email_snapshots').select('id,source_id,recipient,subject,sent_at').eq('organization_id',organizationId).eq('source_type','timeline').order('sent_at',{ascending:false}).limit(50);
        if (!current) return;
        if (result.error) throw result.error;
        setHistory(result.data || []); setHistoryState('ready');
      } catch { if (current) setHistoryState('error'); }
    })();
    return () => { current = false; };
  }, [organizationId, historyOpen]);
  const [drafts, setDrafts] = useState<Record<string, Step[]>>({});
  const [templates, setTemplates] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setReady(false);
    setPreview(null);
    setMilestoneRun(null);
    setMilestoneError('');
    setMessage('');
    setDrafts({});
    setTemplates([]);
    setError('');
    void (async () => {
      try {
        const result = await supabase.from('feedback_timeline_drafts').select('timeline_key,steps').eq('organization_id', organizationId);
        const catalog = await supabase.from('email_templates').select('template_type').eq('organization_id', organizationId).eq('is_active', true).order('template_type');
        if (!current) return;
        if (catalog.error) throw catalog.error;
        setTemplates(Array.from(new Set((catalog.data || []).map((row: { template_type: string }) => row.template_type))));
        if (result.error) throw result.error;
        setDrafts(Object.fromEntries(((result.data || []) as Draft[]).map(row => [row.timeline_key, row.steps])));
        setReady(true);
      } catch {
        if (current) setError('Unable to load timeline drafts. Reload this tab to try again.');
      }
    })();
    return () => { current = false; };
  }, [organizationId]);
  const change = (key: string, steps: Step[]) => {
    setDrafts(old => ({ ...old, [key]: steps }));
    setMessage('');
    setError('');
  };
  const save = async (key: string) => {
    if (!ready || saving || checkingMilestones || preview?.status === 'loading') return;
    const steps = drafts[key] || [];
    if (steps.length > 12 || steps.some((step, i) => !Number.isInteger(step.delay_days) || step.delay_days < 0 || step.delay_days > 365 || (i > 0 && step.delay_days <= steps[i - 1].delay_days) || (!templates.includes(step.template_key) || step.template_key !== 'feedback_' + key))) {
      setError('Use increasing whole-number days from 0 to 365 and an available active email template for every step.');
      return;
    }
    setSaving(true); setError(''); setMessage('');
    try {
      const result = await supabase.from('feedback_timeline_drafts').upsert({ organization_id: organizationId, timeline_key: key, steps }, { onConflict: 'organization_id,timeline_key' });
      if (result.error?.code === '23514' && result.error.message === 'Choose an active template for this dealer') {
        setError('The email template is no longer active. Your edits are still here.');
        return;
      }
      if (result.error) throw result.error;
      setPreview(null);
      setMessage('Draft saved. No email was scheduled.');
    } catch { setError('Unable to save draft. Your edits are still here.'); }
    finally { setSaving(false); }
  };
  const runPreview = async () => {
    if (saving || checkingMilestones || preview?.status === 'loading') return;
    setPreview({ status: 'loading' });
    try {
      const result = await supabase.rpc('preview_feedback_timeline_summary', { p_organization_id: organizationId });
      if (result.error) throw result.error;
      setPreview({ status: 'ready', rows: result.data || [] });
    } catch {
      setPreview({ status: 'error' });
    }
  };

  const recordMilestones = async () => {
    if (!ready || saving || checkingMilestones || preview?.status === 'loading') return;
    const previous = milestoneRun?.next_after ? milestoneRun : null;
    setCheckingMilestones(true);
    setMilestoneError('');
    try {
      const result = await supabase.rpc('record_today_feedback_project_milestones', {
        p_organization_id: organizationId,
        p_after: previous?.next_after ?? null,
        p_run_date: previous?.run_date ?? null,
      });
      if (result.error?.code === '22023') {
        setMilestoneRun(null);
        setMilestoneError('The date changed. Start a new milestone check.');
        return;
      }
      const batch = result.data?.[0] as MilestoneBatch | undefined;
      if (result.error || !batch) throw result.error ?? new Error('Missing milestone result');
      setMilestoneRun({
        ...batch,
        projects_examined: (previous?.projects_examined ?? 0) + batch.projects_examined,
        test_tune_recorded: (previous?.test_tune_recorded ?? 0) + batch.test_tune_recorded,
        annual_check_in_recorded: (previous?.annual_check_in_recorded ?? 0) + batch.annual_check_in_recorded,
      });
      if (batch.test_tune_recorded || batch.annual_check_in_recorded) setPreview(null);
    } catch {
      setMilestoneError('Unable to record this batch. Try again.');
    } finally {
      setCheckingMilestones(false);
    }
  };

  return <section aria-label="Feedback timelines" className="space-y-4">
    <div><h2 className="text-lg font-semibold text-white">Timelines</h2><p className="text-sm text-gray-300">Draft configuration only. Saving does not change existing automations, enroll customers or send emails. Select the dedicated active feedback template. If none is available, leave the draft empty until the template is configured.</p></div>
    <section aria-label="Timeline dry run" className="space-y-3 rounded-xl border border-gray-700 bg-gray-800 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-white">Timeline dry run</h3>
        <button type="button" onClick={() => void runPreview()} disabled={!ready || saving || checkingMilestones || preview?.status === 'loading'}
          className="min-h-11 rounded border border-gray-600 px-3 text-sm font-semibold text-white disabled:opacity-50">
          {preview?.status === 'loading' ? 'Running preview…' : 'Run preview'}
        </button>
      </div>
      <p className="text-sm text-gray-300">Checks up to 100 due steps from the past seven days using saved drafts. No emails are scheduled or sent.</p>
      {preview?.status === 'error' && <p role="alert" className="text-amber-300">Unable to run the timeline preview. Try again.</p>}
      {preview?.status === 'ready' && (
        preview.rows.length === 0 ? <p role="status" className="text-sm text-gray-300">No due steps found for saved drafts.</p> :
        <ul aria-label="Preview results" className="divide-y divide-gray-700 text-sm text-gray-200">
          {preview.rows.map(row => <li key={row.timeline_key + ':' + (row.suppression_reason ?? '')} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2">
            <span>{programs.find(([key]) => key === row.timeline_key)?.[1] ?? 'Feedback timeline'}</span>
            <span>{row.suppression_reason ? (previewReasons[row.suppression_reason] ?? 'Blocked by a safety check') : 'Passed initial checks'} · {row.step_count}</span>
          </li>)}
        </ul>
      )}
      <div className="space-y-2 border-t border-gray-700 pt-3">
        <p className="text-sm text-gray-300">Record Test &amp; Tune and Annual Check-In milestones due today (UTC) for this preview.</p>
        <button type="button" onClick={() => void recordMilestones()}
          disabled={!ready || saving || checkingMilestones || preview?.status === 'loading'}
          className="min-h-11 rounded border border-gray-600 px-3 text-sm font-semibold text-white disabled:opacity-50">
          {checkingMilestones ? 'Checking projects…' : milestoneRun?.next_after ? 'Continue checking projects' : 'Record today’s milestones'}
        </button>
        {milestoneError && <p role="alert" className="text-amber-300">{milestoneError}</p>}
        {milestoneRun && <p role="status" className="text-sm text-gray-200">
          {milestoneRun.projects_examined} projects checked · {milestoneRun.test_tune_recorded} Test &amp; Tune · {milestoneRun.annual_check_in_recorded} Annual Check-In
          {milestoneRun.next_after ? ' · More projects to check' : ' · Complete'}
        </p>}
      </div>
    </section>
    <div className="rounded-xl border border-gray-700 bg-gray-800 p-4">
      <button type="button" aria-expanded={historyOpen} onClick={()=>setHistoryOpen(v=>!v)} className="min-h-11 font-semibold text-white">{historyOpen?'Hide':'Show'} sent email history</button>
      {historyOpen && <div className="space-y-2"><p className="text-xs text-gray-400">Latest 50 archived timeline emails. Drafts do not send emails.</p>{historyState==='loading'?<p>Loading history…</p>:historyState==='error'?<p role="alert" className="text-amber-300">Timeline email archive unavailable.</p>:!history.length?<p className="text-gray-400">No archived timeline emails.</p>:history.map(row=><div key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-700 py-2"><div className="min-w-0 break-words text-sm text-gray-200"><p>{row.subject}</p><p className="text-gray-400">{row.recipient} · {new Date(row.sent_at).toLocaleString()}</p></div><button type="button" className="min-h-11 text-cyan-300" onClick={()=>setSelectedEmail(row.id)}>View Email</button></div>)}</div>}
    </div>
    {selectedEmail && <SentFeedbackEmailViewer key={organizationId+':'+selectedEmail} organizationId={organizationId} sourceId={selectedEmail} snapshotId={selectedEmail} sourceType="timeline" onClose={()=>setSelectedEmail(null)}/>}
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {message && <p role="status" className="text-green-300">{message}</p>}
    {!ready && !error && <p className="text-gray-400">Loading drafts…</p>}
    {ready && programs.map(([key, label]) => {
      const steps = drafts[key] || [];
      const compatibleTemplates = templates.filter(template => template === 'feedback_' + key);
      const defaultTemplate = compatibleTemplates[0];
      return <fieldset key={key} disabled={saving || checkingMilestones || preview?.status === 'loading'} className="min-w-0 space-y-3 rounded-xl border border-gray-700 bg-gray-800 p-4">
        <legend className="px-1 font-semibold text-white">{label}</legend>
        {!defaultTemplate && <p className="text-sm text-gray-400">Activate this timeline’s dedicated template before adding steps.</p>}
        {!steps.length && defaultTemplate && <p className="text-sm text-gray-400">No draft steps configured.</p>}
        {steps.map((step, i) => <div key={i} className="flex flex-wrap items-end gap-2">
          <label className="text-sm text-gray-200">Day<input aria-label={label + ' step ' + (i + 1) + ' day'} type="number" min={0} max={365} step={1} value={Number.isNaN(step.delay_days) ? '' : step.delay_days} onChange={e => change(key, steps.map((s, n) => n === i ? {...s, delay_days: e.target.valueAsNumber} : s))} className="block w-24 rounded border border-gray-600 bg-gray-900 p-2"/></label>
          <label className="min-w-0 flex-1 text-sm text-gray-200">Email template<select value={step.template_key} onChange={e => change(key, steps.map((s, n) => n === i ? {...s, template_key: e.target.value} : s))} className="block w-full rounded border border-gray-600 bg-gray-900 p-2"><option value="">Select a template</option>{step.template_key && !compatibleTemplates.includes(step.template_key) && <option value={step.template_key} disabled>{step.template_key} (unavailable)</option>}{compatibleTemplates.map(template => <option key={template} value={template}>{template.replace(/_/g, " ")}</option>)}</select></label>
          <button type="button" onClick={() => change(key, steps.filter((_, n) => n !== i))} className="min-h-11 rounded border border-gray-600 px-3 text-sm text-gray-200">Remove</button>
        </div>)}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!defaultTemplate || steps.length >= 12 || (steps[steps.length - 1]?.delay_days ?? -1) >= 365} onClick={() => change(key, [...steps, {delay_days: (steps[steps.length - 1]?.delay_days ?? -1) + 1, template_key: defaultTemplate}])} className="min-h-11 rounded border border-gray-600 px-3 text-sm text-white disabled:opacity-50">Add step</button>
          <button type="button" onClick={() => void save(key)} className="min-h-11 rounded bg-cyan-700 px-3 text-sm font-semibold text-white">Save draft</button>
        </div>
      </fieldset>;
    })}
  </section>;
}
