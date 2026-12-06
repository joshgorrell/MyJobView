import { executeMjvPayQboExport, requireUnambiguousQboImport, bindReferencedMjvPayReceipt, mjvPayAccountingReference } from '../_shared/qbo-invoice-payment-classification.ts';
import { readQboPaymentQuery, validQboPaymentIdentity, buildQboInvoicePaymentRow, classifyInvoiceOnlyQboPayment, ensureQboInvoiceAllocation, compareQboInvoiceBalance } from '../_shared/qbo-invoice-payment-classification.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import {
  corsHeaders,
  getSupabaseAdmin,
  getConnection,
  qboRequest,
  createSyncRun,
  completeSyncRun,
  upsertEntityMapping,
  logSyncOperation,
} from '../_shared/qbo-client.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return jsonResponse({ error: 'Unauthorized' }, 401);

    const authClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } }
    );
    const { data: { user }, error: userError } = await authClient.auth.getUser();
    if (userError || !user) return jsonResponse({ error: 'Unauthorized' }, 401);

    const { data: profile } = await authClient
      .from('profiles')
      .select('organization_id, role, is_active')
      .eq('id', user.id)
      .maybeSingle();
    if (!profile?.organization_id) return jsonResponse({ error: 'No organization found' }, 403);

    const supabase = getSupabaseAdmin();
    const connection = await getConnection(supabase, profile.organization_id);
    if (!connection) return jsonResponse({ error: 'QuickBooks not connected' }, 400);

    const body = await req.json().catch(() => ({}));
    if(['export_mjv_pay','export_mjv_pay_batch','mjv_pay_export_status'].includes(body.action)){
      if(profile.role!=='admin'||profile.is_active!==true)return jsonResponse({error:'Administrator required'},403);
      if(connection.environment!=='sandbox'||Deno.env.get('MJV_PAY_SANDBOX_QBO_EXPORT_ENABLED')!=='true'||!Deno.env.get('SUPABASE_URL')||Deno.env.get('SUPABASE_URL')!==Deno.env.get('MJV_PAY_CONNECT_SANDBOX_PROJECT_URL'))return jsonResponse({error:'Sandbox export disabled'},409);
      if(body.action==='mjv_pay_export_status'){
        const {data,error}=await supabase.rpc('read_sandbox_mjv_pay_qbo_export_status',{p_org:profile.organization_id});
        if(error)throw error;
        return jsonResponse({status:data});
      }
      if(body.action==='export_mjv_pay_batch'){
        const {data,error}=await supabase.rpc('list_sandbox_mjv_pay_qbo_export_candidates',{p_org:profile.organization_id});
        if(error)throw error;
        const outcomes=[];
        const started=Date.now();
        for(const id of data??[]){
          if(Date.now()-started>15000)break;
          try{outcomes.push({paymentId:id,...await exportMjvPayReceipt(supabase,connection,profile.organization_id,id)});}
          catch{outcomes.push({paymentId:id,status:'review_required'});}
        }
        return jsonResponse({outcomes,remaining:(data??[]).length-outcomes.length});
      }
      const result=await exportMjvPayReceipt(supabase,connection,profile.organization_id,body.localPaymentId);
      return jsonResponse(result,result.status==='confirmed'?200:409);
    }
    const runId = await createSyncRun(supabase, profile.organization_id, body.runType === 'manual' ? 'manual' : 'scheduled', 'payment');
    const paymentId = body.paymentId;
    if (paymentId != null && (typeof paymentId !== 'string' || !paymentId.trim() || paymentId !== paymentId.trim())) {
      if (runId) await completeSyncRun(supabase, runId, 'failed', 0, 'Invalid QuickBooks payment ID');
      return jsonResponse({ error: 'Invalid QuickBooks payment ID' }, 400);
    }

    if (paymentId) {
      const result = await syncPayment(supabase, connection, profile.organization_id, paymentId);
      if (runId) await completeSyncRun(supabase, runId, result.success ? 'completed' : 'failed', result.success ? 1 : 0, result.error);
      return jsonResponse(result, result.success ? 200 : 500);
    }

    const result = await qboRequest(
      supabase,
      connection,
      'GET',
      'query?query=select%20*%20from%20Payment%20STARTPOSITION%201%20MAXRESULTS%201000'
    );
    const payments = result.ok ? readQboPaymentQuery(result.data) : null;
    if (payments === null) {
      await supabase
        .from('quickbooks_settings')
        .update({ payment_sync_status: 'error', sync_health: 'degraded' })
        .eq('id', connection.id);
      if (runId) await completeSyncRun(supabase, runId, 'failed', 0, 'Failed to fetch a valid QuickBooks payment list');
      return jsonResponse({ error: 'Failed to fetch payments from QuickBooks' }, 500);
    }
    let synced = 0;
    let failed = 0;
    for (const payment of payments) {
      const paymentResult = await syncPaymentData(supabase, connection, profile.organization_id, payment);
      if (paymentResult.success) synced++;
      else failed++;
    }

    await supabase
      .from('quickbooks_settings')
      .update({
        last_synced_at: new Date().toISOString(),
        last_payment_sync_at: new Date().toISOString(),
        payment_sync_status: failed > 0 ? 'error' : 'idle',
        sync_health: failed > 0 ? 'degraded' : 'healthy',
      })
      .eq('id', connection.id);

    if (runId) {
      await completeSyncRun(supabase, runId, failed > 0 ? 'failed' : 'completed', synced, failed > 0 ? `${failed} payment records failed` : null);
    }
    return jsonResponse({ success: failed === 0, total: payments.length, synced, failed });
  } catch (error: any) {
    console.error('Payment sync error:', error);
    return jsonResponse({ error: 'Payment sync failed' }, 500);
  }
});

