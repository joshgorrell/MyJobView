// Pure preview only. No delivery, persistence, or payment side effects.
export const DEFAULT_BILLING_TIMELINE = [-5, 0, 7, 15, 30, 45, 60] as const;

function dayNumber(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Expected calendar date');
  const ms = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) throw new Error('Invalid calendar date');
  return ms / 86400000;
}

/** Latest due date that can reach any configured stage on the preview date. */
export function latestReminderDueDate(asOf: string, offsets: readonly number[]): string | null {
  const asOfDay = dayNumber(asOf);
  if (offsets.length === 0) return null;
  if (offsets.some(offset => !Number.isSafeInteger(offset) || Math.abs(offset) > 365)) {
    throw new Error('Invalid reminder offset');
  }
  const cutoff = new Date((asOfDay - Math.min(...offsets)) * 86400000).toISOString().slice(0, 10);
  dayNumber(cutoff);
  return cutoff;
}

export interface BillingPreviewInvoice {
  id: string;
  dueDate: string | null;
  balanceCents: number;
  eligible: boolean; // Caller must establish visibility, settlement and hold eligibility.
  lastReminderOffset: number | null;
}

export function previewBillingReminder(invoice: BillingPreviewInvoice, asOf: string, offsets: readonly number[] = DEFAULT_BILLING_TIMELINE): number | null {
  if (!invoice.eligible || !invoice.dueDate || !Number.isSafeInteger(invoice.balanceCents) || invoice.balanceCents <= 0) return null;
  if (offsets.some(offset => !Number.isSafeInteger(offset))) throw new Error('Invalid reminder offset');
  if (invoice.lastReminderOffset !== null && !Number.isSafeInteger(invoice.lastReminderOffset)) return null;
  const age = dayNumber(asOf) - dayNumber(invoice.dueDate);
  // Preview only the newest applicable stage; never replay earlier stages.
  const stage = [...offsets].filter(offset => offset <= age).sort((a, b) => b - a)[0];
  if (stage === undefined || (invoice.lastReminderOffset !== null && stage <= invoice.lastReminderOffset)) return null;
  return stage;
}

export interface AccountPreviewInvoice extends BillingPreviewInvoice {
  organizationId: string;
  contactId: string;
  invoiceNumber?: string | null;
}

export function previewAccountReminders(invoices: readonly AccountPreviewInvoice[], asOf: string, offsets: readonly number[] = DEFAULT_BILLING_TIMELINE) {
  const groups = new Map<string, {organizationId: string; contactId: string; stage: number; balanceCents: number; invoices: {id: string; invoiceNumber: string | null; dueDate: string | null; stage: number; lastReminderOffset: number | null; balanceCents: number}[]}>();
  const seen = new Set<string>();
  for (const invoice of invoices) {
    if (!invoice.organizationId || !invoice.contactId || !invoice.id) throw new Error('Missing invoice scope');
    const identity = JSON.stringify([invoice.organizationId, invoice.id]);
    if (seen.has(identity)) throw new Error('Duplicate invoice');
    seen.add(identity);
    const stage = previewBillingReminder(invoice, asOf, offsets);
    if (stage === null) continue;
    const key = JSON.stringify([invoice.organizationId, invoice.contactId]);
    const group = groups.get(key) ?? {organizationId: invoice.organizationId, contactId: invoice.contactId, stage, balanceCents: 0, invoices: []};
    group.stage = Math.max(group.stage, stage);
    group.balanceCents += invoice.balanceCents;
    if (!Number.isSafeInteger(group.balanceCents)) throw new Error('Invalid account total');
    group.invoices.push({
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber?.trim() || null,
      dueDate: invoice.dueDate,
      stage,
      lastReminderOffset: invoice.lastReminderOffset,
      balanceCents: invoice.balanceCents,
    });
    groups.set(key, group);
  }
  return [...groups.values()];
}

export interface AccountReminderHistory {
  organizationId: string;
  contactId: string;
  lastSentDate: string | null;
}

// Evaluation only. History must be complete and authoritative before any future delivery.
export function applyAccountReminderCadence(
  candidates: ReturnType<typeof previewAccountReminders>,
  history: readonly AccountReminderHistory[],
  asOf: string,
  minimumDays: number,
) {
  if (!Number.isSafeInteger(minimumDays) || minimumDays < 1) throw new Error('Invalid reminder cadence');
  const currentDay = dayNumber(asOf);
  const records = new Map<string, { date: string; day: number } | null>();
  for (const entry of history) {
    const key = JSON.stringify([entry.organizationId, entry.contactId]);
    if (!entry.organizationId || !entry.contactId || records.has(key)) throw new Error('Invalid account history');
    records.set(key, entry.lastSentDate === null ? null : { date: entry.lastSentDate, day: dayNumber(entry.lastSentDate) });
  }
  return candidates.map(candidate => {
    const key = JSON.stringify([candidate.organizationId, candidate.contactId]);
    const last = records.get(key);
    const reason = last === undefined ? 'history-unavailable' : last !== null && currentDay - last.day < minimumDays ? 'cadence-hold' : 'preview-ready';
    const cadenceHoldUntil = reason === 'cadence-hold' && last
      ? new Date((last.day + minimumDays) * 86400000).toISOString().slice(0, 10)
      : null;
    if (cadenceHoldUntil) dayNumber(cadenceHoldUntil);
    return {...candidate, reason, cadenceHoldUntil, lastConfirmedReminderDate: last?.date ?? null};
  });
}
