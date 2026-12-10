import { isProposalExpired } from '../../supabase/functions/_shared/proposalValidity';

interface ProposalState {
  status?: string;
  expires_at?: string | null;
  valid_until?: string | null;
  is_locked?: boolean;
  is_portal_visible?: boolean;
  is_active_revision?: boolean;
}

// Publishing, approval status, and the editing lock are separate states.
export function proposalPresentation(proposal?: ProposalState | null) {
  const status = proposal?.status || 'designing';
  const expired = !!proposal && ['sent', 'portal', 'viewed', 'expired'].includes(status) && isProposalExpired(proposal);
  const published = !!(proposal?.is_portal_visible && proposal?.is_active_revision);
  let portalLabel = 'Not on customer portal';
  if (published) {
    if (expired) portalLabel = 'Expired — customer approval closed';
    else if (status === 'declined') portalLabel = 'Declined — customer approval closed';
    else if (status === 'approved') portalLabel = 'Approved — on customer portal';
    else if (status === 'approved_pending_action') portalLabel = 'Accepted — billing action pending';
    else if (!proposal?.is_locked) portalLabel = 'Editing — changes not published';
    else portalLabel = 'On customer portal';
  }
  return { status, locked: !!proposal?.is_locked, expired, portalLabel };
}

export function proposalStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    designing: 'Designing',
    ready_to_submit: 'Ready to Send',
    sent: 'Sent to Customer',
    portal: 'Sent to Customer',
    viewed: 'Viewed by Customer',
    approved_pending_action: 'Accepted — Billing Pending',
  };
  return labels[status] || status.replace(/_/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

export function proposalStatusColor(status: string): string {
  switch (status) {
    case 'designing':
    case 'approved_pending_action':
      return 'bg-warningSoft text-warning';
    case 'ready_to_submit':
    case 'sent':
    case 'portal':
    case 'viewed':
      return 'bg-infoSoft text-info';
    case 'approved':
    case 'accepted':
      return 'bg-successSoft text-success';
    case 'declined':
      return 'bg-dangerSoft text-danger';
    case 'expired':
      return 'bg-attentionSoft text-attention';
    case 'archived':
    case 'cancelled':
      return 'bg-elevated text-muted';
    default:
      return 'bg-elevated text-secondary';
  }
}