async function syncPayment(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  connection: any,
  organizationId: string,
  paymentId: string
): Promise<{ success: boolean; error?: string }> {
  const result = await qboRequest(supabase, connection, 'GET', `payment/${encodeURIComponent(paymentId)}?minorversion=40`);
  if (!result.ok || !result.data?.Payment) return { success: false, error: 'Payment not found in QuickBooks' };
  if (String(result.data.Payment.Id) !== paymentId) {
    return { success: false, error: 'Provider payment ID does not match requested payment' };
  }
  return syncPaymentData(supabase, connection, organizationId, result.data.Payment);
}

async function syncPaymentData(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  connection: any,
  organizationId: string,
  payment: any
): Promise<{ success: boolean; error?: string }> {
  const qboPaymentId = String(payment.Id);
  try {
    if (!validQboPaymentIdentity(payment.Id, payment.TxnDate)) throw new Error('Invalid provider payment identity or date');
    const customerId = payment.CustomerRef?.value;
    const { data: contact, error: contactError } = await supabase
      .from('contacts')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('qbo_customer_id', customerId)
      .maybeSingle();

    if (contactError) throw contactError;
    if (!contact) {
      await logSyncOperation(supabase, organizationId, 'from_quickbooks', 'sync', 'payment', null, qboPaymentId, 'success', null, { reason: 'Contact not found' });
      return { success: true };
    }

    const classified = classifyInvoiceOnlyQboPayment(payment);
    if (!classified.ok) throw new Error(`Payment requires allocation review: ${classified.reason}`);
    const mappedAllocations: { invoiceId: string; qboInvoiceId: string; amount: number }[] = [];
    for (const allocation of classified.allocations) {
        const qboInvoiceId = allocation.invoiceId;
        const amount = allocation.principalCents / 100;

        const { data: invoice, error: invoiceError } = await supabase
          .from('invoices')
          .select('id')
          .eq('organization_id', organizationId)
          .eq('qbo_invoice_id', qboInvoiceId)
          .eq('contact_id', contact.id)
          .maybeSingle();

        if (invoiceError) throw invoiceError;
        if (!invoice) throw new Error('Payment invoice mapping requires reconciliation review');
        mappedAllocations.push({ invoiceId: invoice.id, qboInvoiceId, amount });
    }

    let linked = 0;
    for (const { invoiceId, qboInvoiceId, amount } of mappedAllocations) {
        if(await bindReferencedMjvPayReceipt({payment,invoiceId,amount,organizationId,db:supabase,sandbox:connection.environment==='sandbox' && Deno.env.get('MJV_PAY_CONNECT_SANDBOX_PROJECT_URL')===Deno.env.get('SUPABASE_URL') && !!Deno.env.get('SUPABASE_URL')})){
          await reconcileInvoiceBalance(supabase,connection,organizationId,invoiceId,qboInvoiceId);
          linked++;
          continue;
        }
        if(connection.environment==='sandbox' && !!Deno.env.get('SUPABASE_URL') && Deno.env.get('MJV_PAY_CONNECT_SANDBOX_PROJECT_URL')===Deno.env.get('SUPABASE_URL') && mjvPayAccountingReference(payment))
          throw Error('Referenced Stripe receipt unavailable');
        const recorded = await ensureQboInvoiceAllocation(amount, async () => {
          const { data, error } = await supabase.from('payments').select('id, amount, convenience_fee_amount')
            .eq('organization_id', organizationId).eq('invoice_id', invoiceId).eq('qbo_payment_id', qboPaymentId).maybeSingle();
          if (error) throw error;
          return data;
        }, async () => {
    const {data:stripeRows,error:stripeError}=await supabase.from('payments').select('qbo_payment_id')
      .eq('organization_id',organizationId).eq('invoice_id',invoiceId).eq('payment_processor','stripe');
    if(stripeError)throw stripeError;
    requireUnambiguousQboImport(stripeRows??[],qboPaymentId);
    const { data, error } = await supabase.from('payments').insert(buildQboInvoicePaymentRow({
            organizationId, invoiceId: invoiceId, qboPaymentId, amount, date: payment.TxnDate, reference: payment.PaymentRefNum,
          })).select('id').maybeSingle();
          if (error && error.code !== '23505') throw error;
          return { id: data?.id ?? null, conflict: error?.code === '23505' };
        });
        if (recorded.inserted) await upsertEntityMapping(supabase, organizationId, 'payment', recorded.id, qboPaymentId, payment.SyncToken);

        await reconcileInvoiceBalance(supabase, connection, organizationId, invoiceId, qboInvoiceId);
        await processPendingPayment(supabase, organizationId, contact.id, qboInvoiceId, payment, amount);
        linked++;
    }

    await logSyncOperation(supabase, organizationId, 'from_quickbooks', 'sync', 'payment', null, qboPaymentId, 'success', null, { linkedInvoices: linked });
    return { success: true };
  } catch (error: any) {
    await logSyncOperation(supabase, organizationId, 'from_quickbooks', 'sync', 'payment', null, qboPaymentId, 'failed', error.message);
    return { success: false, error: error.message };
  }
}

