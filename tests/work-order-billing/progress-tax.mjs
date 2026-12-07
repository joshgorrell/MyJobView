import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const { outputFiles: [bundle] } = await build({
  entryPoints: ['src/lib/progressBillingTax.ts'],
  bundle: true,
  format: 'esm',
  write: false,
});
const { prorateBillingTax } = await import(`data:text/javascript;base64,${Buffer.from(bundle.text).toString('base64')}`);

function invoiceTax(draws, approvedTotal, approvedTax) {
  let billed = 0;
  return draws.map(amount => {
    const tax = prorateBillingTax(amount, billed, approvedTotal, approvedTax);
    billed += amount;
    return tax;
  });
}

assert.deepEqual(invoiceTax([10, 10, 10], 30, 0.01), [0, 0.01, 0]);
assert.deepEqual(invoiceTax([250, 250, 500], 1000, 70.13), [17.53, 17.54, 35.06]);
assert.deepEqual(invoiceTax([25, 75], 100, 0), [0, 0]);
assert.deepEqual(invoiceTax([100, 118.7], 218.7, 18.7), [8.55, 10.15]);
assert.deepEqual(invoiceTax([-100, -118.7], -218.7, 18.7), [-8.55, -10.15]);

for (const file of ['CreateSOInvoiceModal', 'CreateInvoiceFromCOModal']) {
  const source = await readFile(`src/components/Sales/${file}.tsx`, 'utf8');
  assert.doesNotMatch(source, /count:\s*'exact'|Confirm Tax Settings|\.from\('proposals'\)\.update/);
  assert.match(source, /onClick=\{handleSubmit\}/);
}

const invoiceDetail = await readFile('src/components/Invoices/InvoiceDetailModal.tsx', 'utf8');
assert.match(invoiceDetail, /verifyAndSubmitInvoice\(invoice\.id, invoice\.sales_order_id \? invoice\.tax_amount : undefined\)/);
const breakdown = invoiceDetail.slice(invoiceDetail.indexOf('function TaxBreakdownPanel'), invoiceDetail.indexOf('function buildBillingProgressHTML'));
assert.doesNotMatch(breakdown, /getTaxApplicability|contacts\?\./);
assert.match(breakdown, /invoice\.tax_amount/);
console.log('Approved tax proration, credit rounding, direct Sales Order creation and saved invoice detail checks passed.');
