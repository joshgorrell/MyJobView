import { recordedPaymentBreakdown, buildRecordedBulkReceipt, renderRecordedBulkReceipt } from '../_shared/recorded-payment-breakdown.ts';
import { sendSystemEmail } from '../_shared/system-email.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { getCompanySettings, wrapInEmailLayout } from '../_shared/emailTemplates.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

function formatPaymentMethod(method: string): string {
  const methods: Record<string, string> = {
    cash: 'Cash',
    check: 'Check',
    credit_card: 'Credit Card',
    debit_card: 'Debit Card',
    ach: 'ACH / Bank Transfer',
    bank_transfer: 'ACH / Bank Transfer',
    wire: 'Wire Transfer',
    other: 'Other',
  };
  return methods[method] || method;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json();

    // Draft preview path: read only, using caller authorization. Never invokes an email sender.
    if (body.previewOnly === true) {
      const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
        status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
      if (body.bulkMode !== true || !Array.isArray(body.paymentIds) || body.paymentIds.length < 1 || body.paymentIds.length > 100
        || typeof body.contactId !== 'string' || body.paymentIds.some((id: unknown) => typeof id !== 'string'))
        return reply({ error: 'Invalid combined receipt selection' }, 400);
      const caller = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
        global: { headers: { Authorization: authHeader } },
      });
      const { data: { user }, error: authError } = await caller.auth.getUser();
      if (authError || !user) return reply({ error: 'Unauthorized' }, 401);
      const { data: profile, error: profileError } = await caller.from('profiles').select('organization_id').eq('id', user.id).maybeSingle();
      if (profileError || !profile?.organization_id) return reply({ error: 'Dealer context unavailable' }, 403);
      const organizationId = profile.organization_id;
      const ledgerFields = 'id, invoice_id, organization_id, amount, convenience_fee_amount, payment_method, payment_date, reference_number, manual_payment_batch_id, invoice:invoices(id, organization_id, contact_id, invoice_number, amount_due)';
      const { data: selectedRows, error: rowsError } = await caller.from('payments')
        .select(ledgerFields)
        .eq('organization_id', organizationId).in('id', body.paymentIds);
      if (rowsError || !selectedRows) return reply({ error: 'Receipt selection unavailable' }, 404);
      let rows = selectedRows;
      const batchId = selectedRows[0]?.manual_payment_batch_id;
      if (batchId) {
        // Verify against the complete authorized batch rather than a caller-selected subset.
        const { data: fullBatch, error: batchError } = await caller.from('payments')
          .select(ledgerFields)
          .eq('organization_id', organizationId).eq('manual_payment_batch_id', batchId)
          .limit(101);
        if (batchError || !fullBatch || fullBatch.length > 100)
          return reply({ error: 'Complete receipt batch unavailable' }, 400);
        rows = fullBatch;
      }
      const { data: branding, error: brandingError } = await caller.from('company_settings')
        .select('company_name').eq('organization_id', organizationId).maybeSingle();
      if (brandingError || !branding?.company_name?.trim()) return reply({ error: 'Dealer branding unavailable' }, 403);
      try {
        const receipt = buildRecordedBulkReceipt(body.paymentIds, rows as unknown as Parameters<typeof buildRecordedBulkReceipt>[1], organizationId, body.contactId);
        return reply({ previewOnly: true, receipt, html: renderRecordedBulkReceipt(receipt, branding.company_name) });
      } catch {
        return reply({ error: 'Receipt selection unavailable or inconsistent' }, 400);
      }
    }

    const serviceClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const settings = await getCompanySettings(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const portalUrl = settings.subdomain
      ? `https://${settings.subdomain}.myjobview.com`
      : (settings.portal_url || '');

    // ── Bulk mode ──────────────────────────────────────────────────────────────
    if (body.bulkMode) {
      const {
        contactId,
        contactEmail,
        contactName,
        totalPaid,
        paymentMethod,
        paymentDate,
        referenceNumber,
        bulkSummary,
        customMessage,
      } = body;

      if (!contactEmail) {
        return new Response(
          JSON.stringify({ success: true, deliveryStatus: 'skipped', message: 'No email address available' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const customerName = contactName || 'Valued Customer';
      const overallRemainingBalance = bulkSummary.reduce(
        (s: number, row: any) => s + (row.newBalance || 0),
        0
      );
      const allPaidInFull = overallRemainingBalance <= 0.005;

      const invoiceRows = (bulkSummary as any[])
        .map(row => `
          <tr style="border-bottom: 1px solid #e5e7eb;">
            <td style="padding: 10px 12px; color: #111827; font-weight: 600; font-size: 14px;">#${row.invoiceNumber}</td>
            <td style="padding: 10px 12px; color: #15803d; font-weight: 700; font-size: 14px; text-align: right;">−$${Number(row.amountApplied).toFixed(2)}</td>
            <td style="padding: 10px 12px; text-align: right; font-size: 14px;">
              ${row.newBalance <= 0.005
                ? '<span style="color:#15803d;font-weight:700;">$0.00 ✓</span>'
                : `<span style="color:#b91c1c;font-weight:600;">$${Number(row.newBalance).toFixed(2)}</span>`
              }
            </td>
          </tr>
        `)
        .join('');

      const subject = `Payment Receipt — $${Number(totalPaid).toFixed(2)} Applied`;

      const emailBody = `
        ${customMessage ? `
          <div style="background-color: #f0fdf4; border-left: 4px solid #22c55e; padding: 15px; margin-bottom: 20px;">
            <p style="margin: 0; color: #15803d; font-size: 14px;">${customMessage}</p>
          </div>
        ` : ''}

        <p style="margin: 0 0 20px 0; color: #374151; font-size: 16px;">Dear ${customerName},</p>
        <p style="margin: 0 0 20px 0; color: #374151;">We have received your payment of <strong>$${Number(totalPaid).toFixed(2)}</strong>. Here is how it was applied:</p>

        <div style="background: white; border: 1px solid #e5e7eb; border-radius: 8px; padding: 20px; margin-bottom: 20px;">
          <h3 style="margin: 0 0 6px 0; color: #111827; font-size: 16px;">Payment Details</h3>
          <table style="width: 100%; font-size: 14px; border-collapse: collapse; margin-bottom: 4px;">
            <tr>
              <td style="padding: 5px 0; color: #6b7280;">Payment Date:</td>
              <td style="padding: 5px 0; color: #111827; font-weight: 600; text-align: right;">${new Date(paymentDate).toLocaleDateString()}</td>
            </tr>
            <tr>
              <td style="padding: 5px 0; color: #6b7280;">Payment Method:</td>
              <td style="padding: 5px 0; color: #111827; font-weight: 600; text-align: right;">${formatPaymentMethod(paymentMethod)}</td>
            </tr>
            ${referenceNumber ? `
            <tr>
              <td style="padding: 5px 0; color: #6b7280;">Reference #:</td>
              <td style="padding: 5px 0; color: #111827; font-weight: 600; text-align: right;">${referenceNumber}</td>
            </tr>
            ` : ''}
          </table>
        </div>

        <div style="background: white; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden; margin-bottom: 20px;">
          <table style="width: 100%; font-size: 14px; border-collapse: collapse;">
            <thead>
              <tr style="background: #f9fafb; border-bottom: 1px solid #e5e7eb;">
                <th style="padding: 10px 12px; text-align: left; font-size: 12px; color: #6b7280; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em;">Invoice</th>
                <th style="padding: 10px 12px; text-align: right; font-size: 12px; color: #6b7280; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em;">Applied</th>
                <th style="padding: 10px 12px; text-align: right; font-size: 12px; color: #6b7280; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em;">Balance</th>
              </tr>
            </thead>
            <tbody>
              ${invoiceRows}
            </tbody>
            <tfoot>
              <tr style="background: #f9fafb; border-top: 2px solid #e5e7eb;">
                <td style="padding: 12px; font-weight: 700; color: #111827; font-size: 14px;">Total</td>
                <td style="padding: 12px; font-weight: 700; color: #15803d; font-size: 15px; text-align: right;">−$${Number(totalPaid).toFixed(2)}</td>
                <td style="padding: 12px; font-weight: 700; font-size: 15px; text-align: right; color: ${allPaidInFull ? '#15803d' : '#b91c1c'};">$${overallRemainingBalance.toFixed(2)}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        ${allPaidInFull ? `
          <div style="background: #f0fdf4; border: 2px solid #22c55e; border-radius: 8px; padding: 16px; text-align: center; margin-bottom: 20px;">
            <p style="margin: 0; color: #15803d; font-size: 16px; font-weight: 700;">All invoices paid in full — Thank You!</p>
          </div>
        ` : `
          <p style="color: #b91c1c; font-weight: 600; margin-bottom: 20px;">Remaining balance across all invoices: $${overallRemainingBalance.toFixed(2)}</p>
        `}

        ${portalUrl ? `
          <div style="text-align: center; margin: 28px 0;">
            <a href="${portalUrl}/invoices" style="display: inline-block; padding: 13px 30px; background-color: #10b981; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 15px;">View Invoices in Portal</a>
          </div>
          <p style="font-size: 13px; color: #6b7280; text-align: center;">You can view and download all invoices from your portal at any time.</p>
        ` : ''}
      `;

      const emailContent = wrapInEmailLayout(emailBody, settings.company_name, settings.company_email, '#10b981', settings.company_logo_url || '', settings.offices || []);

      const resendApiKey = Deno.env.get('RESEND_API_KEY');
      if (!resendApiKey) {
        throw new Error('Email service is not configured: RESEND_API_KEY is missing.');
      }

      const emailResponse = await sendSystemEmail({
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: settings.from_address,
          to: contactEmail,
          reply_to: settings.reply_to_email,
          subject,
          html: emailContent,
        }),
      });

      if (!emailResponse.ok) {
        const errText = await emailResponse.text();
        console.error('Bulk receipt email failed:', errText);
        throw new Error('Failed to send email');
      }

      await serviceClient.from('activity_feed').insert({
        type: 'payment_receipt_sent',
        title: 'Bulk Payment Receipt Sent',
        description: `Bulk payment receipt sent to ${contactEmail} — $${Number(totalPaid).toFixed(2)} applied to ${(bulkSummary as any[]).length} invoice(s)`,
        related_id: contactId,
        metadata: {
          contact_id: contactId,
          total_paid: totalPaid,
          invoice_count: (bulkSummary as any[]).length,
          email: contactEmail,
          bulk: true,
        },
      }).catch(() => {});

      return new Response(
        JSON.stringify({ success: true, deliveryStatus: 'accepted' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // ── Single payment mode (original behaviour) ───────────────────────────────
    const { paymentId, includePdf, customMessage } = body;

    if (!paymentId) {
      return new Response(JSON.stringify({ error: 'Payment ID is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: payment, error: paymentError } = await serviceClient
      .from('payments')
      .select(`
        *,
        invoice:invoices (
          id,
          invoice_number,
          invoice_date,
          due_date,
          total,
          amount_paid,
          amount_due,
          status,
          contact:contacts (
            id,
            email,
            first_name,
            last_name,
            full_name,
            contact_name
          )
        )
      `)
      .eq('id', paymentId)
      .maybeSingle();

    if (paymentError) throw paymentError;
    if (!payment) throw new Error('Payment not found');

    const contact = payment.invoice?.contact;
    const customerEmail = contact?.email;

    if (!customerEmail) {
      return new Response(
        JSON.stringify({ success: true, deliveryStatus: 'skipped', message: 'No email address available' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const invoicePortalUrl = portalUrl ? `${portalUrl}/invoices/${payment.invoice.id}` : '';
    const customerName = contact.full_name || contact.contact_name ||
      `${contact.first_name || ''} ${contact.last_name || ''}`.trim() || 'Valued Customer';

    const {grossAmount,recordedFee,appliedAmount} = recordedPaymentBreakdown(payment.amount,payment.convenience_fee_amount);
    const newBalance = Number(payment.invoice.amount_due);
    const isPaidInFull = newBalance <= 0;

    const subject = `Payment Receipt - Invoice #${payment.invoice.invoice_number}`;

    const emailBody = `
      ${customMessage ? `
        <div style="background-color: #f0fdf4; border-left: 4px solid #22c55e; padding: 15px; margin-bottom: 20px;">
          <p style="margin: 0; color: #15803d; font-size: 14px;">${customMessage}</p>
        </div>
      ` : ''}
      <p style="margin: 0 0 20px 0; color: #374151; font-size: 16px;">Dear ${customerName},</p>
      <p style="margin: 0 0 20px 0; color: #374151;">We have received your payment. Here is your receipt:</p>

      <div style="background: white; border: 1px solid #e5e7eb; border-radius: 8px; padding: 20px; margin-bottom: 20px;">
        <h3 style="margin: 0 0 16px 0; color: #111827; font-size: 16px;">Payment Details</h3>
        <table style="width: 100%; font-size: 14px; border-collapse: collapse;">
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Invoice Number:</td>
            <td style="padding: 6px 0; color: #111827; font-weight: 600; text-align: right;">#${payment.invoice.invoice_number}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Payment Date:</td>
            <td style="padding: 6px 0; color: #111827; font-weight: 600; text-align: right;">${new Date(payment.payment_date).toLocaleDateString()}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Payment Method:</td>
            <td style="padding: 6px 0; color: #111827; font-weight: 600; text-align: right;">${formatPaymentMethod(payment.payment_method)}</td>
          </tr>
          ${payment.reference_number ? `
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Reference #:</td>
            <td style="padding: 6px 0; color: #111827; font-weight: 600; text-align: right;">${payment.reference_number}</td>
          </tr>
          ` : ''}
        </table>
      </div>

      <div style="background: #fef9c3; border: 1px solid #fbbf24; border-radius: 8px; padding: 20px; margin-bottom: 20px;">
        <h3 style="margin: 0 0 14px 0; color: #78350f; font-size: 15px;">Balance Summary</h3>
        <table style="width: 100%; font-size: 14px; border-collapse: collapse;">
          ${recordedFee > 0 ? `
          <tr><td>Total received:</td><td style="text-align:right;">${grossAmount.toFixed(2)}</td></tr>
          <tr><td>Included payment fee:</td><td style="text-align:right;">${recordedFee.toFixed(2)}</td></tr>
          ` : ''}
          <tr>
            <td style="padding: 5px 0; color: #15803d; font-weight: 700; font-size: 16px;">Payment Applied:</td>
            <td style="padding: 5px 0; color: #15803d; font-weight: 700; font-size: 16px; text-align: right;">−${appliedAmount.toFixed(2)}</td>
          </tr>
          <tr style="border-top: 2px solid #fbbf24;">
            <td style="padding: 10px 0 4px 0; color: ${isPaidInFull ? '#15803d' : '#b91c1c'}; font-weight: 700; font-size: 16px;">Current Balance:</td>
            <td style="padding: 10px 0 4px 0; color: ${isPaidInFull ? '#15803d' : '#b91c1c'}; font-weight: 700; font-size: 18px; text-align: right;">$${newBalance.toFixed(2)}</td>
          </tr>
        </table>
      </div>

      ${isPaidInFull ? `
        <div style="background: #f0fdf4; border: 2px solid #22c55e; border-radius: 8px; padding: 16px; text-align: center; margin-bottom: 20px;">
          <p style="margin: 0; color: #15803d; font-size: 16px; font-weight: 700;">Invoice Paid in Full — Thank You!</p>
        </div>
      ` : `
        <p style="color: #b91c1c; font-weight: 600; margin-bottom: 20px;">Remaining Balance: $${newBalance.toFixed(2)}</p>
      `}

      ${invoicePortalUrl ? `
        <div style="text-align: center; margin: 28px 0;">
          <a href="${invoicePortalUrl}" style="display: inline-block; padding: 13px 30px; background-color: #10b981; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 15px;">View Invoice in Portal</a>
        </div>
        <p style="font-size: 13px; color: #6b7280; text-align: center;">You can also download a PDF copy from your portal at any time.</p>
      ` : ''}
    `;

    const emailContent = wrapInEmailLayout(emailBody, settings.company_name, settings.company_email, '#10b981', settings.company_logo_url || '', settings.offices || []);

    const resendApiKey = Deno.env.get('RESEND_API_KEY');
    if (!resendApiKey) {
      throw new Error('Email service is not configured: RESEND_API_KEY is missing.');
    }

    const emailPayload: Record<string, any> = {
      from: settings.from_address,
      to: customerEmail,
      reply_to: settings.reply_to_email,
      subject,
      html: emailContent,
    };

    if (includePdf) {
      try {
        const pdfResponse = await fetch(
          `${Deno.env.get('SUPABASE_URL')}/functions/v1/generate-invoice-pdf`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
            },
            body: JSON.stringify({ invoiceId: payment.invoice.id }),
          }
        );

        if (pdfResponse.ok) {
          const pdfBuffer = await pdfResponse.arrayBuffer();
          const pdfBase64 = btoa(String.fromCharCode(...new Uint8Array(pdfBuffer)));
          emailPayload.attachments = [{
            filename: `Invoice-${payment.invoice.invoice_number}.pdf`,
            content: pdfBase64,
            type: 'application/pdf',
          }];
        } else {
          console.warn('PDF generation failed, sending without attachment');
        }
      } catch (pdfErr) {
        console.warn('PDF attachment error:', pdfErr);
      }
    }

    const emailResponse = await sendSystemEmail({
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(emailPayload),
    });

    if (!emailResponse.ok) {
      const errText = await emailResponse.text();
      console.error('Email send failed:', errText);
      throw new Error('Failed to send email');
    }

    await serviceClient.from('activity_feed').insert({
      type: 'payment_receipt_sent',
      title: 'Payment Receipt Sent',
      description: `Payment receipt sent to ${customerEmail} for invoice #${payment.invoice.invoice_number}`,
      related_id: payment.invoice.id,
      metadata: {
        payment_id: paymentId,
        invoice_id: payment.invoice.id,
        amount: payment.amount,
        email: customerEmail,
        included_pdf: Array.isArray(emailPayload.attachments) && emailPayload.attachments.length > 0,
      },
    }).catch(() => {});

    return new Response(
      JSON.stringify({ success: true, deliveryStatus: 'accepted' }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Error sending payment receipt:', error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
