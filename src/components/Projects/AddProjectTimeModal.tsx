import { createTimestampInTimezone, formatDateInTimezone, formatTimeInTimezone, getOrganizationTimezone } from '../../lib/timezoneUtils';
import { useEmployeeTimePolicy } from '../../hooks/useEmployeeTimePolicy';
import { ManualJobTimeRequestModal } from '../Technician/ManualJobTimeRequestModal';
import { useState, useEffect, useRef } from 'react';
import { Clock, Briefcase, ChevronDown } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { QuickActionModal } from '../Shared/QuickActionModal';

interface Project {
  id: string;
  project_number: string;
  name: string;
  status: string;
}

interface StaffMember {
  id: string;
  full_name: string;
}

interface LaborPhase {
  id: string;
  name: string;
  sort_order: number | null;
}

interface AddProjectTimeModalProps {
  preselectedProjectId?: string;
  preselectedProjectName?: string;
  onClose: () => void;
  onSave: () => void;
}

const DURATION_OPTIONS = [
  { label: '30m', hours: 0.5 },
  { label: '1h', hours: 1 },
  { label: '2h', hours: 2 },
  { label: '3h', hours: 3 },
  { label: 'Custom', hours: null },
];

const ACTIVITY_TYPES = [
  { value: 'site_survey', label: 'Site Survey' },
  { value: 'customer_meeting', label: 'Meeting' },
  { value: 'training', label: 'Training' },
  { value: 'other', label: 'Other' },
];

