interface ProposalValidity {
  status?: string | null;
  expires_at?: string | null;
  valid_until?: string | null;
}

const finalStatuses = new Set(['approved', 'accepted', 'approved_pending_action', 'declined']);
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;

export function proposalDeadline(proposal: ProposalValidity) {
  const timestamp = Date.parse(proposal.expires_at ?? '');
  // Legacy dates are inclusive in UTC, matching the database's validity date projection.
  const endOfDay = dateOnly.test(proposal.valid_until ?? '')
    ? Date.parse(proposal.valid_until + 'T23:59:59.999Z')
    : NaN;
  if (Number.isFinite(timestamp) && Number.isFinite(endOfDay)) return Math.min(timestamp, endOfDay);
  return Number.isFinite(timestamp) ? timestamp : Number.isFinite(endOfDay) ? endOfDay : null;
}

export function isProposalExpired(proposal: ProposalValidity, now = Date.now()) {
  if (finalStatuses.has(proposal.status ?? '')) return false;
  const deadline = proposalDeadline(proposal);
  return proposal.status === 'expired' || (deadline !== null && deadline <= now);
}

export function proposalValidityDate(proposal: ProposalValidity) {
  const deadline = proposalDeadline(proposal);
  return deadline === null ? null : new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric',
  }).format(deadline);
}
