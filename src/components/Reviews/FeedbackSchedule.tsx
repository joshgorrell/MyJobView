import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { programs } from './FeedbackTimelines';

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

export default function FeedbackSchedule({ organizationId }: { organizationId: string }) {
  const [preview, setPreview] = useState<Preview>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    async function loadSchedule() {
      try {
        const result = await supabase.rpc('preview_feedback_timeline_summary', { p_organization_id: organizationId });
        if (result.error) throw result.error;
        if (!cancelled) setPreview({ status: 'ready', rows: result.data || [] });
      } catch {
        if (!cancelled) setPreview({ status: 'error' });
      }
    }
    void loadSchedule();
    return () => { cancelled = true; };
  }, [organizationId]);

  return (
    <section aria-label="Feedback schedule" className="space-y-3 rounded-xl border border-gray-700 bg-gray-800 p-4">
      <h2 className="text-lg font-semibold text-white">Schedule</h2>
      <p className="text-sm text-gray-300">Shows up to 100 email steps due in the past seven days from saved timelines. Automatic email delivery is off.</p>
      {preview.status === 'loading' && <p role="status" className="text-gray-300">Loading schedule…</p>}
      {preview.status === 'error' && <p role="alert" className="text-amber-300">Unable to load the schedule. Reopen this tab to try again.</p>}
      {preview?.status === 'ready' && (
        preview.rows.length === 0 ? <p role="status" className="text-sm text-gray-300">No due steps found for saved drafts.</p> :
        <ul aria-label="Schedule results" className="divide-y divide-gray-700 text-sm text-gray-200">
          {preview.rows.map(row => <li key={row.timeline_key + ':' + (row.suppression_reason ?? '')} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2">
            <span>{programs.find(([key]) => key === row.timeline_key)?.[1] ?? 'Feedback timeline'}</span>
            <span>{row.suppression_reason ? (previewReasons[row.suppression_reason] ?? 'Blocked by a safety check') : 'Passed initial checks'} · {row.step_count}</span>
          </li>)}
        </ul>
      )}
    </section>
  );
}
