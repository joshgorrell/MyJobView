import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { build } from 'esbuild';

const paymentMigration = readFileSync('supabase/migrations/20261016145000_separate_payment_convenience_fee.sql','utf8');
const commissionMigration = readFileSync('supabase/migrations/20261016150000_commission_exclude_tax_card_fees.sql','utf8');
const form = readFileSync('src/components/Invoices/RecordPaymentModal.tsx','utf8');

const { outputFiles } = await build({entryPoints:['src/lib/bulkPaymentFeeAllocation.ts'],bundle:true,format:'esm',write:false});
const { buildBulkPaymentRows } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

test('recorded payment preserves gross charge and separately records fee',()=>{
  assert.match(form,/buildBulkPaymentRows\(/);
  const [row] = buildBulkPaymentRows(['invoice'],[10000],325,{
    organizationId:'dealer',paymentDate:'2026-12-03',paymentMethod:'credit_card',
    referenceNumber:null,notes:null,paymentProcessor:null,
  });
  assert.equal(row.amount,103.25);
  assert.equal(row.convenience_fee_amount,3.25);
  assert.equal(row.amount-row.convenience_fee_amount,100);
});
test('invoice status uses payment principal rather than gross charge',()=>{
  assert.match(paymentMigration,/SUM\(amount - convenience_fee_amount\)/i);
  assert.match(paymentMigration,/convenience_fee_amount >= 0 AND convenience_fee_amount <= amount/);
});
test('commission basis uses subtotal and excludes structured fees',()=>{
  assert.match(commissionMigration,/p_invoice\.subtotal - v_fee/);
  assert.match(commissionMigration,/credit_card_fee_amount/);
  assert.match(commissionMigration,/v_basis_amount := public\.commissionable_invoice_amount\(NEW\)/);
});
test('fee must not be subtracted from invoice basis twice',()=>{
  assert.doesNotMatch(commissionMigration,/payments\.convenience_fee_amount/);
});
