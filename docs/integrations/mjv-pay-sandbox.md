# MJV Pay Batch 1

The Payment Processor panel recommends MJV Pay and provisions a connected account when an active dealer administrator first starts Stripe setup. Stripe hosts business verification and bank setup. Returning from Stripe, reopening the panel, focusing the browser, and selecting Refresh status all retrieve the account from Stripe. The visible panel also refreshes every minute. An expired link generates a replacement for the same account when the administrator returns in the original browser session. The administrator can resume manually after signing in again.

Stripe must report submitted details, no overdue or currently due requirements, no pending verification or restrictions, and enabled charges, cards, and payouts before the explicit **Activate sandbox** action can succeed. ACH availability is shown separately. If a later synchronization finds that eligibility has lapsed, it clears activation, and a dealer administrator must activate again once verification is complete.

Sandbox activation records onboarding readiness for #1686. Billing #1286 retains its existing processor routing and settings, including QuickBooks Payments and Stripe merchant configuration. QuickBooks accounting sync keeps its independent authorization. Account-scoped payments and signed Connect webhooks are outside this batch.

## Sandbox configuration

Set these values in the existing MyJobView project's Edge Function secrets. Stripe's sandbox platform must be configured for Connect using the Accounts v1 SaaS model, with Stripe managing requirements and fees and connected dealers using the full Stripe Dashboard.

| Secret | Value |
| --- | --- |
| `MJV_PAY_STRIPE_SANDBOX_SECRET` | Secret key for the Stripe Connect sandbox, beginning with `sk_test_`. |
| `MJV_PAY_CONNECT_SANDBOX_PROJECT_URL` | Exact `SUPABASE_URL` of the existing MyJobView project. |

The Edge Function builds both Stripe callback URLs from the signed-in dealer’s registered MyJobView subdomain, or the shared `https://myjobview.com` app when setup starts there. Each callback returns to `/settings/integrations` with its own return or refresh marker. No dealer-specific callback secrets are required.

## Provisioning recovery

Concurrent requests use the same dealer-scoped Stripe idempotency key and the same platform identifier. The unique mapping covers both dealer and Stripe account ID. A reservation older than 23 hours, or a legacy reservation without an identified Stripe platform, requires review because Stripe can prune Accounts v1 idempotency keys after 24 hours. Preserve the reservation and reconcile the sandbox account by its `mjv_organization_id` Stripe metadata before restoring the mapping.

- [Stripe Accounts v1 SaaS guide](https://docs.stripe.com/connect/end-to-end-saas-platform?platform=web)
- [Stripe-hosted onboarding](https://docs.stripe.com/connect/hosted-onboarding?accounts-namespace=v1)
- [Stripe idempotent requests](https://docs.stripe.com/api/idempotent_requests)

## Batch 2 direct checkout

The sandbox checkout endpoint `mjv-pay-invoice-checkout` supports a read-only quote and a checkout request. Checkout requires the authenticated customer to confirm the quoted balance in integer cents and select an available method. An activated dealer mapping and a fresh Stripe account check are required. Checkout uses the invoice balance in integer cents and the same invoice attempt table as legacy Stripe. The provider call uses the existing attempt ID for idempotency. If a previous attempt used another processor or amount, the endpoint requires review.

Direct checkout requires `MJV_PAY_SANDBOX_CHECKOUT_ENABLED=true` and an activated MJV Pay sandbox connection for the dealer. Connect invoice checkout and recurring enrollment verify the portal origin against the authenticated dealer’s registered MyJobView subdomain or the shared MyJobView app. Invoice checkout returns to that verified origin. The separate legacy invoice sandbox still uses `INVOICE_SANDBOX_PORTAL_ORIGIN`. Configure `MJV_PAY_CONNECT_WEBHOOK_SECRET` for the sandbox Stripe Connect endpoint `mjv-pay-connect-webhook`. Configure destination events for connected accounts. The signed Stripe account ID determines the dealer mapping. The webhook retrieves payment and reversal evidence in that account and uses the existing ledger and event inbox. Reversal posting retains the existing sandbox-only opt-in, `INVOICE_SANDBOX_REFUND_POSTING_ENABLED`.

Set `VITE_MJV_PAY_PORTAL_SANDBOX=true` in the existing portal build to enable the MJV Pay checkout dialog. The existing portal processor selection remains in place. The sandbox route excludes security billing, deposit invoices and invoices assigned to QuickBooks or another sandbox Stripe connection. Card checkout is unavailable when a card convenience fee is configured. The return page shows the current invoice balance while Stripe confirms settlement.

- [Stripe authentication for connected accounts](https://docs.stripe.com/connect/authentication)
- [Stripe Connect webhooks](https://docs.stripe.com/connect/webhooks)

### Clear test balances

Use dedicated test invoices and portal contacts in the dealer's existing account. A verified sandbox payment updates the invoice and customer balance, and its receipt is labeled Sandbox in invoice history. Sandbox receipts are excluded from cash collections, sales tax reports, and payment-based compensation. Invoices reserved for MJV Pay sandbox checkout are blocked from live QuickBooks invoice sync.

Use the existing Finance refund control on the invoice to refund remaining test principal before disabling sandbox checkout. For an ACH return, wait for the verified Stripe return event to restore the balance. Refunds and returns preserve the original receipt and remain tenant-scoped. Keep the sandbox webhook enabled until all test payments and reversals are reconciled. Use fresh invoices for live payments.

## Batch 2 recurring card authorizations

The sandbox enrollment API `mjv-pay-recurring-enrollment` provides `status`, `prepare`, `enroll`, and `revoke` actions scoped to the signed-in customer's dealer and contact. Set `MJV_PAY_SANDBOX_RECURRING_ENABLED=true` to allow new enrollment and execution. The isolated database and the active Connect mapping are still required. Revocation remains available when the recurring flag is off.

Send explicit recurring-card consent, the maximum amount per eligible invoice in integer cents, and a stable UUID for a setup request. The confirmation client must use the Stripe sandbox publishable key with the returned `connectedAccountId` to confirm the SetupIntent. Call `enroll` with the same request and amount, plus the returned SetupIntent and customer IDs, after Stripe confirms the card. Raw card details go to Stripe. The authorization is limited to eligible portal-visible recurring invoices for that customer. Configure `MJV_PAY_STRIPE_SANDBOX_PUBLISHABLE_KEY` with the platform test publishable key. The isolated portal build exposes the recurring card section to eligible customers under Invoices. It uses Stripe Elements for card entry, lets customers review and revoke existing authorizations, and confirms the SetupIntent without making a charge.

Only the service-role worker `mjv-pay-recurring-worker` can execute an explicit sandbox request specifying an organization, invoice, and authorization. It reserves and claims a single attempt for the invoice. If Stripe's result is ambiguous, reconcile that attempt before any new charge. Use the signed Connect `payment_intent.succeeded` event or the worker's `settle` action to verify settlement and post to the isolated ledger. There is no recurring scheduler enabled by this change.

- [Stripe saving and reusing payment methods](https://docs.stripe.com/payments/save-and-reuse)
