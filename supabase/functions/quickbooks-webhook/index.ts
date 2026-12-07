import { buildQboInvoicePaymentRow, classifyInvoiceOnlyQboPayment, ensureQboInvoiceAllocation, mjvPayAccountingReference, requireUnambiguousQboImport, validQboPaymentIdentity } from '../_shared/qbo-invoice-payment-classification.ts';
import { isExportedQboCreditAdvance } from '../_shared/qbo-credit-advance-application.mjs';
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  corsHeaders,
  getSupabaseAdmin,
  getConnectionByRealm,
  qboRequest,
  upsertEntityMapping,
  logSyncOperation,
} from '../_shared/qbo-client.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const verifierToken = Deno.env.get('QUICKBOOKS_WEBHOOK_TOKEN');
    const signature = req.headers.get('intuit-signature');
    if (!verifierToken || !signature) return jsonResponse({ error: 'Invalid signature' }, 401);

    const rawBody = await req.text();
    const expected = createHmac('sha256', verifierToken).update(rawBody).digest('base64');
    if (!safeEqual(expected, signature)) return jsonResponse({ error: 'Invalid signature' }, 401);

    const payload = JSON.parse(rawBody);
    const supabase = getSupabaseAdmin();
    let processed = 0;
    let skipped = 0;
    let failed = 0;

    for (const [notificationIndex, notification] of (payload.eventNotifications || []).entries()) {
      const realmId = String(notification.realmId || '');
      const connection = await getConnectionByRealm(supabase, realmId);
      if (!connection) {
        failed++;
        continue;
      }

      await supabase
        .from('quickbooks_settings')
        .update({ last_webhook_at: new Date().toISOString() })
        .eq('id', connection.id);

      for (const [entityIndex, entity] of (notification.dataChangeEvent?.entities || []).entries()) {
        const entityType = String(entity.name || '');
        const entityId = String(entity.id || '');
        if (!entityType || !entityId) {
          failed++;
          continue;
        }

        const eventKey = entity.lastUpdated
          ? `${realmId}:${entityType}:${entityId}:${entity.lastUpdated}`
          : `${realmId}:${notificationIndex}:${entityIndex}:${entityType}:${entityId}:${await stableHash(entity)}`;

        const { error: insertError } = await supabase
          .from('qbo_webhook_events')
          .insert({
            organization_id: connection.organization_id,
            realm_id: realmId,
            entity_type: entityType,
            entity_id: entityId,
            event_id: eventKey,
            payload: entity,
            status: 'pending',
          });

        if (insertError) {
          if (insertError.code === '23505') {
            skipped++;
            continue;
          }
          failed++;
          continue;
        }

        const result = entityType === 'Customer'
          ? await processCustomer(supabase, connection, entityId)
          : entityType === 'Invoice'
            ? await processInvoice(supabase, connection, entityId)
            : entityType === 'Payment'
              ? await processPayment(supabase, connection, entityId)
              : { success: true };

        await supabase
          .from('qbo_webhook_events')
          .update({
            status: result.success ? 'processed' : 'failed',
            processed_at: new Date().toISOString(),
            error_message: result.success ? null : result.error,
          })
          .eq('organization_id', connection.organization_id)
          .eq('event_id', eventKey);

        if (result.success) processed++;
        else failed++;
      }
    }

    return jsonResponse({ success: failed === 0, processed, skipped, failed }, failed === 0 ? 200 : 207);
  } catch (error) {
    console.error('Generic QBO webhook error:', error);
    return jsonResponse({ error: 'Webhook processing failed' }, 500);
  }
});

async function processCustomer(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  connection: any,
  qboCustomerId: string
): Promise<{ success: boolean; error?: string }> {
  const result = await qboRequest(supabase, connection, 'GET', `customer/${qboCustomerId}?minorversion=40`);
  if (!result.ok || !result.data?.Customer) return { success: false, error: 'Customer fetch failed' };

  const customer = result.data.Customer;
  const { data: mapping } = await supabase
    .from('qbo_entity_mappings')
    .select('local_id')
    .eq('organization_id', connection.organization_id)
    .eq('entity_type', 'customer')
    .eq('qbo_id', qboCustomerId)
    .maybeSingle();

  let contactId = mapping?.local_id || null;
  if (!contactId) {
    const email = customer.PrimaryEmailAddr?.Address || null;
    const phone = customer.PrimaryPhone?.FreeFormNumber || null;
    if (email) {
      const { data: contact } = await supabase
        .from('contacts')
        .select('id')
        .eq('organization_id', connection.organization_id)
        .eq('email', email)
        .maybeSingle();
      contactId = contact?.id || null;
    }
    if (!contactId && phone) {
      const { data: contact } = await supabase
        .from('contacts')
        .select('id')
        .eq('organization_id', connection.organization_id)
        .eq('phone', phone)
        .maybeSingle();
      contactId = contact?.id || null;
    }
  }

  if (!contactId) return { success: true };
  await supabase
    .from('contacts')
    .update({ qbo_customer_id: qboCustomerId, qbo_sync_status: 'synced', qbo_synced_at: new Date().toISOString(), qbo_sync_error: null })
    .eq('id', contactId)
    .eq('organization_id', connection.organization_id);
  await upsertEntityMapping(supabase, connection.organization_id, 'customer', contactId, qboCustomerId, customer.SyncToken);
  await logSyncOperation(supabase, connection.organization_id, 'from_quickbooks', 'webhook', 'customer', contactId, qboCustomerId, 'success');
  return { success: true };
}