async function reconcileInvoiceBalance(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  connection: any,
  organizationId: string,
  invoiceId: string,
  qboInvoiceId: string
): Promise<void> {
  const invoiceResult = await qboRequest(supabase, connection, 'GET', `invoice/${qboInvoiceId}?minorversion=40`);
  if (!invoiceResult.ok || !invoiceResult.data?.Invoice) throw new Error('Provider invoice unavailable for reconciliation');
  const { data: local, error } = await supabase.from('invoices')
    .select('total, amount_paid, amount_due').eq('id', invoiceId).eq('organization_id', organizationId).maybeSingle();
  if (error || !local) throw new Error('Local invoice unavailable for reconciliation');
  const comparison = compareQboInvoiceBalance(invoiceResult.data.Invoice, local);
  if (comparison !== 'matched') throw new Error(`Invoice balance requires reconciliation review: ${comparison}`);
  // Ledger-derived balances and local status remain unchanged.
}

async function processPendingPayment(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  organizationId: string,
  contactId: string,
  qboInvoiceId: string,
  payment: any,
  amount: number
): Promise<void> {
  const { data: pendingPayment, error: pendingError } = await supabase
    .from('pending_payments')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('qbo_invoice_id', qboInvoiceId)
    .eq('status', 'awaiting_payment')
    .maybeSingle();

  if (pendingError) throw pendingError;
  if (!pendingPayment) return;

  if (pendingPayment.payment_type === 'vip_subscription') {
    const { data: existing, error: existingError } = await supabase
      .from('subscription_payments')
      .select('id')
      .eq('qbo_payment_id', payment.Id)
      .eq('subscription_id', pendingPayment.related_id)
      .eq('contact_id', contactId)
      .eq('qbo_invoice_id', qboInvoiceId)
      .maybeSingle();
    if (existingError) throw existingError;

    if (!existing) {
      const { error: insertError } = await supabase.from('subscription_payments').insert({
        subscription_id: pendingPayment.related_id,
        contact_id: contactId,
        amount,
        payment_date: payment.TxnDate,
        payment_type: 'vip_subscription',
        qbo_payment_id: payment.Id,
        qbo_invoice_id: qboInvoiceId,
        status: 'completed',
      });
      if (insertError) throw insertError;
    }

    const { error: subscriptionError } = await supabase
      .from('recurring_subscriptions')
      .update({ status: 'active' })
      .eq('id', pendingPayment.related_id)
      .eq('organization_id', organizationId)
      .eq('status', 'pending_payment');
    if (subscriptionError) throw subscriptionError;
  } else if (pendingPayment.payment_type === 'security_contract') {
    const { error: contractError } = await supabase
      .from('security_contracts')
      .update({ status: 'active', activated_at: new Date().toISOString() })
      .eq('id', pendingPayment.related_id)
      .eq('organization_id', organizationId)
      .eq('status', 'pending_payment');
    if (contractError) throw contractError;
  } else if (pendingPayment.payment_type !== 'invoice') {
    throw new Error('Pending payment type requires reconciliation review');
  }

  const { error: completionError } = await supabase
    .from('pending_payments')
    .update({ status: 'paid', completed_at: new Date().toISOString() })
    .eq('id', pendingPayment.id)
    .eq('organization_id', organizationId)
    .eq('status', 'awaiting_payment');
  if (completionError) throw completionError;
}

