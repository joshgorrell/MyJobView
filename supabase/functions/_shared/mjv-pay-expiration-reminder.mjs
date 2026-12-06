import { cardExpiryStatus } from './mjv-pay-recurring-card-summary.mjs';

// Call only with a freshly verified card summary and active authorization.
// The delivery ledger must enforce uniqueness of the returned key.
export function expirationReminder({ authorization, card, now = new Date() }) {
  if (!authorization?.connect_direct || authorization.revoked_at !== null || !card || card.id !== authorization.id) return null;
  const stage = cardExpiryStatus(card.expMonth, card.expYear, now);
  if (!['expires_30_days', 'expires_7_days', 'expired'].includes(stage)) return null;
  if (!/^\d{4}$/.test(card.last4) || !authorization.organization_id || !authorization.contact_id || !authorization.id) return null;
  const expiration = String(card.expYear) + '-' + String(card.expMonth).padStart(2, '0');
  return {
    organizationId: authorization.organization_id,
    contactId: authorization.contact_id,
    authorizationId: authorization.id,
    key: ['mjv-pay-expiry', authorization.organization_id, authorization.id, expiration, stage].join(':'),
    stage, expiration, last4: card.last4,
    subject: stage === 'expired' ? 'Your automatic payment card has expired' : 'Your automatic payment card is expiring soon',
    message: 'The card ending in ' + card.last4 + (stage === 'expired' ? ' has expired.' : ' expires soon.') + ' Sign in to your customer portal to update your payment method.',
  };
}
