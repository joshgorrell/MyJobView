import { isExportedQboCreditAdvance } from '../_shared/qbo-credit-advance-application.mjs';
import { requireUnambiguousQboImport, bindReferencedMjvPayReceipt, mjvPayAccountingReference } from '../_shared/qbo-invoice-payment-classification.ts';
import { validQboPaymentIdentity, buildQboInvoicePaymentRow, classifyInvoiceOnlyQboPayment, ensureQboInvoiceAllocation, compareQboInvoicePayment, compareQboInvoiceBalance } from '../_shared/qbo-invoice-payment-classification.ts';
import { createHmac } from 'node:crypto';
import {
  corsHeaders,
  getSupabaseAdmin,
  getConnectionByRealm,
  qboRequest,
  logSyncOperation,
  upsertEntityMapping,
  getLocalIdByQboId,
} from '../_shared/qbo-client.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const verifierToken = Deno.env.get('QUICKBOOKS_WEBHOOK_TOKEN');
    if (!verifierToken) {
      console.error('QUICKBOOKS_WEBHOOK_TOKEN not configured');
      return new Response(
        JSON.stringify({ error: 'Webhook not configured' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const intuitSignature = req.headers.get('intuit-signature');
    if (!intuitSignature) {
      console.error('Missing intuit-signature header');
      return new Response(
        JSON.stringify({ error: 'Missing signature' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const rawBody = await req.text();

    const hmac = createHmac('sha256', verifierToken);
    hmac.update(rawBody);
    const hash = hmac.digest('base64');

    if (hash !== intuitSignature) {
      console.error('Invalid webhook signature');
      return new Response(
        JSON.stringify({ error: 'Invalid signature' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const payload = JSON.parse(rawBody);

    if (!payload.eventNotifications || payload.eventNotifications.length === 0) {
      return new Response(
        JSON.stringify({ success: true, message: 'No events' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const supabase = getSupabaseAdmin();

    for (const notification of payload.eventNotifications) {
      const realmId = notification.realmId;
      const connection = await getConnectionByRealm(supabase, realmId);

      if (!connection) {
        console.log('No connection for realm:', realmId);
        continue;
      }

      await supabase
        .from('quickbooks_settings')
        .update({ last_webhook_at: new Date().toISOString() })
        .eq('id', connection.id);

      for (const entity of notification.dataChangeEvent?.entities || []) {
        const entityType = entity.name;
        const entityId = entity.id;
        const eventId = `${realmId}-${entityType}-${entityId}-${entity.lastUpdated || Date.now()}`;

        const { data: existingEvent, error: existingEventError } = await supabase
          .from('qbo_webhook_events')
          .select('id, status')
          .eq('organization_id', connection.organization_id)
          .eq('event_id', eventId)
          .maybeSingle();

        if (existingEventError) throw existingEventError;
        if (existingEvent) {
          console.log('Duplicate event skipped:', eventId);
          continue;
        }

        const { data: recordedEvent, error: insertError } = await supabase
          .from('qbo_webhook_events')
          .insert({
            organization_id: connection.organization_id,
            realm_id: realmId,
            entity_type: entityType,
            entity_id: entityId,
            event_id: eventId,
            payload: entity,
            status: 'pending',
          }).select('id').single();

        if (insertError || !recordedEvent) throw new Error('Failed to record webhook event');

        try {
          if (entityType === 'Payment') {
            await processPaymentEvent(supabase, connection, entityId, recordedEvent.id);
          } else if (entityType === 'Invoice') {
            await processInvoiceEvent(supabase, connection, entityId, recordedEvent.id);
          } else {
            await markEventProcessed(supabase, connection.organization_id, recordedEvent.id, 'processed', 'No inbound action required');
          }
        } catch (error) {
          await markEventProcessed(supabase, connection.organization_id, recordedEvent.id, 'failed', 'Processing failed; reconciliation review required');
          throw error;
        }
      }
    }

    return new Response(
      JSON.stringify({ success: true }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error: any) {
    console.error('Webhook error:', error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});

async function processPaymentEvent(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  connection: any,
  paymentId: string,
  eventRowId: string
): Promise<void> {
  const startTime = Date.now();

  const result = await qboRequest(supabase, connection, 'GET', `payment/${paymentId}?minorversion=40`);
  if (!result.ok || !result.data?.Payment) {
    console.error('Failed to fetch payment from QBO:', result.status);
    await markEventProcessed(supabase, connection.organization_id, eventRowId, 'failed', 'Failed to fetch payment');
    return;
  }

  const payment = result.data.Payment;
  if (!validQboPaymentIdentity(payment.Id, payment.TxnDate)) {
    await markEventProcessed(supabase, connection.organization_id, eventRowId, 'failed', 'Invalid provider payment identity or date');
    return;
  }
  if (String(payment.Id) !== paymentId) {
    await markEventProcessed(supabase, connection.organization_id, eventRowId, 'failed', 'Provider payment ID does not match webhook');
    return;
  }
  if (await isExportedQboCreditAdvance({db:supabase,organizationId:connection.organization_id,connection,payment})) {
    await markEventProcessed(supabase, connection.organization_id, eventRowId, 'processed', 'Existing customer advance receipt');
    return;
  }
  const customerId = payment.CustomerRef?.value;
  if (!customerId) {
    await markEventProcessed(supabase, connection.organization_id, eventRowId, 'processed', 'No customer ref');
    return;
  }

  const { data: contact, error: contactError } = await supabase
    .from('contacts')
    .select('id')
    .eq('qbo_customer_id', customerId)
    .eq('organization_id', connection.organization_id)
    .maybeSingle();

  if (contactError) throw contactError;
  if (!contact) {
    await markEventProcessed(supabase, connection.organization_id, eventRowId, 'processed', 'Contact not found');
    return;
  }

  const classified = classifyInvoiceOnlyQboPayment(payment);
  if (!classified.ok) {
    await markEventProcessed(supabase, connection.organization_id, eventRowId, 'failed', `Payment requires allocation review: ${classified.reason}`);
    return;
  }

  // Explicit accounting references must never activate unrelated pending subscriptions.
  if (connection.environment==='sandbox' && !!Deno.env.get('SUPABASE_URL') &&
      Deno.env.get('MJV_PAY_CONNECT_SANDBOX_PROJECT_URL')===Deno.env.get('SUPABASE_URL') &&
      mjvPayAccountingReference(payment)) {
    if(classified.allocations.length!==1)throw Error('Stripe accounting allocation requires reconciliation review');
    const allocation=classified.allocations[0];
    const {data:invoice,error}=await supabase.from('invoices').select('id')
      .eq('organization_id',connection.organization_id).eq('contact_id',contact.id)
      .eq('qbo_invoice_id',allocation.invoiceId).maybeSingle();
    if(error||!invoice)throw Error('Stripe accounting invoice unavailable');
    if(!await bindReferencedMjvPayReceipt({payment,invoiceId:invoice.id,amount:allocation.principalCents/100,organizationId:connection.organization_id,db:supabase,realm:connection.realm_id,sandbox:true}))
      throw Error('Referenced Stripe receipt unavailable');
    await markEventProcessed(supabase,connection.organization_id,eventRowId,'processed','Existing Stripe receipt linked');
    return;
  }

  const existingPaymentId = await getLocalIdByQboId(supabase, connection.organization_id, 'payment', payment.Id);
  if (existingPaymentId) {
    // A provider mapping alone does not prove that every invoice allocation was recorded.
    // Do not replay subscription/security side effects automatically.
    const { data: recorded, error: readError } = await supabase.from('payments')
      .select('amount, convenience_fee_amount, invoice:invoices(qbo_invoice_id, contact_id, organization_id)')
      .eq('organization_id', connection.organization_id)
      .eq('qbo_payment_id', String(payment.Id));
    if (readError) throw readError;
    const rows = recorded ?? [];
    const mapped = rows.map((row: any) => ({
      qboInvoiceId: row.invoice?.organization_id === connection.organization_id && row.invoice?.contact_id === contact.id
        ? row.invoice?.qbo_invoice_id : null,
      amount: row.amount,
      convenienceFeeAmount: row.convenience_fee_amount,
    }));
    const verification = compareQboInvoicePayment(payment, mapped);
    await markEventProcessed(supabase, connection.organization_id, eventRowId,
      verification.status === 'matched' ? 'processed' : 'failed',
      verification.status === 'matched' ? 'Recorded invoice allocations match' : 'Mapped payment requires reconciliation review');
    return;
  }

  for (const allocation of classified.allocations) {
      const qboInvoiceId = allocation.invoiceId;
      const amount = allocation.principalCents / 100;

      const { data: pendingPayment, error: pendingError } = await supabase
        .from('pending_payments')
        .select('*')
        .eq('qbo_invoice_id', qboInvoiceId)
        .eq('organization_id', connection.organization_id)
        .eq('status', 'awaiting_payment')
        .maybeSingle();

      if (pendingError) throw pendingError;
      if (pendingPayment) {
        if (pendingPayment.payment_type === 'vip_subscription') {
          await supabase
            .from('subscription_payments')
            .insert({
              subscription_id: pendingPayment.related_id,
              contact_id: contact.id,
              amount,
              payment_date: payment.TxnDate,
              payment_method: payment.PaymentMethodRef?.name || 'QuickBooks',
              qbo_payment_id: payment.Id,
              qbo_invoice_id: qboInvoiceId,
              reference_number: payment.PaymentRefNum,
              status: 'completed',
            });

          await supabase
            .from('recurring_subscriptions')
            .update({ status: 'active' })
            .eq('id', pendingPayment.related_id)
            .eq('organization_id', connection.organization_id)
            .eq('status', 'pending_payment');

        } else if (pendingPayment.payment_type === 'security_contract') {
          await supabase
            .from('security_contracts')
            .update({ status: 'active', activated_at: new Date().toISOString() })
            .eq('id', pendingPayment.related_id)
            .eq('organization_id', connection.organization_id);

        } else if (pendingPayment.payment_type === 'invoice') {
          await recordInvoicePayment(supabase, connection.organization_id, contact.id, pendingPayment.related_id, payment, amount);
        }

        await supabase
          .from('pending_payments')
          .update({ status: 'paid', completed_at: new Date().toISOString() })
          .eq('id', pendingPayment.id)
          .eq('organization_id', connection.organization_id)
          .eq('status', 'awaiting_payment');

      } else {
        const { data: invoice, error: invoiceError } = await supabase
          .from('invoices')
          .select('id, total, amount_paid')
          .eq('qbo_invoice_id', qboInvoiceId)
          .eq('organization_id', connection.organization_id)
          .eq('contact_id', contact.id)
          .maybeSingle();

        if (invoiceError) throw invoiceError;
        if (!invoice) throw new Error('Payment invoice mapping requires reconciliation review');
        await recordInvoicePayment(supabase, connection.organization_id, contact.id, invoice.id, payment, amount);
      }
  }

  await upsertEntityMapping(supabase, connection.organization_id, 'payment', payment.Id, payment.Id);
  await logSyncOperation(supabase, connection.organization_id, 'from_quickbooks', 'webhook', 'payment', null, payment.Id, 'success', null, null, Date.now() - startTime);
  await markEventProcessed(supabase, connection.organization_id, eventRowId, 'processed', null);
}

async function recordInvoicePayment(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  orgId: string,
  contactId: string,
  invoiceId: string,
  payment: any,
  amount: number
): Promise<void> {
  const { data: invoice, error: invoiceError } = await supabase.from('invoices')
    .select('id').eq('id', invoiceId).eq('organization_id', orgId).eq('contact_id', contactId).maybeSingle();
  if (invoiceError || !invoice) throw new Error('Mapped invoice unavailable');

  await ensureQboInvoiceAllocation(amount, async () => {
    const { data, error } = await supabase.from('payments').select('id, amount, convenience_fee_amount')
      .eq('organization_id', orgId).eq('qbo_payment_id', String(payment.Id)).eq('invoice_id', invoiceId).maybeSingle();
    if (error) throw error;
    return data;
  }, async () => {
    const {data:stripeRows,error:stripeError}=await supabase.from('payments').select('qbo_payment_id')
      .eq('organization_id',orgId).eq('invoice_id',invoiceId).eq('payment_processor','stripe');
    if(stripeError)throw stripeError;
    requireUnambiguousQboImport(stripeRows??[],String(payment.Id));
    const { data, error } = await supabase.from('payments').insert(buildQboInvoicePaymentRow({
      organizationId: orgId, invoiceId, qboPaymentId: String(payment.Id), amount, date: payment.TxnDate, reference: payment.PaymentRefNum,
    })).select('id').maybeSingle();
    if (error && error.code !== '23505') throw error;
    return { id: data?.id ?? null, conflict: error?.code === '23505' };
  });
  // The existing ledger trigger owns invoice principal and balance.
}

async function processInvoiceEvent(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  connection: any,
  invoiceId: string,
  eventRowId: string
): Promise<void> {
  const result = await qboRequest(supabase, connection, 'GET', `invoice/${invoiceId}?minorversion=40`);
  if (!result.ok || !result.data?.Invoice) {
    console.error('Failed to fetch invoice from QBO:', result.status);
    await markEventProcessed(supabase, connection.organization_id, eventRowId, 'failed', 'Failed to fetch invoice');
    return;
  }

  const invoice = result.data.Invoice;
  if (invoice.Id == null || String(invoice.Id) !== invoiceId) {
    await markEventProcessed(supabase, connection.organization_id, eventRowId, 'failed', 'Provider invoice ID does not match webhook');
    return;
  }
  const { data: localInvoice, error: localError } = await supabase
    .from('invoices')
    .select('id, total, amount_paid, amount_due, status, credit_applied_amount')
    .eq('qbo_invoice_id', invoice.Id)
    .eq('organization_id', connection.organization_id)
    .maybeSingle();

  if (localError) throw localError;
  if (localInvoice) {
    const comparison = compareQboInvoiceBalance(invoice, localInvoice);
    if (comparison !== 'matched') {
      await logSyncOperation(supabase, connection.organization_id, 'from_quickbooks', 'webhook', 'invoice', localInvoice.id, invoice.Id, 'failed', 'Invoice balance requires reconciliation review');
      await markEventProcessed(supabase, connection.organization_id, eventRowId, 'failed', `Invoice balance requires reconciliation review: ${comparison}`);
      return;
    }
    await logSyncOperation(supabase, connection.organization_id, 'from_quickbooks', 'webhook', 'invoice', localInvoice.id, invoice.Id, 'success');
  }

  await markEventProcessed(supabase, connection.organization_id, eventRowId, 'processed', null);
}

async function markEventProcessed(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  orgId: string,
  eventRowId: string,
  status: string,
  errorMessage: string | null
): Promise<void> {
  const { error } = await supabase
    .from('qbo_webhook_events')
    .update({
      status,
      processed_at: new Date().toISOString(),
      error_message: errorMessage,
    })
    .eq('id', eventRowId)
    .eq('organization_id', orgId);
  if (error) throw error;
}
