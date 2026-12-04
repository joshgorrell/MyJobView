import assert from 'node:assert/strict';
import test from 'node:test';
import {
  handleBillingReminderWebhook,
  billingReminderAcknowledgmentFromResendEvent, billingReminderCorrelationTag,
  BillingReminderConfirmationError, deliverClaimedBillingReminder, reconcileBillingReminderDelivery, reconcileVerifiedResendBillingReminder,
} from '../../supabase/functions/_shared/billing-reminder-delivery.ts';

const intent = { organizationId: 'dealer', contactId: 'account', cadenceDate: '2026-12-02' };
const reminder = { invoiceIds: ['invoice'], amountDue: '10.00', stageOffset: 7,
  subjectTemplate: 'Reminder', bodyTemplate: 'Balance due' };
const acknowledgment = { deliveryId: 'confirmed-id', sentAt: '2026-12-02T15:00:00Z' };

test('a missing claim never calls the transport', async () => {
  assert.equal(await deliverClaimedBillingReminder(intent, {
    claim: async () => null, deliver: assert.fail, storeAcknowledgment: assert.fail, confirm: assert.fail,
  }), 'skipped');
});

test('the transport uses the intent key and the acknowledgment is confirmed', async () => {
  let stored = false;
  assert.equal(await deliverClaimedBillingReminder(intent, {
    claim: async () => reminder,
    deliver: async (scope, message, key) => {
      assert.deepEqual(scope, intent);
      assert.deepEqual(message, reminder);
      assert.equal(key, 'billing-reminder/dealer/account/2026-12-02');
      return acknowledgment;
    },
    storeAcknowledgment: async (scope, receipt) => {
      assert.deepEqual(scope, intent);
      assert.deepEqual(receipt, acknowledgment);
      stored = true;
      return true;
    },
    confirm: async (scope, receipt) => {
      assert.equal(stored, true);
      assert.deepEqual(scope, intent);
      assert.deepEqual(receipt, acknowledgment);
      return true;
    },
  }), 'confirmed');
});

test('confirmation failure preserves the acknowledgment without resending', async () => {
  let attempts = 0;
  await assert.rejects(deliverClaimedBillingReminder(intent, {
    claim: async () => reminder,
    deliver: async () => { attempts++; return acknowledgment; },
    storeAcknowledgment: async () => true,
    confirm: async () => false,
  }), error => error instanceof BillingReminderConfirmationError && error.acknowledgment === acknowledgment);
  assert.equal(attempts, 1);
});

test('a transport error never records confirmed history', async () => {
  const failure = new Error('Transport unavailable');
  await assert.rejects(deliverClaimedBillingReminder(intent, {
    claim: async () => reminder,
    deliver: async () => { throw failure; },
    storeAcknowledgment: assert.fail,
    confirm: assert.fail,
  }), failure);
});

test('a retained acknowledgment can be reconciled without the claim or transport', async () => {
  await reconcileBillingReminderDelivery(intent, acknowledgment, {
    storeAcknowledgment: async () => true,
    confirm: async (scope, receipt) => {
      assert.deepEqual(scope, intent);
      assert.deepEqual(receipt, acknowledgment);
      return true;
    },
  });
});

test('storage failure retains the acknowledgment and prevents confirmation', async () => {
  const failure = new Error('Storage unavailable');
  await assert.rejects(deliverClaimedBillingReminder(intent, {
    claim: async () => reminder,
    deliver: async () => acknowledgment,
    storeAcknowledgment: async () => { throw failure; },
    confirm: assert.fail,
  }), error => error instanceof BillingReminderConfirmationError &&
    error.acknowledgment === acknowledgment && error.cause === failure);
});

test('a verified Resend sent event must match the full billing intent', () => {
  const deliveryId = '56761188-7520-42d8-8898-ff6fc54ce618';
  const sentAt = '2026-12-02T15:00:00.000123+00:00';
  const event = {
    type: 'email.sent',
    created_at: sentAt,
    data: { email_id: deliveryId, tags: { billing_reminder_intent: billingReminderCorrelationTag(intent) } },
  };
  const read = event => billingReminderAcknowledgmentFromResendEvent(intent, event);
  assert.deepEqual(read(event), { deliveryId, sentAt });
  assert.equal(read({ ...event, type: 'email.delivered' }), null);
  assert.equal(read({ ...event, created_at: '2026-12-02' }), null);
  assert.equal(read({ ...event, created_at: '2026-02-29T15:00:00-06:00' }), null);
  assert.equal(read({ ...event, created_at: '2026-11-31T15:00:00Z' }), null);
  assert.ok(read({ ...event, created_at: '2024-02-29T23:30:00-06:00' }));
  assert.equal(read({ ...event, data: { ...event.data, email_id: 'bad-id' } }), null);
  assert.equal(billingReminderAcknowledgmentFromResendEvent({ ...intent, organizationId: 'other' }, event), null);
});

test('verified Resend recovery stores and confirms the same receipt on replay', async () => {
  const scope = {
    organizationId: '00000000-0000-0000-0000-000000000001',
    contactId: '00000000-0000-0000-0000-000000000021',
    cadenceDate: '2026-12-02',
  };
  const event = {
    type: 'email.sent',
    created_at: '2026-12-02T15:00:00.000123Z',
    data: {
      email_id: '56761188-7520-42d8-8898-ff6fc54ce618',
      tags: { billing_reminder_intent: billingReminderCorrelationTag(scope) },
    },
  };
  const calls = [];
  const rpc = async (name, args) => {
    calls.push(name);
    assert.deepEqual(args, {
      p_organization_id: scope.organizationId,
      p_contact_id: scope.contactId,
      p_cadence_date: scope.cadenceDate,
      p_delivery_id: event.data.email_id,
      p_sent_at: event.created_at,
    });
    return { data: true, error: null };
  };
  assert.equal(await reconcileVerifiedResendBillingReminder(event, rpc), 'confirmed');
  assert.equal(await reconcileVerifiedResendBillingReminder(event, rpc), 'confirmed');
  assert.deepEqual(calls, [
    'billing_reminder_store_acknowledgment', 'billing_reminder_confirm_delivery',
    'billing_reminder_store_acknowledgment', 'billing_reminder_confirm_delivery',
  ]);
  for (const cadenceDate of ['2026-02-30', '0000-01-01']) {
    assert.equal(await reconcileVerifiedResendBillingReminder({
      ...event,
      data: { ...event.data, tags: { billing_reminder_intent: billingReminderCorrelationTag({
        ...scope, cadenceDate,
      }) } },
    }, assert.fail), 'ignored');
  }
  await assert.rejects(reconcileVerifiedResendBillingReminder(event, async name => {
    assert.equal(name, 'billing_reminder_store_acknowledgment');
    return { data: false, error: null };
  }), BillingReminderConfirmationError);
});

test('billing webhook verifies the raw request before processing', async () => {
  const headers = { 'svix-id': 'event', 'svix-timestamp': '1796223600', 'svix-signature': 'v1,signature' };
  const body = '{ "type": "unrelated" }\n';
  const post = (headers) => new Request('https://example.test/', { method: 'POST', headers, body });
  assert.equal((await handleBillingReminderWebhook(post({}), assert.fail, assert.fail)).status, 400);
  assert.equal((await handleBillingReminderWebhook(post(headers), () => { throw new Error('invalid'); }, assert.fail)).status, 400);
  assert.equal((await handleBillingReminderWebhook(post(headers), (raw, received) => {
    assert.equal(raw, body);
    assert.deepEqual(received, headers);
    return JSON.parse(raw);
  }, assert.fail)).status, 204);
});
