# Sales tax and billing release checklist

## Before publishing in Bolt

- Confirm [Batch 1](https://github.com/joshgorrell/MyJobView/pull/1878), [Batch 2](https://github.com/joshgorrell/MyJobView/pull/1886), and the release verification PR have been reviewed and approved.
- Confirm the target database has applied the migrations below in order. They update functions for future writes and calculations and contain no historical invoice backfill.
  1. `20261207180000_preserve_invoice_tax_destination.sql`
  2. `20261207193000_preserve_sales_order_invoice_tax_context.sql`
  3. `20261207200000_validate_document_customer_ownership.sql`
  4. `20261207200500_use_decimal_rates_in_document_tax_context.sql`
- Require passing Work Order billing and payment regression checks. Confirm the production build and TypeScript check against the release revision.
- Publish the approved revision from Bolt once the database migrations and checks are complete.

## Staging and sandbox checks

- In two tenant test organizations, confirm the primary active dealer office and its verified rate. Create a name-only customer, choose Continue from the completeness prompt, and create a proposal, retail invoice, and service invoice. Verify the saved customer address remains blank. Repeat with Update Customer and verify the draft survives the edit.
- Test customer, dealer, and custom transaction destinations. Confirm the invoice shows the selected tax address separately from its billing address. Check a legitimate 0% rate, an exempt customer with a valid certificate, and a dealer with an unavailable fallback.
- On an approved Sales Order, change the customer's address, then create the first invoice and a later progress invoice. Check the saved rate and jobsite, line tax, approved change-order tax, and the last draw's remaining tax. Compare actual invoiced tax directly with approved tax on older orders.
- Verify the saved tax breakdown on a finalized invoice after changing current customer tax settings. Verify a TaxJar outage leaves the draft available and a changed verification total requires review.
- In sandbox accounts, sync the invoice with QuickBooks and compare subtotal, sales tax, and balance. Record a test payment and credit, then confirm the remaining balance, accounting synchronization, and commissionable revenue excluding sales tax.

Keep the publish decision pending if live verification, a tax reconciliation, or a provider check is unresolved.
