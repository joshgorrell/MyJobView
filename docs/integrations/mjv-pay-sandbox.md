# MJV Pay Batch 1

The Payment Processor panel recommends MJV Pay and provisions a connected account when an active dealer administrator first starts Stripe setup. Stripe hosts business verification and bank setup. Returning from Stripe, reopening the panel, focusing the browser, and selecting Refresh status all retrieve the account from Stripe. The visible panel also refreshes every minute. An expired link generates a replacement for the same account when the administrator returns in the original browser session. The administrator can resume manually after signing in again.

Stripe must report submitted details, no overdue or currently due requirements, no pending verification or restrictions, and enabled charges, cards, and payouts before the explicit **Activate sandbox** action can succeed. ACH availability is shown separately. If a later synchronization finds that eligibility has lapsed, it clears activation, and a dealer administrator must activate again once verification is complete.

Sandbox activation records onboarding readiness for #1686. Billing #1286 retains its existing processor routing and settings, including QuickBooks Payments and Stripe merchant configuration. QuickBooks accounting sync keeps its independent authorization. Account-scoped payments and signed Connect webhooks are outside this batch.

## Sandbox configuration

Set these values in the sandbox project's Edge Function secrets. Stripe's sandbox platform must be configured for Connect using the Accounts v1 SaaS model, with Stripe managing requirements and fees and connected dealers using the full Stripe Dashboard.

| Secret | Value |
| --- | --- |
| `MJV_PAY_STRIPE_SANDBOX_SECRET` | Secret key for the Stripe Connect sandbox, beginning with `sk_test_`. |
| `MJV_PAY_CONNECT_SANDBOX_PROJECT_URL` | Exact `SUPABASE_URL` of the isolated sandbox project. |
| `MJV_PAY_CONNECT_RETURN_URL` | Sandbox app URL ending in `/settings/integrations`, over HTTPS. |
| `MJV_PAY_CONNECT_REFRESH_URL` | Same sandbox origin and Integrations route, over HTTPS. |

The Edge Function adds its own return or refresh marker. Both URLs must use the same origin as the browser that requests a hosted link. The previous `MJV_PAY_ONBOARDING_RETURN_URL` and `MJV_PAY_ONBOARDING_REFRESH_URL` settings are supported as fallbacks.

## Provisioning recovery

Concurrent requests use the same dealer-scoped Stripe idempotency key and the same platform identifier. The unique mapping covers both dealer and Stripe account ID. A reservation older than 23 hours, or a legacy reservation without an identified Stripe platform, requires review because Stripe can prune Accounts v1 idempotency keys after 24 hours. Preserve the reservation and reconcile the sandbox account by its `mjv_organization_id` Stripe metadata before restoring the mapping.

- [Stripe Accounts v1 SaaS guide](https://docs.stripe.com/connect/end-to-end-saas-platform?platform=web)
- [Stripe-hosted onboarding](https://docs.stripe.com/connect/hosted-onboarding?accounts-namespace=v1)
- [Stripe idempotent requests](https://docs.stripe.com/api/idempotent_requests)
