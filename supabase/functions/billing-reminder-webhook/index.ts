import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { Webhook } from 'npm:svix@2.9.1';
import { handleBillingReminderWebhook } from '../_shared/billing-reminder-delivery.ts';

Deno.serve((request) => {
  if (Deno.env.get('BILLING_REMINDER_WEBHOOK_ENABLED') !== 'true') {
    return new Response(null, { status: 404 });
  }

  const secret = Deno.env.get('BILLING_REMINDER_WEBHOOK_SECRET');
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!secret || !url || !key) return new Response(null, { status: 503 });

  const verifier = new Webhook(secret);
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return handleBillingReminderWebhook(
    request,
    (body, headers) => verifier.verify(body, headers),
    (name, args) => db.rpc(name, args),
  );
});
