import { previewAccountReminders, applyAccountReminderCadence, type AccountPreviewInvoice, type AccountReminderHistory } from './billingReminderPreview.ts';
import { validateBillingTemplates, renderBillingTemplatePreview, type BillingTemplate } from './billingReminderTemplates.ts';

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
  const candidates = previewAccountReminders(invoices,asOf,[...stages.keys()]);
  return applyAccountReminderCadence(candidates,history,asOf,settings.minimumDays).map(candidate=>{
    const template=stages.get(candidate.stage);
    if(!template)throw new Error('Missing stage template');
    return {...candidate, messagePreview:renderBillingTemplatePreview(template,'Sample Customer',candidate.balanceCents), deliveryAuthorized:false as const};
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
export function describeDraftPreviewContacts(organizationId: string, contactIds: readonly string[], rows: readonly {id:string; organization_id:string; email:string|null}[]) {
  const expected = new Set(contactIds);
  const descriptions = new Map<string, 'email-on-file' | 'missing-email' | 'contact-unavailable'>();
  for (const row of rows) {
    if (row.organization_id !== organizationId || !expected.has(row.id) || descriptions.has(row.id)) throw new Error('Invalid preview contact scope');
    descriptions.set(row.id, row.email?.trim() ? 'email-on-file' : 'missing-email');
  }
  for (const id of expected) if (!descriptions.has(id)) descriptions.set(id, 'contact-unavailable');
  return descriptions;
}

/** Explain every known preview hold; a dry run is never a delivery authorization. */
export function draftPreviewHoldReasons(contact: 'email-on-file' | 'missing-email' | 'contact-unavailable' | undefined, pending: boolean): string[] {
  const reasons: string[] = [];
  if (pending) reasons.push('Pending payment');
  if (contact === 'missing-email') reasons.push('Missing email');
  else if (contact !== 'email-on-file') reasons.push('Contact unavailable');
  reasons.push('History unavailable', 'Settlement and dispute eligibility unverified');
  return reasons;
}

/** Escape wildcard characters used by case-insensitive invoice number lookups. */
export function invoiceNumberSearchPattern(value: string, partial = false): string {
  const literal = value.replace(/[\\%_]/g, '\\$&');
  return partial ? '%' + literal + '%' : literal;
}
