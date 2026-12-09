import { isProposalExpired, proposalValidityDate } from '../_shared/proposalValidity.ts';
import { sendSystemEmail } from '../_shared/system-email.ts';
import { wrapInEmailLayout } from '../_shared/emailTemplates.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

interface AttachmentInput {
  filename: string;
  // base64-encoded content (HTML or binary)
  content: string;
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

    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } }
    );

    const body = await req.json();
    const {
      proposalId,
      toEmail,
      ccEmails,
      bccEmails,
      subject: customSubject,
      message: customMessage,
      // Array of { filename, content } where content is base64-encoded HTML
      attachments = [] as AttachmentInput[],
      // Which document types were included — for audit tracking
      sentAttachments = {} as Record<string, boolean>,
      // When true, skip sending the email notification (rep is with the customer)
      skipNotification = false,
      previewOnly = false,
      reactivatedAt,
    } = body;

    if (!proposalId) {
      return new Response(JSON.stringify({ error: 'Proposal ID required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: proposal, error: proposalError } = await supabaseClient
      .from('proposals')
      .select(`
        *,
        contacts:contact_id (
          contact_name,
          first_name,
          last_name,
          email
        )
      `)
      .eq('id', proposalId)
      .maybeSingle();

    if (proposalError || !proposal) {
      return new Response(JSON.stringify({ error: 'Proposal not found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const reactivationNotice = reactivatedAt !== undefined;
    if (reactivationNotice) {
      const { data: { user } } = await supabaseClient.auth.getUser();
      const { data: staff } = user ? await supabaseClient.from('profiles')
        .select('role,organization_id,is_active').eq('id', user.id).maybeSingle() : { data: null };
      if (!staff?.is_active || staff.organization_id !== proposal.organization_id || ['portal_user', 'customer'].includes(staff.role)) {
        return new Response(JSON.stringify({ error: 'Staff authorization required' }), {
          status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (reactivatedAt !== proposal.sent_at || !proposal.sent_at ||
          !['sent', 'viewed', 'portal'].includes(proposal.status) || isProposalExpired(proposal)) {
        return new Response(JSON.stringify({ error: 'The proposal submission has changed' }), {
          status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    const settingsQuery = supabaseClient
      .from('company_settings')
      .select('company_name, company_email, company_phone, company_logo_url, from_email, from_name, reply_to_email, portal_url');
    if (reactivationNotice) settingsQuery.eq('organization_id', proposal.organization_id);
    const { data: settings } = await settingsQuery.maybeSingle();

    const orgQuery = supabaseClient.from('organizations').select('subdomain').limit(1);
    if (reactivationNotice) orgQuery.eq('id', proposal.organization_id);
    const { data: orgData } = await orgQuery.maybeSingle();

    // Use override email if provided, otherwise fall back to contact email
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const normalizeRecipients = (value: unknown): string[] => {
      if (Array.isArray(value)) return value.flatMap(normalizeRecipients);
      if (typeof value !== 'string') return [];
      return value.split(/[;,\n]+/).map(email => email.trim()).filter(Boolean);
    };
    const recipientEmails = normalizeRecipients(reactivationNotice ? proposal.contacts?.email : toEmail || proposal.contacts?.email);
    const ccRecipients = reactivationNotice ? [] : normalizeRecipients(ccEmails);
    const bccRecipients = reactivationNotice ? [] : normalizeRecipients(bccEmails);
    if ([...recipientEmails, ...ccRecipients, ...bccRecipients].some(email => !emailPattern.test(email)) ||
        recipientEmails.length + ccRecipients.length + bccRecipients.length > 30) {
      return new Response(JSON.stringify({ error: 'Invalid email recipient list' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (!recipientEmails.length && (reactivationNotice || !skipNotification)) {
      return new Response(JSON.stringify({ error: 'Customer email not found' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const customerName = proposal.contacts?.contact_name ||
      `${proposal.contacts?.first_name || ''} ${proposal.contacts?.last_name || ''}`.trim() ||
      'Valued Customer';

    const subdomain = orgData?.subdomain || null;
    const portalUrl = subdomain
      ? `https://${subdomain}.myjobview.com`
      : (settings?.portal_url || `${Deno.env.get('SUPABASE_URL')}/portal`);
    const proposalUrl = `${portalUrl}/proposals/${proposal.id}`;

    const { data: emailTemplate } = await supabaseClient
      .from('email_templates')
      .select('subject, body')
      .eq('template_type', 'proposal_sent')
      .eq('is_active', true)
      .maybeSingle();

    const { data: profile } = await supabaseClient
      .from('profiles')
      .select('full_name, email, phone')
      .eq('id', proposal.created_by)
      .maybeSingle();

    const companyName = settings?.company_name || 'Your Company';
    const placeholders: Record<string, string> = {
      customer_name: customerName,
      proposal_number: proposal.proposal_number,
      project_name: proposal.title || 'Your Project',
      proposal_total: `$${Number(proposal.total).toFixed(2)}`,
      portal_link: proposalUrl,
      sales_rep_name: profile?.full_name || 'Sales Team',
      sales_rep_email: profile?.email || settings?.company_email || '',
      sales_rep_phone: profile?.phone || settings?.company_phone || '',
      company_name: companyName,
    };

    let subject = customSubject ||
      emailTemplate?.subject ||
      `New Proposal from ${companyName} - ${proposal.proposal_number}`;
    let emailBody = customMessage ||
      emailTemplate?.body ||
      `Hi ${customerName},\n\nPlease review your proposal: ${proposalUrl}`;

    for (const [key, value] of Object.entries(placeholders)) {
      const placeholder = `{{${key}}}`;
      subject = subject.split(placeholder).join(value);
      emailBody = emailBody.split(placeholder).join(value);
    }

    if (reactivationNotice) {
      subject = `Proposal ${proposal.proposal_number} reactivated`;
      emailBody = `Hi ${customerName},\n\nProposal ${proposal.proposal_number} from ${companyName} has been reactivated and is valid through ${proposalValidityDate(proposal)}. Please contact us with any questions.`;
    }

    const includePortalLink = !reactivationNotice || (proposal.is_portal_visible && proposal.is_active_revision);
    const textBody = includePortalLink ? `${emailBody}\n\nView proposal: ${proposalUrl}` : emailBody;
    // Escape employee-entered plain text before adding it to the branded HTML shell.
    // The proposal action URL is generated server-side and is not editable by the sender.
    const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const messageHtml = escapeHtml(emailBody).replace(/\r?\n/g, '<br>');
    const safeProposalUrl = escapeHtml(proposalUrl);
    const htmlBody = wrapInEmailLayout(
      `<div style="white-space:normal">${messageHtml}</div>
       ${includePortalLink ? `<p style="text-align:center;margin:28px 0"><a href="${safeProposalUrl}" style="background:#0e7490;color:#fff;text-decoration:none;padding:14px 24px;border-radius:8px;font-weight:600;display:inline-block">View Proposal</a></p>` : ''}`,
      companyName,
      settings?.company_email || settings?.from_email || '',
      '#0e7490',
      settings?.company_logo_url || ''
    );

    if (previewOnly) {
      return new Response(JSON.stringify({ subject, html: htmlBody, text: textBody }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    async function updateProposalStatus(notificationSent: boolean) {
      const updatePayload: Record<string, unknown> = {
        status: 'sent',
        sent_at: now.toISOString(),
        expires_at: expiresAt.toISOString(),
      };

      if (notificationSent) {
        updatePayload.last_emailed_at = now.toISOString();
      }

      if (Object.keys(sentAttachments).length > 0) {
        updatePayload.sent_attachments = sentAttachments;
      }

      const { error: updateError } = await supabaseAdmin
        .from('proposals')
        .update(updatePayload)
        .eq('id', proposalId);

      if (updateError) {
        console.error('Error updating proposal status:', updateError);
        throw new Error('Failed to update proposal status: ' + updateError.message);
      }
    }

    if (skipNotification && !reactivationNotice) {
      await updateProposalStatus(false);
      return new Response(
        JSON.stringify({ success: true, message: 'Proposal published to portal (notification skipped)' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const resendApiKey = Deno.env.get('RESEND_API_KEY');
    if (!resendApiKey) {
      return new Response(
        JSON.stringify({
          error: 'Email configuration missing. Please configure RESEND_API_KEY in Supabase Edge Functions secrets.',
          details: 'Go to Supabase Dashboard → Edge Functions → Settings → Secrets to add RESEND_API_KEY',
        }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const fromEmail = settings?.from_email || settings?.company_email;
    if (!fromEmail) {
      return new Response(
        JSON.stringify({
          error: 'Email configuration incomplete. No "from" email address configured.',
          details: 'Please configure the "From Email" in Company Settings → Email Settings (Resend)',
        }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const fromName = settings?.from_name || settings?.company_name || 'Your Company';
    const fromField = `${fromName} <${fromEmail}>`;
    const replyTo = settings?.reply_to_email || fromEmail;

    // Build Resend payload
    const resendPayload: Record<string, unknown> = {
      from: fromField,
      to: recipientEmails,
      reply_to: replyTo,
      subject,
      text: textBody,
      html: htmlBody,
    };

    // Add CC recipients if provided
    if (ccRecipients.length > 0) {
      resendPayload.cc = ccRecipients;
    }

    // Bcc recipients are passed privately to the mail provider, not included in visible headers.
    if (bccRecipients.length > 0) {
      resendPayload.bcc = bccRecipients;
    }

    // Add attachments if any (Resend accepts { filename, content } where content is base64)
    if (!reactivationNotice && attachments.length > 0) {
      resendPayload.attachments = attachments.map((a: AttachmentInput) => ({
        filename: a.filename,
        content: a.content,
      }));
    }

    const emailResponse = await sendSystemEmail({
      method: 'POST',
      headers: {
        ...(reactivationNotice ? { 'Idempotency-Key': `proposal-reactivated/${proposal.id}/${Date.parse(proposal.sent_at)}` } : {}),
        'Authorization': `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(resendPayload),
    });

    if (!emailResponse.ok) {
      const errorText = await emailResponse.text();
      console.error('Resend API error:', errorText);

      let errorMessage = 'Failed to send email via Resend API';
      let errorDetails = errorText;

      try {
        const errorJson = JSON.parse(errorText);
        if (errorJson.message) errorMessage = errorJson.message;
        if (errorJson.name === 'validation_error') {
          errorDetails = 'Please verify your email configuration in Company Settings → Email Settings';
        }
      } catch (_) {
        // not JSON
      }

      return new Response(
        JSON.stringify({ error: errorMessage, details: errorDetails, status: emailResponse.status }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (reactivationNotice) {
      const { error: trackingError } = await supabaseAdmin.from('proposals')
        .update({ last_emailed_at: now.toISOString() })
        .eq('id', proposalId).eq('sent_at', proposal.sent_at);
      if (trackingError) console.error('Unable to record proposal reactivation email', trackingError);
      return new Response(JSON.stringify({ success: true, message: 'Customer notified' }), {
        status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    await updateProposalStatus(true);

    return new Response(
      JSON.stringify({ success: true, message: 'Proposal sent and status updated' }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Email error:', error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
