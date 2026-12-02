# Compensation accrual audit — #1482

Read-only database catalog inspection, 2026-12-02. No production changes.

## Verified trigger attachments
- invoices AFTER INSERT: trigger_create_commission_records → public.create_commission_records_for_invoice()
- invoices AFTER UPDATE of amount_paid or total (WHEN distinct): trigger_update_commission_on_invoice_update → private.security_invoice_commission_update()
- payments AFTER INSERT/UPDATE/DELETE: trigger_update_commission_on_payment → public.update_commission_on_payment()

## Verified risks
Both update functions recompute amount_earned from total_potential_commission times collection ratio and overwrite status for every matching invoice record, including paid records. Neither clamps the lower bound. Neither distinguishes approved or paid obligations from new accruals. Payment UPDATE only looks at NEW.invoice_id, so reassignment does not explicitly reconcile OLD.invoice_id. Zero/negative invoice totals return without reconciliation.

Invoice creation only handles project invoices, selects company_commission_settings LIMIT 1 without tenant predicate, attributes sales to sales_orders.created_by, and creates PM commission using assigned_pm. The PM inequality against a null sales rep evaluates unknown. It calls commissionable_invoice_amount(NEW) and get_effective_commission_rate. These findings do not establish all application-side service/retail creation paths.

## Required repair sequence
1. Verify commission_records, invoices, payments, profiles, project and sales order organization columns, approval status values, payout ledger and constraints; inspect application-side creation paths.
2. Build one tenant-scoped reconciliation path used by both update triggers. Preserve approved/paid obligations and route differences to explicit adjustment review rather than silently changing historical amounts. Test partial payment, duplicate invocation, refund, zero total and invoice reassignment.
3. Gate new record creation on current dealer program settings, preserving unconfigured dealer behavior until migration is validated. Do not gate reconciliation of existing obligations on current enablement.
4. Replace singleton rate lookup and verify canonical salesperson/designer assignments. No invented designer payout timing or PM policy.
5. Verify standalone service and retail creation, contract earnings, and payroll separately.
6. Run database regression tests and staging validation before deployment.

The catalog evidence confirms attached triggers, not the full application event graph. No live migration or financial change authorized by this audit.
