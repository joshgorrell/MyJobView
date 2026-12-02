import assert from 'node:assert/strict';
import { Webhook } from 'npm:svix@2.9.1';
import {
  billingReminderCorrelationTag,
  handleBillingReminderWebhook,
} from '../../supabase/functions/_shared/billing-reminder-delivery.ts';

Deno.test('Resend signature gates billing history writes', async () => {
  const secretBytes = new Uint8Array(32).fill(17);
  const verifier = new Webhook(`whsec_${btoa(String.fromCharCode(...secretBytes))}`);
  const signingKey = await crypto.subtle.importKey(
    'raw', secretBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const eventId = 'msg_billing_fixture';
  const intent = {
    organizationId: '00000000-0000-0000-0000-000000000001',
    contactId: '00000000-0000-0000-0000-000000000021',
    cadenceDate: '2026-12-02',
  };
  const deliveryId = '56761188-7520-42d8-8898-ff6fc54ce618';
  const sentAt = '2026-12-02T15:00:00Z';
  const body = JSON.stringify({
    type: 'email.sent',
    created_at: sentAt,
    data: { email_id: deliveryId, tags: { billing_reminder_intent: billingReminderCorrelationTag(intent) } },
  });

  async function request(timestamp: number, payload = body) {
    const signed = new TextEncoder().encode(`${eventId}.${timestamp}.${body}`);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', signingKey, signed));
    return new Request('https://example.test/', {
      method: 'POST',
      headers: {
        'svix-id': eventId,
        'svix-timestamp': String(timestamp),
        'svix-signature': `v1,${btoa(String.fromCharCode(...mac))}`,
      },
      body: payload,
    });
  }

  const calls: string[] = [];
  const rpc: Parameters<typeof handleBillingReminderWebhook>[2] = async (name, args) => {
    calls.push(name);
    assert.deepEqual(args, {
      p_organization_id: intent.organizationId,
      p_contact_id: intent.contactId,
      p_cadence_date: intent.cadenceDate,
      p_delivery_id: deliveryId,
      p_sent_at: sentAt,
    });
    return { data: true, error: null };
  };
  const run = (req: Request) => handleBillingReminderWebhook(req, (raw, headers) => verifier.verify(raw, headers), rpc);
  const now = Math.floor(Date.now() / 1000);
  assert.equal((await run(await request(now, body + ' '))).status, 400);
  assert.equal((await run(await request(now - 600))).status, 400);
  assert.deepEqual(calls, []);
  assert.equal((await run(await request(now))).status, 204);
  assert.deepEqual(calls, ['billing_reminder_store_acknowledgment', 'billing_reminder_confirm_delivery']);
});
