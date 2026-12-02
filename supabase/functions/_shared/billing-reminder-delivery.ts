export interface ReminderIntent {
  organizationId: string;
  contactId: string;
  cadenceDate: string;
}

interface ClaimedReminder {
  invoiceIds: readonly string[];
  amountDue: string;
  stageOffset: number;
  subjectTemplate: string;
  bodyTemplate: string;
}

interface DeliveryAcknowledgment {
  deliveryId: string;
  sentAt: string;
}

interface ReminderDeliveryDependencies {
  claim(intent: ReminderIntent): Promise<ClaimedReminder | null>;
  deliver(intent: ReminderIntent, reminder: ClaimedReminder, idempotencyKey: string): Promise<DeliveryAcknowledgment>;
  storeAcknowledgment(intent: ReminderIntent, delivery: DeliveryAcknowledgment): Promise<boolean>;
  confirm(intent: ReminderIntent, delivery: DeliveryAcknowledgment): Promise<boolean>;
}

/** Process one intent with an explicitly supplied transport. */
export async function deliverClaimedBillingReminder(
  intent: ReminderIntent,
  dependencies: ReminderDeliveryDependencies,
): Promise<'skipped' | 'confirmed'> {
  const reminder = await dependencies.claim(intent);
  if (!reminder) return 'skipped';

  const key = `billing-reminder/${intent.organizationId}/${intent.contactId}/${intent.cadenceDate}`;
  const acknowledgment = await dependencies.deliver(intent, reminder, key);
  await reconcileBillingReminderDelivery(intent, acknowledgment, dependencies);
  return 'confirmed';
}

/** Reconcile a retained acknowledgment without claiming or sending again. */
export async function reconcileBillingReminderDelivery(
  intent: ReminderIntent,
  acknowledgment: DeliveryAcknowledgment,
  dependencies: Pick<ReminderDeliveryDependencies, 'storeAcknowledgment' | 'confirm'>,
): Promise<void> {
  // If confirmation fails, preserve the acknowledgment for reconciliation rather than sending again.
  try {
    if (await dependencies.storeAcknowledgment(intent, acknowledgment)
      && await dependencies.confirm(intent, acknowledgment)) return;
  } catch (cause) {
    throw new BillingReminderConfirmationError(acknowledgment, { cause });
  }
  throw new BillingReminderConfirmationError(acknowledgment);
}

export class BillingReminderConfirmationError extends Error {
  readonly acknowledgment: DeliveryAcknowledgment;

  constructor(acknowledgment: DeliveryAcknowledgment, options?: ErrorOptions) {
    super('Billing reminder acknowledgment needs reconciliation', options);
    this.acknowledgment = acknowledgment;
  }
}

export function billingReminderCorrelationTag(intent: ReminderIntent): string {
  return `${intent.organizationId}_${intent.contactId}_${intent.cadenceDate}`;
}

/** Map an already verified Resend event to the acknowledgment for this intent. */
export function billingReminderAcknowledgmentFromResendEvent(
  intent: ReminderIntent,
  event: unknown,
): DeliveryAcknowledgment | null {
  if (!event || typeof event !== 'object') return null;
  const { type, created_at: sentAt, data } = event as Record<string, unknown>;
  if (type !== 'email.sent' || typeof sentAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(sentAt) ||
    !Number.isFinite(Date.parse(sentAt)) || !data || typeof data !== 'object') return null;

  const { email_id: deliveryId, tags } = data as Record<string, unknown>;
  if (typeof deliveryId !== 'string' ||
    !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(deliveryId) ||
    !tags || typeof tags !== 'object' ||
    (tags as Record<string, unknown>).billing_reminder_intent !== billingReminderCorrelationTag(intent)) return null;

  return { deliveryId, sentAt };
}
