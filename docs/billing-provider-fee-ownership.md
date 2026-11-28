# Billing payment capability and fee ownership — verification gate

Reviewed 2026-11-28 for #1286. Documentation describes product availability, not confirmed merchant configuration. Do not enable or change processor settings from this document.

## Current integration

The portal opens the existing QuickBooks invoice URL and instructs customers to complete payment on the hosted page. It does not control checkout or the methods available there. The old direct QuickBooks charge functions are retired. Local convenience-fee configuration is a separate setting for manual payment recording; it is not proof of a provider fee, eligible funding source, or a supported customer checkout quote.

## Provider capability findings

| Hosted QuickBooks mode | Documented behavior | MJV design implication |
|---|---|---|
| Standard online invoice | Card, bank transfer and other configured payment methods; Apple Pay requires compatible customer device/browser and enabled payment options | Do not advertise a particular method before merchant and invoice capability verification. |
| Native percentage surcharge | Intuit now documents company/invoice-level rollout, provider-fixed rates, restricted method availability and separate surcharge accounting | Let the hosted provider calculate and disclose its own surcharge. Do not add a second MJV fee. |
| Native ACH convenience fee | Separate optional provider collection model; no partial ACH payments in that mode; fee excluded from the merchant's accounting | Do not infer a local merchant fee or assume partial ACH; reconcile actual invoice principal. |
| Unverified/unsupported configuration | No proof of applicable merchant capability, fee ownership or accounting contract | Preserve existing hosted checkout, with no additional MJV fee or unverified method promises. |

Intuit's surcharge documentation expressly lists Apple Pay, debit and prepaid cards among methods blocked on surcharged invoices, and explains separation of surcharge income and prorated refunds. It therefore cannot be assumed that both surcharging and Apple Pay are available on the same hosted invoice.

## Required sandbox evidence before fee activation

- Confirm the dealer's merchant account and each invoice's actual settings. Record only non-secret capability evidence and observed date; avoid credentials or card data in logs.
- Verify hosted payment UI across supported card, bank transfer, and eligible wallet flows. Test native surcharge on/off separately; verify which alternative methods actually remain available.
- Verify provider fee ownership (merchant income vs provider-retained cost) and receipt, settlement, refund and accounting mappings. Confirm how amounts appear in the Accounting Payment object and the merchant settlement report.
- Test on synthetic invoices: no fee, eligible fee, partial payment, multiple invoice allocations, provider disagreement, failed/pending/returned ACH, duplicate events, and full/partial refunds. Verify the ledger principal, tax, deposit, rewards and commission effects.
- A configured local fee is not authorization to collect it. Never combine a provider surcharge and local fee on the same payment; never derive merchant fee income from a provider method label. No visible zero fee line.
- Before enablement, obtain current applicable legal/network rules and provider eligibility for the actual merchant jurisdiction and payment funding type. Keep this feature disabled pending validation.

## Official references checked

- [Intuit: native online invoice surcharge](https://quickbooks.intuit.com/learn-support/en-us/help-article/process-credit-card-payments/add-surcharge-customer-invoice-payments-quickbooks/L6Sg9UWf9_US_en_US) (updated Nov 20, 2026).
- [Intuit: ACH convenience fee](https://quickbooks.intuit.com/learn-support/en-us/help-article/refund-payments/let-customers-pay-invoices-ach-bank-payment-fee/L2pPurNTw_US_en_US).
- [Intuit: Apple Pay invoice FAQ](https://quickbooks.intuit.com/learn-support/en-us/help-article/receive-payments/frequently-asked-questions-apple-pay-quickbooks/L1yOQUp7l_US_en_US).