export function AddProjectTimeModal({
  preselectedProjectId,
  preselectedProjectName,
  onClose,
  onSave,
}: AddProjectTimeModalProps) {
  const { profile } = useAuth();
  const policy = useEmployeeTimePolicy();
  const [projects, setProjects] = useState<Project[]>([]);
  const [staffMembers, setStaffMembers] = useState<StaffMember[]>([]);
  const [laborPhases, setLaborPhases] = useState<LaborPhase[]>([]);
  const [projectId, setProjectId] = useState(preselectedProjectId || '');
  const [projectSearch, setProjectSearch] = useState('');
  const [showProjectDropdown, setShowProjectDropdown] = useState(false);
  const [staffId, setStaffId] = useState(profile?.id || '');
  const [entryDate, setEntryDate] = useState('');
  const [selectedDuration, setSelectedDuration] = useState<number | null>(1);
  const [customHours, setCustomHours] = useState('');
  const [isCustom, setIsCustom] = useState(false);
  const [activityType, setActivityType] = useState('');
  const [laborPhaseId, setLaborPhaseId] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getOrganizationTimezone().then(tz => setEntryDate(d => d || formatDateInTimezone(new Date().toISOString(),tz)));
    loadStaffMembers();
    loadLaborPhases();
    if (!preselectedProjectId) loadProjects();
  }, [policy.ready, policy.canManage]);

  async function loadStaffMembers() {
    const { data } = await supabase
      .from('profiles')
      .select('id, full_name')
      .not('role', 'in', '("portal_user")')
      .order('full_name');
    setStaffMembers(policy.canManage ? data || [] : data?.filter(p => p.id === profile?.id) || []);
  }

  async function loadLaborPhases() {
    const { data } = await supabase
      .from('labor_phases')
      .select('id, name, sort_order')
      .eq('is_active', true)
      .order('sort_order', { ascending: true });
    setLaborPhases(data || []);
  }

  async function loadProjects() {
    const { data, error } = await supabase
      .from('projects')
      .select('id, project_number, name, status')
      .in('status', ['active', 'planning'])
      .order('created_at', { ascending: false });
    if (error) console.error('Error loading projects:', error);
    setProjects(data || []);
  }

  const filteredProjects = projects.filter(p => {
    if (!projectSearch) return true;
    const q = projectSearch.toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      p.project_number.toLowerCase().includes(q)
    );
  });

  const selectedProject = projects.find(p => p.id === projectId);

  function handleDurationSelect(hours: number | null) {
    if (hours === null) {
      setIsCustom(true);
      setSelectedDuration(null);
    } else {
      setIsCustom(false);
      setSelectedDuration(hours);
      setCustomHours('');
    }
  }

  function getEffectiveHours(): number | null {
    if (isCustom) {
      const val = parseFloat(customHours);
      return isNaN(val) || val <= 0 ? null : val;
    }
    return selectedDuration;
  }

  function getActivityLabel(): string {
    const found = ACTIVITY_TYPES.find(a => a.value === activityType);
    return found ? found.label : '';
  }

  async function handleSave() {
    if (savingRef.current || !policy.ready || (!policy.canManage && policy.basis === 'work_allocation')) return;
    setError(null);
    const hours = getEffectiveHours();
    if (!entryDate) { setError('Please select a work date.'); return; }
    if (!projectId) { setError('Please select a project.'); return; }
    if (!policy.canManage && staffId !== profile?.id) { setError('You may only allocate your own time.'); return; }
    if (!staffId) { setError('Please select a staff member.'); return; }
    if (!hours) { setError('Please select or enter a valid duration.'); return; }
    if (!activityType) { setError('Please select an activity type.'); return; }
    if (!laborPhaseId) { setError('Please select a labor phase.'); return; }
    if (activityType === 'other' && !notes.trim()) {
      setError('Please add a note describing the activity.');
      return;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      const now = new Date();
      const timezone = await getOrganizationTimezone();
      const clockOut = new Date(createTimestampInTimezone(entryDate,formatTimeInTimezone(now.toISOString(),timezone),timezone));
      const clockIn = new Date(clockOut.getTime() - hours * 60 * 60 * 1000);

      const noteText = notes.trim()
        ? `${getActivityLabel()}: ${notes.trim()}`
        : getActivityLabel();

      const { error: insertError } = await supabase
        .from('time_entries')
        .insert({
          technician_id: staffId,
          project_id: projectId,
          work_order_id: null,
          entry_date: entryDate,
          clock_in: clockIn.toISOString(),
          clock_out: clockOut.toISOString(),
          total_hours: hours,
          break_minutes: 0,
          notes: noteText,
          entry_type: 'project',
          status: policy.canManage ? 'approved' : 'submitted',
          labor_phase_id: laborPhaseId,
        });

      if (insertError) throw insertError;
      onSave();
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to save time entry.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const canManageOthers = profile?.role && ['admin', 'manager', 'service_manager', 'sales_manager'].includes(profile.role);

  if (policy.loading || !policy.ready) return <QuickActionModal title="Time configuration" icon={<Clock className="w-5 h-5" />} onClose={onClose}><p>Loading time configuration. If this persists, close and try again.</p></QuickActionModal>;
  if (!policy.canManage && policy.basis === 'work_allocation') return <ManualJobTimeRequestModal onClose={onClose} onSubmitted={onSave} />;
  return (
    <QuickActionModal
      responsiveQuickAction
      scrollBody={false}
      title="Add Project Time"
      subtitle="Log time outside of a work order"
      icon={<Clock className="w-5 h-5 text-white" />}
      accentColor="from-blue-600 to-cyan-700"
      onClose={() => { if (!savingRef.current) onClose(); }}
    >
          {/* Form body */}
          <div className="qam-scroll overflow-y-auto min-h-0 flex-1 p-3 sm:p-6 space-y-3">

            {/* Project */}
            <div>
              <label className="block text-sm font-medium text-secondary mb-1.5">
                Project
              </label>
              {preselectedProjectId ? (
                <div className="flex items-center gap-2 px-3 py-2 bg-surface border border-subtle rounded-lg">
                  <Briefcase className="w-4 h-4 text-blue-400 shrink-0" />
                  <span className="text-sm text-primary truncate">{preselectedProjectName || 'Selected Project'}</span>
                </div>
              ) : (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowProjectDropdown(v => !v)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-surface border border-subtle rounded-lg text-left hover:border-strong transition-colors"
                  >
                    <span className={`text-sm truncate ${selectedProject ? 'text-primary' : 'text-gray-500'}`}>
                      {selectedProject
                        ? `${selectedProject.project_number} — ${selectedProject.name}`
                        : 'Select a project...'}
                    </span>
                    <ChevronDown className={`w-4 h-4 text-muted shrink-0 transition-transform ${showProjectDropdown ? 'rotate-180' : ''}`} />
                  </button>

                  {showProjectDropdown && (
                    <>
                      <div
                        className="fixed inset-0 z-10 sm:hidden"
                        onClick={() => setShowProjectDropdown(false)}
                      />
                      <div className="absolute top-full left-0 right-0 mt-1 bg-surface border border-subtle rounded-lg shadow-xl z-20 max-h-52 overflow-hidden flex flex-col">
                        <div className="p-2 border-b border-subtle">
                          <input
                            type="text"
                            placeholder="Search projects..."
                            value={projectSearch}
                            onChange={e => setProjectSearch(e.target.value)}
                            className="w-full bg-canvas border border-subtle rounded px-2 py-1.5 text-sm text-primary placeholder:text-muted focus:outline-none focus:border-blue-500"
                          />
                        </div>
                        <div className="overflow-y-auto">
                          {filteredProjects.length === 0 ? (
                            <div className="px-3 py-3 text-sm text-gray-500 text-center">No active projects found</div>
                          ) : (
                            filteredProjects.map(p => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => {
                                  setProjectId(p.id);
                                  setShowProjectDropdown(false);
                                  setProjectSearch('');
                                }}
                                className="w-full px-3 py-2.5 text-left hover:bg-elevated transition-colors border-b border-subtle/40 last:border-0"
                              >
                                <div className="text-sm text-primary font-medium">{p.project_number} — {p.name}</div>
                              </button>
                            ))
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Staff Member + Date side by side */}
            <div className={canManageOthers ? 'grid grid-cols-1 sm:grid-cols-2 gap-3' : ''}>
              {canManageOthers && (
                <div>
                  <label className="block text-sm font-medium text-secondary mb-1.5">
                    Staff
                  </label>
                  <select
                    value={staffId}
                    onChange={e => setStaffId(e.target.value)}
                    className="w-full bg-surface border border-subtle rounded-lg px-2.5 py-2 text-sm text-primary focus:outline-none focus:border-blue-500 transition-colors"
                  >
                    <option value="">Select...</option>
                    {staffMembers.map(s => (
                      <option key={s.id} value={s.id}>{s.full_name}</option>
                    ))}
                  </select>
                </div>
              )}
              <div className={canManageOthers ? '' : 'w-full'}>
                <label className="block text-sm font-medium text-secondary mb-1.5">
                  Date
                </label>
                <input
                  type="date"
                  value={entryDate}
                  onChange={e => setEntryDate(e.target.value)}
                  className="w-full bg-surface border border-subtle rounded-lg px-2.5 py-2 text-sm text-primary focus:outline-none focus:border-blue-500 transition-colors"
                />
              </div>
            </div>

            {/* Duration */}
            <div>
              <label className="block text-sm font-medium text-secondary mb-1.5">
                Duration
              </label>
              <div className="flex gap-2">
                {DURATION_OPTIONS.map(opt => {
                  const active = opt.hours === null ? isCustom : (!isCustom && selectedDuration === opt.hours);
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => handleDurationSelect(opt.hours)}
                      className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-all ${
                        active
                          ? 'bg-blue-600 border-blue-500 text-white'
                          : 'bg-surface border-subtle text-secondary hover:border-gray-500 hover:text-primary'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              {isCustom && (
                <div className="mt-2 flex items-center gap-2">
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0.25"
                    step="0.25"
                    placeholder="0.00"
                    value={customHours}
                    onChange={e => setCustomHours(e.target.value)}
                    className="w-28 bg-surface border border-subtle rounded-lg px-3 py-2 text-sm text-primary focus:outline-none focus:border-blue-500 transition-colors"
                  />
                  <span className="text-sm text-muted">hours</span>
                </div>
              )}
            </div>

            {/* Labor Phase + Activity Type side by side */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-secondary mb-1.5">
                  Labor Phase <span className="text-red-400 normal-case font-normal">(required)</span>
                </label>
                <select
                  value={laborPhaseId}
                  onChange={e => setLaborPhaseId(e.target.value)}
                  className={`w-full bg-surface border rounded-lg px-2.5 py-2 text-sm text-primary focus:outline-none focus:border-blue-500 transition-colors ${
                    !laborPhaseId && error === 'Please select a labor phase.' ? 'border-red-500' : 'border-subtle'
                  }`}
                >
                  <option value="" disabled>— Select a phase —</option>
                  {laborPhases.map(p => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-secondary mb-1.5">
                  Activity
                </label>
                <select
                  value={activityType}
                  onChange={e => setActivityType(e.target.value)}
                  className="w-full bg-surface border border-subtle rounded-lg px-2.5 py-2 text-sm text-primary focus:outline-none focus:border-blue-500 transition-colors"
                >
                  <option value="">Select...</option>
                  {ACTIVITY_TYPES.map(a => (
                    <option key={a.value} value={a.value}>{a.label}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Notes */}
            <div>
              <label className="block text-sm font-medium text-secondary mb-1.5">
                Notes {activityType === 'other' && <span className="text-red-400 normal-case font-normal">(required)</span>}
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="Optional details..."
                className="w-full bg-surface border border-subtle rounded-lg px-3 py-2 text-sm text-primary placeholder:text-muted focus:outline-none focus:border-blue-500 transition-colors resize-none"
              />
            </div>

            {error && (
              <div className="px-3 py-2 bg-red-500/15 border border-red-500/40 rounded-lg text-sm text-red-400">
                {error}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-4 py-3 sm:px-6 border-t border-subtle/50 flex items-stretch sm:items-center justify-end gap-2 shrink-0">
            <button
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2.5 sm:py-2 text-sm text-muted hover:text-primary transition-colors text-center"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex-1 sm:flex-none px-5 py-2.5 sm:py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-blue-800 disabled:text-blue-400 text-white text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-2"
            >
              {saving ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Saving...
                </>
              ) : (
                'Save Time Entry'
              )}
            </button>
          </div>
    </QuickActionModal>
  );
}
