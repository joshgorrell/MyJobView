import { useCompletion } from '../../hooks/useCompletion';
import { useRef, useState } from 'react';
import { Calendar } from 'lucide-react';
import { QuickActionModal } from '../Shared/QuickActionModal';
import { WorkOrderSchedulePicker } from './WorkOrderSchedulePicker';
import type { ScheduleSelection } from '../../lib/workOrderScheduling';

interface Props {
  title: string;
  organizationId?: string | null;
  technicians: Array<{ id: string; full_name: string }>;
  initialTechnicianId?: string | null;
  initialSchedule?: ScheduleSelection;
  excludeWorkOrderIds?: string[];
  duplicateDetails?: { hours: number; description: string };
  onSave: (schedule: ScheduleSelection, technicianId: string, requestId: string, details?: { hours: number; description: string }) => Promise<void>;
  onClose: () => void;
}
export function ScheduleWorkOrderModal({ title, organizationId, technicians, initialTechnicianId, initialSchedule, excludeWorkOrderIds, duplicateDetails, onSave, onClose }: Props) {
  const completion = useCompletion(onClose);
  const [schedule, setSchedule] = useState(initialSchedule || { date: '', start: '', end: '' });
  const [ids, setIds] = useState(initialTechnicianId ? [initialTechnicianId] : []);
  const [validation, setValidation] = useState<string | null>('Check availability before saving.');
  const [hours, setHours] = useState(String(duplicateDetails?.hours ?? ''));
  const [description, setDescription] = useState(duplicateDetails?.description ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const requestId = useRef(crypto.randomUUID());
  const submitting = useRef(false);
  async function save() {
    if (submitting.current) return;
    submitting.current = true; setSaving(true); setError('');
    try { await onSave(schedule, ids[0], requestId.current, duplicateDetails ? { hours: Number(hours), description } : undefined); completion.complete(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to save the booking. Try again.'); }
    finally { submitting.current = false; setSaving(false); }
  }
  return <QuickActionModal title={title} icon={<Calendar />} scrollBody={false} showSuccess={completion.completed} successMessage="Booking saved!" successIcon={<Calendar className="h-20 w-20" strokeWidth={1.5} />} onClose={() => { if (completion.completed) completion.finish(); else if (!saving) onClose(); }}>
    <div className="flex flex-col min-h-0">
      <div className="overflow-y-auto min-h-0 p-4 space-y-3">
        <p className="text-sm text-secondary">Choose a technician and confirm the complete booking.</p>
        <WorkOrderSchedulePicker organizationId={organizationId} technicians={technicians} technicianIds={ids}
          onTechniciansChange={next => setIds(next.slice(-1))} value={schedule} onChange={setSchedule}
          onValidationChange={setValidation} excludeWorkOrderIds={excludeWorkOrderIds} initialMode="manual" />
        {duplicateDetails && <><label className="block text-sm">Estimated hours<input type="number" min="0.1" step="0.1" value={hours} onChange={e => setHours(e.target.value)} className="block w-full rounded-lg border border-subtle p-2" /></label><label className="block text-sm">Work instructions<textarea value={description} onChange={e => setDescription(e.target.value)} className="block w-full rounded-lg border border-subtle p-2" rows={4} /></label></>}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </div>
      <div className="shrink-0 p-4 border-t border-subtle flex gap-3">
        <button type="button" disabled={saving} onClick={onClose} className="flex-1 min-h-11 rounded-lg border border-subtle">Cancel</button>
        <button type="button" onClick={save} disabled={saving || !organizationId || ids.length !== 1 || !technicians.some(tech => tech.id === ids[0]) || !schedule.date || !schedule.start || !schedule.end || !!validation || (!!duplicateDetails && (!Number.isFinite(Number(hours)) || Number(hours) <= 0))}
          className="flex-1 min-h-11 rounded-lg bg-blue-600 text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save booking'}</button>
      </div>
    </div>
  </QuickActionModal>;
}
