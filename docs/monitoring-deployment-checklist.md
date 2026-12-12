# Monitoring release acceptance — #2038

This is a deployment gate, not a feature or a new onboarding requirement. Contract creation/prefill, customer completion, employee-assisted manual entry, existing subscription and billing flows are unchanged.

## Before publishing the monitoring frontend

1. Compare the target's migration ledger and actual schema with `supabase/tests/monitoring_deployment_readiness.sql` (read-only). Every **monitoring release** item must be PRESENT. Run the review on the intended Supabase project; a merged pull request or ledger entry alone is not proof of deployed functionality.
2. Verify a restorable backup, approved release window, migration dependencies and source parity. Apply missing migrations through the controlled pipeline in chronological order; do not reset the database, blindly replay already-applied migrations, or directly alter migration history. Re-run the gate and inspect function privileges, RLS, and the final function revisions.
3. In an isolated test environment, exercise admin and authorized employee access, unauthorized and cross-organization denial; test existing customer and employee-assisted onboarding; monitoring details must come from the agreement/onboarding records. Verify Account Stats, provider reconciliation, contact summary and unified balance, Recurring dashboard, rate review (draft only), retention, costs, documentation, and acquisition review/export. Test real zero versus unavailable rates, applied-rate history, >1,000 agreements, and the existing signed agreement remaining immutable.
4. Confirm financial totals agree across the reporting surfaces, which are not cash-collection totals. No customer communications, payment attempts, live accounting exports, or production test records as part of this check.
5. After approval, publish the frontend and re-run read-only smoke checks; record evidence and any failure before calling the monitoring release complete.

## Separate gate: automatic rate application — not enabled

The private rate application routine is intentionally not called by the invoice generator. The **automatic rate application** rows in the readiness query are diagnostic prerequisites, not permission to start billing; source inspection and isolated transactional tests are also required.

A read-only hosted inspection on December 12, 2026 found the installed `public.generate_recurring_invoices()` used `v_sub.billing_amount`, day intervals, and direct invoice inserts, without calendar cadence, subscription row locks, a rate application hook or `recurring_invoices` period tracking. The checked-in July rewrite uses `custom_amount` and tracking instead. The calendar migration `20261209224000` patches the hosted form, so do not substitute the older checked-in generator wholesale.

Before integration, reconcile the exact installed generator and the separate `security_recurring_billing` worker; establish which path produces each monitoring agreement's invoices and ensure there is no double billing. Preserve annual/legacy scheduling, taxes, discounts, fees, existing invoice history and payment eligibility. Apply approved rates inside the same transaction as invoice and period creation, lock and recheck the subscription, preserve existing period records, and roll back the rate change with any invoice failure. Test monthly/quarterly/annual boundaries, cancellation, notice/prepayment evidence, repeat/concurrent execution, unrelated VIP billing, and a second rate adjustment against an isolated copy. Do not activate automatic adjustments until the integration and its acceptance tests pass and deployment is separately approved.

External central-station import and BILL cutover are separate projects; this release does not initiate collections or alter customer schedules.
