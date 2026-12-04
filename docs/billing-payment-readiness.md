# QuickBooks hosted invoice payment readiness

Reviewed 2026-12-01 for [MyJobView billing issue #1286](https://github.com/joshgorrell/MyJobView/issues/1286).

The customer portal opens the stored QuickBooks payment URL for each eligible invoice. QuickBooks controls the methods and total displayed on that page. MyJobView’s existing fee settings cover its own payment-recording flows. The retired direct QuickBooks charge endpoints return HTTP 410. Treat hosted fee support and method availability as unverified for each dealer until the checks below have evidence. [PortalInvoices](../src/components/Portal/PortalInvoices.tsx) · [Fee calculation](../src/lib/convenienceFee.ts) · [Retired endpoint](../supabase/functions/initiate-quickbooks-payment/index.ts)

| Hosted configuration | What the provider documents | What MyJobView still needs to verify |
| --- | --- | --- |
| Standard online invoice | A merchant can enable cards, ACH and PayPal/Venmo. Apple Pay availability also depends on the customer's Apple Pay setup and browser. | Confirm the connected merchant and invoice settings. Test the same link used by the portal on Safari with Wallet configured and on a device or browser without Wallet. |
| Percentage surcharge | The feature is being rolled out to merchant accounts. Rates are fixed by QuickBooks, and credit card and ACH are separate surcharge selections. A surcharged invoice disables debit, prepaid, Apple Pay, American Express and Discover. | Confirm merchant eligibility, the checkout disclosure, the actual amount, eligible card funding type, and which approved methods remain offered. Confirm the configured MJV rate and processor amount agree before advertising a surcharge. |
| Customer-paid ACH convenience fee | Intuit documents a distinct ACH-only configuration. | Confirm the actual merchant setting and whether the checkout presents a customer-paid fee. Keep a zero fee off the MJV checkout or receipt, and record processor fees only when reconciliation proves how they are represented. |

[Intuit payment methods](https://quickbooks.intuit.com/learn-support/en-us/help-article/invoicing/take-process-payments-quickbooks-online/L2vHwwVmh_US_en_US) · [Intuit Apple Pay](https://quickbooks.intuit.com/learn-support/en-us/help-article/receive-payments/frequently-asked-questions-apple-pay-quickbooks/L1yOQUp7l_US_en_US) · [Intuit invoice surcharging](https://quickbooks.intuit.com/learn-support/en-us/help-article/process-credit-card-payments/add-surcharge-customer-invoice-payments-quickbooks/L6Sg9UWf9_US_en_US) · [Intuit ACH convenience fee](https://quickbooks.intuit.com/learn-support/en-us/help-article/refund-payments/let-customers-pay-invoices-ach-bank-payment-fee/L2pPurNTw_US_en_US)

## Evidence required before activation

- Record the dealer's payment environment, merchant eligibility, invoice settings, customer-facing disclosure and acquirer approval. Verify applicable jurisdiction and network restrictions for the actual merchant. Visa and Mastercard distinguish credit from debit and prepaid and specify disclosure and notification requirements. [Visa merchant guidance](https://usa.visa.com/content/dam/VCOM/global/support-legal/documents/merchant-surcharging-qa-for-web.pdf) · [Mastercard merchant guidance](https://www.mastercard.com/us/en/business/support/merchant-surcharge-rules.html)
- For each enabled test method, compare the invoice principal, fee, tax, charged amount, processor transaction, payout and accounting entries. Match the QuickBooks invoice and payment identities to the dealer’s MJV invoice and payment records. A provider fee may be tracked separately, so verify actual records and how commissions exclude fees. [QuickBooks payment sync](../supabase/functions/quickbooks-sync-payments/index.ts) · [QuickBooks payment webhook](../supabase/functions/quickbooks-payment-webhook/index.ts)
- Collect sandbox evidence for delayed ACH settlement, a returned ACH payment, full and partial refunds, repeated notifications, and polling and webhook updates in both orders. Compare QuickBooks and MJV balances after each event. Confirm a duplicate event leaves one allocation and one principal balance adjustment. Existing tests cover fee calculation and allocation classification with synthetic data. [Billing payment regression](../.github/workflows/billing-payment-regression.yml)
- Verify total and receipt text for credit, debit or prepaid, and ACH when enabled. Show a nonzero fee as a separate line only where the actual charge supports it. Confirm zero fees are omitted. Keep invoice payment activation and merchant setting changes gated on evidence for that dealer.

## MJV Pay cutover with QuickBooks Online accounting

Use an isolated MJV staging environment, a Stripe test account and a QuickBooks test company. Keep customer email delivery disabled. Keep the dealer’s existing processor selection until the cutover cases pass.

| Case | Pass condition |
| --- | --- |
| Eligible invoice paid through MJV Pay | One settled payment is applied to the intended invoice in MJV and one linked accounting payment is recorded in QuickBooks. Both invoice balances match. |
| Pending ACH and duplicate events | Pending ACH does not reduce the balance. Confirmed settlement reduces it once, including after duplicate delivery or an accounting retry. |
| Card payout with fees | For a synthetic $100 invoice payment with a $3 processing fee, the invoice receives $100 and the net payout is $97. Match the payment and fee to the payout without recording the deposit as a second sale. Track any approved platform fee separately and keep zero fee lines hidden. |
| Partial refund and ACH return | Both systems reflect the approved accounting treatment and agree on the remaining invoice balance. Replaying either event does not post another adjustment. |
| Hosted payment link and AutoPay transition | Confirm previously issued QuickBooks hosted links for open invoices cannot cause a second payment after cutover. Inventory existing AutoPay authorizations and confirm each account has an explicit transition or remains on its current payment route. |
| Restore the previous payment route | Restore the prior route for new attempts. Confirm that in-flight MJV Pay settlements can still reconcile and that switching routes does not create a duplicate payment. |

Capture the test invoice, provider transaction, MJV payment, QuickBooks payment, and payout IDs, along with the balances and reconciliation outcome. Record Stripe revenue-share eligibility and terms separately from any customer-facing fee. [MJV Pay rollout issue #1686](https://github.com/joshgorrell/MyJobView/issues/1686)