function jsonResponse(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

async function exportMjvPayReceipt(supabase:ReturnType<typeof getSupabaseAdmin>,connection:any,organizationId:string,paymentId:unknown){
 if(typeof paymentId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(paymentId))throw Error('Invalid receipt identity');
 const {data:p,error}=await supabase.from('payments').select('id,invoice_id,amount,convenience_fee_amount,payment_date,payment_processor,provider_environment,provider_merchant_account_id,stripe_payment_intent_id,qbo_payment_id').eq('id',paymentId).eq('organization_id',organizationId).maybeSingle();
 if(error||!p)throw Error('Receipt unavailable');
 const {data:invoice,error:invoiceError}=await supabase.from('invoices').select('id,contact_id,qbo_invoice_id').eq('id',p.invoice_id).eq('organization_id',organizationId).maybeSingle();
 if(invoiceError||!invoice?.qbo_invoice_id)throw Error('Invoice mapping unavailable');
 const {data:contact,error:contactError}=await supabase.from('contacts').select('qbo_customer_id').eq('id',invoice.contact_id).eq('organization_id',organizationId).maybeSingle();
 if(contactError||!contact?.qbo_customer_id)throw Error('Customer mapping unavailable');
 const {data:account,error:accountError}=await supabase.from('mjv_pay_connect_accounts').select('stripe_account_id').eq('organization_id',organizationId).eq('environment','sandbox').maybeSingle();
 if(accountError||!account||account.stripe_account_id!==p.provider_merchant_account_id)throw Error('Connect account unavailable');
 const remote=await qboRequest(supabase,connection,'GET','invoice/'+encodeURIComponent(String(invoice.qbo_invoice_id)));
 if(!remote.ok||String(remote.data?.Invoice?.Id)!==String(invoice.qbo_invoice_id)||String(remote.data?.Invoice?.CustomerRef?.value)!==String(contact.qbo_customer_id))throw Error('Provider invoice mapping mismatch');
 const status=await executeMjvPayQboExport({organizationId,db:supabase,sandbox:true,receipt:{paymentId:p.id,intent:p.stripe_payment_intent_id,environment:p.provider_environment,processor:p.payment_processor,amount:p.amount,fee:p.convenience_fee_amount??0,date:p.payment_date,customerId:String(contact.qbo_customer_id),invoiceId:String(invoice.qbo_invoice_id),existingQboId:p.qbo_payment_id,reversed:false},request:(path,body)=>qboRequest(supabase,connection,'POST',path,body)});
 return {status};
}
