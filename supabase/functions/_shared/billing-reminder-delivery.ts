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
