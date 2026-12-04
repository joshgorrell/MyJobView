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

function isValidBillingDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000-')) return false;
  const parsedDate = new Date(date);
  return Number.isFinite(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === date;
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

  if (!isValidBillingDate(sentAt.slice(0, 10))) return null;

  const { email_id: deliveryId, tags } = data as Record<string, unknown>;
  if (typeof deliveryId !== 'string' ||
    !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(deliveryId) ||
    !tags || typeof tags !== 'object' ||
    (tags as Record<string, unknown>).billing_reminder_intent !== billingReminderCorrelationTag(intent)) return null;

  return { deliveryId, sentAt };
}

type ReminderAcknowledgmentRpc = (
  name: 'billing_reminder_store_acknowledgment' | 'billing_reminder_confirm_delivery',
  args: {
    p_organization_id: string;
    p_contact_id: string;
    p_cadence_date: string;
    p_delivery_id: string;
    p_sent_at: string;
  },
) => PromiseLike<{ data: unknown; error: unknown }>;

/** Process an already signature-verified event. This path only writes acknowledgment and history. */
export async function reconcileVerifiedResendBillingReminder(
  event: unknown,
  rpc: ReminderAcknowledgmentRpc,
): Promise<'ignored' | 'confirmed'> {
  if (!event || typeof event !== 'object') return 'ignored';
  const notification = event as { type?: unknown; data?: { tags?: Record<string, unknown> } };
  const correlation = notification.data?.tags?.billing_reminder_intent;
  if (notification.type !== 'email.sent' || typeof correlation !== 'string') return 'ignored';

  const [organizationId, contactId, cadenceDate, trailing] = correlation.split('_');
  const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
  if (trailing !== undefined || !uuid.test(organizationId) || !uuid.test(contactId) ||
    !cadenceDate || !isValidBillingDate(cadenceDate)) return 'ignored';

  const intent = { organizationId, contactId, cadenceDate };
  const acknowledgment = billingReminderAcknowledgmentFromResendEvent(intent, event);
  if (!acknowledgment) return 'ignored';

  const args = {
    p_organization_id: organizationId,
    p_contact_id: contactId,
    p_cadence_date: cadenceDate,
    p_delivery_id: acknowledgment.deliveryId,
    p_sent_at: acknowledgment.sentAt,
  };
  const write = async (name: Parameters<ReminderAcknowledgmentRpc>[0]) => {
    const { data, error } = await rpc(name, args);
    if (error) throw error;
    return data === true;
  };
  await reconcileBillingReminderDelivery(intent, acknowledgment, {
    storeAcknowledgment: () => write('billing_reminder_store_acknowledgment'),
    confirm: () => write('billing_reminder_confirm_delivery'),
  });
  return 'confirmed';
}

/** Verify the original request body before allowing any billing RPC. */
export async function handleBillingReminderWebhook(
  request: Request,
  verify: (body: string, headers: Record<string, string>) => unknown,
  rpc: ReminderAcknowledgmentRpc,
): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });

  const headers: Record<string, string> = {};
  for (const name of ['svix-id', 'svix-timestamp', 'svix-signature']) {
    const value = request.headers.get(name);
    if (!value) return new Response(null, { status: 400 });
    headers[name] = value;
  }

  let event: unknown;
  try {
    const body = await request.text();
    await verify(body, headers);
    event = JSON.parse(body);
  } catch {
    return new Response(null, { status: 400 });
  }

  try {
    await reconcileVerifiedResendBillingReminder(event, rpc);
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
