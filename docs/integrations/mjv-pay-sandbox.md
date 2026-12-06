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

## Batch 2 direct checkout

The sandbox checkout endpoint `mjv-pay-invoice-checkout` supports a read-only quote and a checkout request. Checkout requires the authenticated customer to confirm the quoted balance in integer cents and select an available method. An activated dealer mapping and a fresh Stripe account check are required. Checkout uses the invoice balance in integer cents and the same invoice attempt table as legacy Stripe. The provider call uses the existing attempt ID for idempotency. If a previous attempt used another processor or amount, the endpoint requires review.

Direct checkout requires `MJV_PAY_SANDBOX_CHECKOUT_ENABLED=true`, an HTTPS `INVOICE_SANDBOX_PORTAL_ORIGIN`, and the isolated ledger setting `mjv.isolated_payment_test_database=on`. Configure `MJV_PAY_CONNECT_WEBHOOK_SECRET` for the sandbox Stripe Connect endpoint `mjv-pay-connect-webhook`. Configure destination events for connected accounts. The signed Stripe account ID determines the dealer mapping. The webhook retrieves payment and reversal evidence in that account and uses the existing ledger and event inbox. Reversal posting retains the existing sandbox-only opt-in, `INVOICE_SANDBOX_REFUND_POSTING_ENABLED`.

Set `VITE_MJV_PAY_PORTAL_SANDBOX=true` in the isolated portal build to enable the MJV Pay checkout dialog. The existing portal processor selection remains in place. The sandbox route excludes security billing, invoices with a QuickBooks payment link, and dealers already configured for another processor. Card checkout is unavailable when a card convenience fee is configured. The return page shows the current invoice balance while Stripe confirms settlement.

- [Stripe authentication for connected accounts](https://docs.stripe.com/connect/authentication)
- [Stripe Connect webhooks](https://docs.stripe.com/connect/webhooks)

## Batch 2 recurring card authorizations

The sandbox enrollment API `mjv-pay-recurring-enrollment` provides `status`, `prepare`, `enroll`, and `revoke` actions scoped to the signed-in customer's dealer and contact. Set `MJV_PAY_SANDBOX_RECURRING_ENABLED=true` to allow new enrollment and execution. The isolated database and the active Connect mapping are still required. Revocation remains available when the recurring flag is off.

Send explicit recurring-card consent, the maximum amount per eligible invoice in integer cents, and a stable UUID for a setup request. The confirmation client must use the Stripe sandbox publishable key with the returned `connectedAccountId` to confirm the SetupIntent. Call `enroll` with the same request and amount, plus the returned SetupIntent and customer IDs, after Stripe confirms the card. Raw card details go to Stripe. The authorization is limited to eligible portal-visible recurring invoices for that customer. Configure `MJV_PAY_STRIPE_SANDBOX_PUBLISHABLE_KEY` with the platform test publishable key. The isolated portal build exposes the recurring card section to eligible customers under Invoices. It uses Stripe Elements for card entry, lets customers review and revoke existing authorizations, and confirms the SetupIntent without making a charge.

Only the service-role worker `mjv-pay-recurring-worker` can execute an explicit sandbox request specifying an organization, invoice, and authorization. It reserves and claims a single attempt for the invoice. If Stripe's result is ambiguous, reconcile that attempt before any new charge. Use the signed Connect `payment_intent.succeeded` event or the worker's `settle` action to verify settlement and post to the isolated ledger. The scheduler remains unconfigured until an isolated sandbox explicitly opts in.

- [Stripe saving and reusing payment methods](https://docs.stripe.com/payments/save-and-reuse)

## Schedule recurring sandbox execution

The recurring worker supports a read-only `preview_due` action and a bounded `dispatch_due` action. Both use the existing service-role authentication and the isolated project and ledger guards. Configure these values only in the isolated sandbox project.

| Setting | Purpose |
| --- | --- |
| `MJV_PAY_SANDBOX_DISPATCH_ORGANIZATION_ID` | UUID of the sandbox dealer this schedule can process. |
| `MJV_PAY_SANDBOX_DISPATCH_START_DATE` | First eligible invoice creation and due date in UTC, in `YYYY-MM-DD` format. |
| `MJV_PAY_SANDBOX_DISPATCH_ENABLED` | Set to `true` only for sandbox dispatch. Preview is available with this flag off. |

Use a `POST` to `/functions/v1/mjv-pay-recurring-worker` on the isolated project, with the service-role bearer supplied by the scheduler's secret store and a JSON body containing the configured `organizationId` and `action`. Run `preview_due` first. It returns the eligible count for the next batch without reserving attempts or calling Stripe. To install a sandbox schedule, configure the isolated project's scheduler to send the same request with `action` set to `dispatch_due`. Existing sandbox recurring execution and signed webhook settings must also be enabled. No schedule is installed by the migration.

The worker processes up to two due invoices per call and starts no new work after 30 seconds. It uses the latest connected-account consent, requires consent to predate the invoice, and skips older invoices, partial payments, existing payment attempts, and invoices without a recurring billing record. A revoked or lower-limit current authorization blocks fallback to an older one. Provider attempts that require review stay reserved for reconciliation and are excluded from future dispatches.
