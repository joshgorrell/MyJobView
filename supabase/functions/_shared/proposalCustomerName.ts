interface ProposalContact {
  full_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  contact_name?: string | null;
  company_name?: string | null;
  name?: string | null;
}

export function proposalCustomerName(contact?: ProposalContact | null): string {
  return contact?.full_name?.trim()
    || [contact?.first_name?.trim(), contact?.last_name?.trim()].filter(Boolean).join(' ')
    || contact?.contact_name?.trim()
    || contact?.company_name?.trim()
    || contact?.name?.trim()
    || 'Customer';
}