async function processInvoice(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  connection: any,
  qboInvoiceId: string
): Promise<{ success: boolean; error?: string }> {
  const result = await qboRequest(supabase, connection, 'GET', `invoice/${qboInvoiceId}?minorversion=40`);
  if (!result.ok || !result.data?.Invoice) return { success: false, error: 'Invoice fetch failed' };

  const invoice = result.data.Invoice;
  const { data: localInvoice } = await supabase
    .from('invoices')
    .select('id')
    .eq('organization_id', connection.organization_id)
    .eq('qbo_invoice_id', qboInvoiceId)
    .maybeSingle();
  if (!localInvoice) return { success: true };

  await updateInvoiceBalance(supabase, connection, localInvoice.id, qboInvoiceId, invoice);
  await upsertEntityMapping(supabase, connection.organization_id, 'invoice', localInvoice.id, qboInvoiceId, invoice.SyncToken);
  await logSyncOperation(supabase, connection.organization_id, 'from_quickbooks', 'webhook', 'invoice', localInvoice.id, qboInvoiceId, 'success');
  return { success: true };
}

async function processPayment(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  connection: any,
  qboPaymentId: string
): Promise<{ success: boolean; error?: string }> {
  const result = await qboRequest(supabase, connection, 'GET', `payment/${qboPaymentId}?minorversion=40`);
  if (!result.ok || !result.data?.Payment) return { success: false, error: 'Payment fetch failed' };

  const payment = result.data.Payment;
  if (String(payment.Id)!==qboPaymentId) return { success: false, error: 'Provider payment identity mismatch' };
  if (await isExportedQboCreditAdvance({db:supabase,organizationId:connection.organization_id,connection,payment})) {
    return { success: true };
  }
  if (/^MJV application [\da-f-]{36}$/i.test(payment.PrivateNote ?? '')) {
    // Memo applications use a zero-cash Payment only to link accounting entries.
    return Number(payment.TotalAmt)===0 ? { success: true } : { success: false, error: 'Credit application requires review' };
  }
  // The dedicated payment webhook verifies and binds exported MJVPay receipts.
  if (connection.environment==='sandbox' && Deno.env.get('SUPABASE_URL')
      && Deno.env.get('MJV_PAY_CONNECT_SANDBOX_PROJECT_URL')===Deno.env.get('SUPABASE_URL')
      && mjvPayAccountingReference(payment)) return { success: true };
  if (!validQboPaymentIdentity(payment.Id, payment.TxnDate)) {
    return { success: false, error: 'Invalid provider payment identity or date' };
  }
  const classified = classifyInvoiceOnlyQboPayment(payment);
  if (!classified.ok) return { success: false, error: 'Payment requires allocation review: '+classified.reason };
  const { data: contact, error: contactError } = await supabase.from('contacts').select('id')
    .eq('organization_id', connection.organization_id).eq('qbo_customer_id', payment.CustomerRef?.value).maybeSingle();
  if (contactError) throw contactError;
  if (!contact) return { success: true };

  const targets: { id: string; amount: number }[] = [];
  for (const allocation of classified.allocations) {
    const { data: invoice, error } = await supabase.from('invoices').select('id')
      .eq('organization_id', connection.organization_id).eq('contact_id', contact.id)
      .eq('qbo_invoice_id', allocation.invoiceId).maybeSingle();
    if (error || !invoice) return { success: false, error: 'Payment invoice mapping requires reconciliation review' };
    targets.push({ id: invoice.id, amount: allocation.principalCents/100 });
  }
  for (const target of targets) {
    const allocation = await ensureQboInvoiceAllocation(target.amount, async () => {
      const { data, error } = await supabase.from('payments').select('id,amount,convenience_fee_amount')
        .eq('organization_id', connection.organization_id).eq('invoice_id', target.id).eq('qbo_payment_id', qboPaymentId).maybeSingle();
      if (error) throw error;
      return data;
    }, async () => {
      const { data: stripeRows, error: stripeError } = await supabase.from('payments').select('qbo_payment_id')
        .eq('organization_id', connection.organization_id).eq('invoice_id', target.id).eq('payment_processor', 'stripe');
      if (stripeError) throw stripeError;
      requireUnambiguousQboImport(stripeRows??[],qboPaymentId);
      const { data, error } = await supabase.from('payments').insert(buildQboInvoicePaymentRow({
        organizationId: connection.organization_id, invoiceId: target.id, qboPaymentId,
        amount: target.amount, date: payment.TxnDate, reference: payment.PaymentRefNum,
      })).select('id').maybeSingle();
      if (error && error.code!=='23505') throw error;
      return { id: data?.id??null, conflict: error?.code==='23505' };
    });
    if (allocation.inserted) {
      await upsertEntityMapping(supabase, connection.organization_id, 'payment', allocation.id, qboPaymentId, payment.SyncToken);
    }
  }
  await logSyncOperation(supabase, connection.organization_id, 'from_quickbooks', 'webhook', 'payment', null, qboPaymentId, 'success');
  return { success: true };
}

async function updateInvoiceBalance(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  connection: any,
  invoiceId: string,
  qboInvoiceId: string,
  qboInvoice: any
): Promise<void> {
  const total = Number(qboInvoice.TotalAmt || 0);
  const amountDue = Number(qboInvoice.Balance || 0);
  const amountPaid = Math.max(0, total - amountDue);
  const status = amountDue <= 0 ? 'paid' : amountPaid > 0 ? 'partial' : 'sent';
  await supabase
    .from('invoices')
    .update({ total, amount_paid: amountPaid, amount_due: amountDue, status })
    .eq('credit_applied_amount', 0)
    .or('sandbox_payment_channel.is.null,sandbox_payment_channel.eq.quickbooks')
    .eq('id', invoiceId)
    .eq('organization_id', connection.organization_id);
}

function safeEqual(left: string, right: string): boolean {
  const leftBytes = new TextEncoder().encode(left);
  const rightBytes = new TextEncoder().encode(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

async function stableHash(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function jsonResponse(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}
