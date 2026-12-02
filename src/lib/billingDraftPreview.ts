import { previewAccountReminders, applyAccountReminderCadence, type AccountPreviewInvoice, type AccountReminderHistory } from './billingReminderPreview.ts';
import { validateBillingTemplates, renderBillingTemplatePreview, formatReminderBalance, type BillingTemplate } from './billingReminderTemplates.ts';

export interface DraftPreviewSettings {
  organizationId: string;
  minimumDays: number;
  templates: readonly BillingTemplate[];
}

// In-memory preview only. Input must be read and authorized by a future server adapter.
export function composeBillingDraftPreview(settings: DraftPreviewSettings, invoices: readonly AccountPreviewInvoice[], history: readonly AccountReminderHistory[], asOf: string) {
  if (!settings.organizationId || invoices.some(i=>i.organizationId!==settings.organizationId) || history.some(h=>h.organizationId!==settings.organizationId)) throw new Error('Mixed dealer scope');
  validateBillingTemplates(settings.templates);
  const stages = new Map(settings.templates.map(t=>[t.offset,t]));
  const candidates = previewAccountReminders(invoices, asOf, [...stages.keys()])
    .sort((left, right) => right.stage - left.stage || right.balanceCents - left.balanceCents
      || left.contactId.localeCompare(right.contactId));
  return applyAccountReminderCadence(candidates,history,asOf,settings.minimumDays).map(candidate=>{
    const template=stages.get(candidate.stage);
    if(!template)throw new Error('Missing stage template');
    const message = renderBillingTemplatePreview(template, 'Sample Customer', candidate.balanceCents);
    const invoiceLines = candidate.invoices.map(invoice =>
      `- ${invoice.invoiceNumber ? `Invoice ${invoice.invoiceNumber.replace(/[\r\n]+/g, ' ')}` : 'Invoice number unavailable'} · Due ${invoice.dueDate} · ${formatReminderBalance(invoice.balanceCents)}`
    );
    return {
      ...candidate,
      requiresInternalReview: candidate.stage >= 60,
      messagePreview: { ...message, body: [message.body, '', 'Invoices in this reminder', ...invoiceLines].join('\n') },
      deliveryAuthorized: false as const,
    };
  });
}

/** Convert database balances without rounding; incomplete or malformed snapshots are not previews. */
export function draftPreviewBalanceCents(value: unknown): number {
  if (typeof value !== 'string' && typeof value !== 'number') throw new Error('Invalid invoice balance');
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) throw new Error('Invalid invoice balance');
  const cents = BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Invalid invoice balance');
  return Number(cents);
}

/** A preview contact snapshot is descriptive only; never authorizes delivery. */
export interface DraftAccountReadiness {
  contact_id: string;
  organization_id: string;
  email_on_file: boolean;
  account_paused: boolean;
  pending_payment: boolean;
}

export function describeDraftPreviewContacts(organizationId: string, contactIds: readonly string[], rows: readonly DraftAccountReadiness[]) {
  const expected = new Set(contactIds);
  const descriptions = new Map<string, 'email-on-file' | 'missing-email' | 'contact-unavailable'>();
  for (const row of rows) {
    if (row.organization_id !== organizationId || !expected.has(row.contact_id) || descriptions.has(row.contact_id)) {
      throw new Error('Invalid preview contact scope');
    }
    if ([row.email_on_file, row.account_paused, row.pending_payment].some(value => typeof value !== 'boolean')) {
      throw new Error('Invalid preview account readiness');
    }
    descriptions.set(row.contact_id, row.email_on_file ? 'email-on-file' : 'missing-email');
  }
  for (const id of expected) if (!descriptions.has(id)) descriptions.set(id, 'contact-unavailable');
  return descriptions;
}

/** Explain every known preview hold; a dry run is never a delivery authorization. */
export function draftPreviewHoldReasons(contact: 'email-on-file' | 'missing-email' | 'contact-unavailable' | undefined, pending: boolean,
  cadence: ReturnType<typeof composeBillingDraftPreview>[number]['reason'],
): string[] {
  const reasons: string[] = [];
  if (pending) reasons.push('Pending payment');
  if (contact === 'missing-email') reasons.push('Missing email');
  else if (contact !== 'email-on-file') reasons.push('Contact unavailable');
  if (cadence === 'history-unavailable') reasons.push('History unavailable');
  if (cadence === 'cadence-hold') reasons.push('Minimum days between account reminders has not elapsed');
  reasons.push('Settlement and dispute eligibility unverified');
  return reasons;
}

/** Escape wildcard characters used by case-insensitive invoice number lookups. */
export function invoiceNumberSearchPattern(value: string, partial = false): string {
  const literal = value.replace(/[\\%_]/g, '\\$&');
  return partial ? '%' + literal + '%' : literal;
}

/** Use the configured HTTPS portal entry point without embedding customer credentials. */
export function reminderPortalLink(value: unknown): string | null {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value.trim())) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
      ? url.href
      : null;
  } catch {
    return null;
  }
}
