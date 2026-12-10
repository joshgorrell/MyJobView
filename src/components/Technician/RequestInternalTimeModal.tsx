import { QuickActionModal } from '../Shared/QuickActionModal';
import { notify } from '../../lib/feedback';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { getOrganizationTimezone, formatDateInTimezone } from '../../lib/timezoneUtils';
import { useAuth } from '../../contexts/AuthContext';
import {
  Wrench, BookOpen, Clock, CheckCircle, AlertCircle, Send
} from 'lucide-react';

interface CompanySettings {
  id: string;
  shop_time_request_enabled: boolean;
  training_time_request_enabled: boolean;
  time_request_requires_approval: boolean;
}

interface RequestInternalTimeModalProps {
  companySettings: CompanySettings;
  onClose: () => void;
  onSubmitted: () => void;
  initialSessionType?: 'shop_time' | 'training';
}

const DURATION_OPTIONS = [
  { label: '30 min', value: 0.5 },
  { label: '1 hour', value: 1 },
  { label: '2 hours', value: 2 },
  { label: '4 hours', value: 4 },
];

type Step = 'type' | 'details' | 'success';

export function RequestInternalTimeModal({
  companySettings,
  onClose,
  onSubmitted,
  initialSessionType,
}: RequestInternalTimeModalProps) {
  const { profile } = useAuth();
  const [step, setStep] = useState<Step>(initialSessionType ? 'details' : 'type');
  const stepRef = useRef<HTMLDivElement>(null);
  useEffect(() => { stepRef.current?.focus({ preventScroll: true }); }, [step]);
  const [sessionType, setSessionType] = useState<'shop_time' | 'training' | null>(initialSessionType ?? null);
  const [selectedDuration, setSelectedDuration] = useState<number>(1);
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [requiresApproval, setRequiresApproval] = useState(true);

  function getDuration(): number {
    return selectedDuration;
  }

  function canAdvance(): boolean {
    if (step === 'type') return sessionType !== null;
    if (step === 'details') {
      const d = getDuration();
      return d > 0 && d <= 12 && reason.trim().length >= 3;
    }
    return false;
  }

  async function handleSubmit() {
    if (!profile || !sessionType) return;
    const duration = getDuration();
    if (duration <= 0 || duration > 12) return;

    setSubmitting(true);
    try {
      const today = formatDateInTimezone(new Date().toISOString(), await getOrganizationTimezone());
      const needsApproval = true;
      setRequiresApproval(needsApproval);

      const status = needsApproval ? 'pending_approval' : 'scheduled';
      const defaultTitle = sessionType === 'shop_time' ? 'Shop Time Request' : 'Training Request';

      const { error } = await supabase
        .from('internal_time_sessions')
        .insert({
          session_type: sessionType,
          title: defaultTitle,
          description: reason.trim(),
          session_date: today,
          assigned_to: profile.id,
          requested_by: profile.id,
          request_reason: reason.trim(),
          predetermined_hours: duration,
          status,
          notes: notes.trim() || null,
          created_by: profile.id,
        });

      if (error) throw error;

      setStep('success');
      onSubmitted();
    } catch (err: any) {
      console.error('Error submitting request:', err);
      notify(err.message || 'Failed to submit request', { theme: 'blue', tone: 'error' });
    } finally {
      setSubmitting(false);
    }
  }

  const accentShop = 'from-amber-500 to-amber-600';
  const accentTraining = 'from-teal-600 to-teal-700';
  const headerGradient = sessionType === 'training' ? accentTraining : accentShop;

  return (
    <QuickActionModal
      title={sessionType === "training" ? "Request Training Time" : sessionType === "shop_time" ? "Request Shop Time" : "Request Shop / Training Time"}
      responsiveQuickAction
      scrollBody={step !== "details"}
      icon={sessionType === 'training' ? <BookOpen className="w-5 h-5" /> : <Wrench className="w-5 h-5" />}
      accentColor={headerGradient}
      onClose={onClose}
    >
        {/* Step: Type Selection */}
        {step === 'type' && (
          <div ref={stepRef} tabIndex={-1} className="p-5 space-y-4 outline-none">
            <p className="text-sm text-secondary">
              What type of time are you requesting?
            </p>

            <div className="space-y-3">
              {companySettings.shop_time_request_enabled && (
                <button
                  type="button"
                  onClick={() => setSessionType('shop_time')}
                  className={`w-full flex items-start gap-4 p-4 rounded-xl border-2 transition-all text-left ${
                    sessionType === 'shop_time'
                      ? 'border-amber-500 bg-amber-500/10'
                      : 'border-subtle hover:border-amber-300 hover:bg-amber-500/10'
                  }`}
                >
                  <div className={`flex-shrink-0 w-10 h-10 rounded-full flex items-center justify-center ${
                    sessionType === 'shop_time' ? 'bg-amber-200' : 'bg-amber-100'
                  }`}>
                    <Wrench className="w-5 h-5 text-amber-700" />
                  </div>
                  <div>
                    <div className="font-semibold text-primary">Shop Time</div>
                    <div className="text-xs text-secondary mt-0.5">
                      Cleaning, organizing, bench work, shop chores
                    </div>
                  </div>
                  {sessionType === 'shop_time' && (
                    <CheckCircle className="w-5 h-5 text-amber-600 flex-shrink-0 ml-auto mt-0.5" />
                  )}
                </button>
              )}

              {companySettings.training_time_request_enabled && (
                <button
                  type="button"
                  onClick={() => setSessionType('training')}
                  className={`w-full flex items-start gap-4 p-4 rounded-xl border-2 transition-all text-left ${
                    sessionType === 'training'
                      ? 'border-teal-600 bg-teal-500/10'
                      : 'border-subtle hover:border-teal-400 hover:bg-teal-500/10'
                  }`}
                >
                  <div className={`flex-shrink-0 w-10 h-10 rounded-full flex items-center justify-center ${
                    sessionType === 'training' ? 'bg-teal-200' : 'bg-teal-100'
                  }`}>
                    <BookOpen className="w-5 h-5 text-teal-700" />
                  </div>
                  <div>
                    <div className="font-semibold text-primary">Training</div>
                    <div className="text-xs text-secondary mt-0.5">
                      Instruction, certifications, product knowledge
                    </div>
                  </div>
                  {sessionType === 'training' && (
                    <CheckCircle className="w-5 h-5 text-teal-600 flex-shrink-0 ml-auto mt-0.5" />
                  )}
                </button>
              )}
            </div>

            {(
              <div className="flex items-start gap-2 p-3 bg-blue-50 rounded-lg border border-blue-200 text-xs text-blue-700">
                <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                A manager must approve this request before you can start the session.
              </div>
            )}

            <div className="flex gap-3 pt-2 border-t border-subtle">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 px-4 py-2 border border-subtle rounded-lg text-sm text-secondary hover:bg-gray-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => setStep('details')}
                disabled={!canAdvance()}
                className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                Next
              </button>
            </div>
          </div>
        )}

        {/* Step: Details */}
        {step === 'details' && (
          <div ref={stepRef} tabIndex={-1} className="flex flex-col min-h-0 flex-1 outline-none">
            <div className="min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-4 space-y-3">
            <div>
              <label className="block text-sm font-semibold text-secondary mb-2">
                <Clock className="w-4 h-4 inline mr-1" />
                How much time?
              </label>
              <div className="grid grid-cols-4 gap-1">
                {DURATION_OPTIONS.map(opt => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSelectedDuration(opt.value)}
                    className={`px-1 py-2 rounded-lg text-xs sm:text-sm font-medium border transition-all ${
                      selectedDuration === opt.value
                        ? 'border-blue-500 bg-blue-50 text-blue-800'
                        : 'border-subtle text-secondary hover:border-blue-300 hover:bg-blue-50/40'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-secondary mb-1.5">
                Reason <span className="text-red-500">*</span>
              </label>
              <textarea
                value={reason}
                onChange={e => setReason(e.target.value)}
                rows={2}
                placeholder={
                  sessionType === 'shop_time'
                    ? 'What will you be doing?'
                    : 'What are you training on?'
                }
                className="w-full bg-surface text-primary px-3 py-2 border border-subtle rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent resize-none"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-secondary mb-1.5">
                Additional Notes
                <span className="text-gray-400 font-normal ml-1">(optional)</span>
              </label>
              <textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                rows={2}
                placeholder="Enter notes…"
                className="w-full bg-surface text-primary px-3 py-2 border border-subtle rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent resize-none"
              />
            </div>

            <p className="text-xs text-secondary">Manager approval required.</p>
            </div>
            <div className="flex shrink-0 gap-2 p-3 border-t border-subtle bg-canvas">
              <button
                type="button"
                onClick={() => initialSessionType ? onClose() : setStep('type')}
                className="flex-1 px-4 py-2 border border-subtle rounded-lg text-sm text-secondary hover:bg-gray-50 transition-colors"
              >
                {initialSessionType ? "Cancel" : "Back"}
              </button>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={!canAdvance() || submitting}
                className={`flex-[2] flex items-center justify-center gap-2 px-4 py-2 text-white rounded-lg text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${
                  sessionType === 'training'
                    ? 'bg-teal-600 hover:bg-teal-700'
                    : 'bg-amber-500 hover:bg-amber-600'
                }`}
              >
                <Send className="w-4 h-4" />
                {submitting ? 'Submitting...' : 'Submit Request'}
              </button>
            </div>
          </div>
        )}

        {/* Step: Success */}
        {step === 'success' && (
          <div ref={stepRef} tabIndex={-1} className="p-8 text-center space-y-4 outline-none">
            <div className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto ${
              sessionType === 'training' ? 'bg-teal-100' : 'bg-amber-100'
            }`}>
              <CheckCircle className={`w-8 h-8 ${
                sessionType === 'training' ? 'text-teal-600' : 'text-amber-600'
              }`} />
            </div>
            <div>
              <h3 className="text-lg font-bold text-primary">
                {requiresApproval ? 'Request Submitted!' : 'Session Started!'}
              </h3>
              <p className="text-sm text-secondary mt-1.5">
                {requiresApproval
                  ? 'Your request has been sent to your manager for approval. You\'ll see it in your Assigned Sessions once approved.'
                  : 'Your session has been created and submitted for payroll. Great work!'
                }
              </p>
            </div>
            <div className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium ${
              requiresApproval
                ? 'bg-amber-100 text-amber-800'
                : 'bg-green-100 text-green-800'
            }`}>
              {requiresApproval
                ? <><Clock className="w-4 h-4" /> Awaiting manager approval</>
                : <><CheckCircle className="w-4 h-4" /> Submitted to payroll</>
              }
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full mt-2 px-4 py-2 bg-gray-900 text-white rounded-lg text-sm font-medium hover:bg-gray-800 transition-colors"
            >
              Done
            </button>
          </div>
        )}
    </QuickActionModal>
  );
}
