import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const mjvInvoice = '00000000-0000-4000-8000-000000000001';
const nextInvoice = '00000000-0000-4000-8000-000000000002';
const attemptId = '00000000-0000-4000-8000-000000000003';
const fixture = `
const invoice = { id: '${mjvInvoice}', invoice_number: 'Sandbox invoice', status: 'sent', invoice_date: '2026-12-05', amount_due: 10, amount_paid: 0, total: 10 };
const rows = [invoice, { ...invoice, id: '${nextInvoice}', invoice_number: 'Second sandbox invoice', amount_due: 15 },
 { ...invoice, id: 'qbo', invoice_number: 'QuickBooks invoice', amount_due: 20,
  qbo_invoice_id: 'legacy', qbo_payment_url: 'https://payments.example.test/invoice' }];
window.checkoutCalls = [];
window.open = (...args) => {
  if (args[0]) { window.legacyPayment = args; return; }
  return { document: { write: html => { window.printedInvoice = html; }, close() {} }, focus() {}, print() {} };
};
export const supabase = {
  auth: { getUser: async () => ({ data: { user: { id: 'customer' } } }) },
  rpc: async () => ({ data: null }),
  from(table) {
    const values = {
      invoices: rows, invoice_line_items: [], payments: [{ amount: 5, payment_method: 'credit_card',
        payment_date: '2026-12-05', convenience_fee_amount: 0 }], profiles: { contact_id: 'contact' }, company_settings: {}, recurring_subscriptions: [] };
    const query = new Proxy({}, { get(_, key) {
      if (key === 'then') return (resolve, reject) => Promise.resolve({ data: values[table] ?? [], count: values[table]?.length }).then(resolve, reject);
      return () => query;
    } });
    return query;
  },
  functions: {
    async invoke(name, { body }) {
      window.checkoutCalls.push({ name, body });
      if (name === 'security-mjvpay-sandbox-enrollment') {
        if (body.contractId !== '${mjvInvoice}') throw Error('Unexpected agreement scope');
        if (body.action === 'status') return { data: { methods: ['card', 'ach'] } };
        if (body.action === 'prepare') return { data: {
          clientSecret: 'seti_fixture_secret_setup', setupIntentId: 'seti_fixture', customerId: 'cus_fixture',
          connectedAccountId: 'acct_fixture', publishableKey: 'pk_test_fixture',
        } };
        if (body.action === 'verify') return { data: { verified: true } };
      }
      if (name === 'mjv-pay-recurring-enrollment') {
        if (body.action === 'status') return { data: { canEnroll: true, canEnrollAch: true, authorizations: [] } };
        if (body.action === 'prepare') return { data: {
          clientSecret: 'seti_fixture_secret_setup', setupIntentId: 'seti_fixture', customerId: 'cus_fixture',
          connectedAccountId: 'acct_fixture', publishableKey: 'pk_test_fixture',
        } };
        if (body.action === 'enroll') {
          if (!window.verifiedOnce) { window.verifiedOnce = true; return { error: { message: 'Retry recording' } }; }
          return { data: { authorizationId: 'fake-authorization',
            bank: body.paymentType === 'ach' ? { name: 'Fixture Bank', last4: '1234' } : null } };
        }
        if (body.action === 'revoke') return { data: { revoked: true } };
      }
      if (body.action === 'status') {
        if (body.invoiceId !== '${mjvInvoice}' || body.attemptId !== '${attemptId}') throw Error('Unexpected receipt scope');
        if (!window.checkedPayment) {
          window.checkedPayment = true;
          return { data: { status: 'payment_pending' } };
        }
        Object.assign(invoice, { amount_due: 5, amount_paid: 5, status: 'partial' });
        return { data: { status: 'payment_confirmed' } };
      }
      if (body.action === 'quote') return { data: { amountCents: 1234, currency: 'usd', methods: ['card', 'ach'] } };
      if (!window.checkedOut) {
        window.checkedOut = true;
        return { error: { message: 'Quote changed' } };
      }
      return { data: { url: 'https://checkout.stripe.com/c/pay/fixture', attemptId: '${attemptId}' } };
    }
  }
};
`;

const { outputFiles: [bundle] } = await build({
  stdin: {
    contents: `
      import { createRoot } from 'react-dom/client';
      import { PortalInvoices } from './src/components/Portal/PortalInvoices';
      import { SecurityMjvPaySandboxEnrollment } from './src/components/Finance/SecurityMjvPaySandboxEnrollment';
      createRoot(document.getElementById('root')).render(<><PortalInvoices isEmbedded /><SecurityMjvPaySandboxEnrollment contractId="${mjvInvoice}" /></>);
    `,
    resolveDir: process.cwd(), loader: 'tsx',
  },
  bundle: true, write: false, format: 'iife', jsx: 'automatic',
  define: { 'import.meta.env.VITE_MJV_PAY_PORTAL_SANDBOX': '"true"' },
  plugins: [{
    name: 'portal-fixtures',
    setup(builder) {
      builder.onResolve({ filter: /lib\/supabase$/ }, () => ({ path: 'supabase', namespace: 'fixture' }));
      builder.onLoad({ filter: /^supabase$/, namespace: 'fixture' }, () => ({ contents: fixture }));
      builder.onResolve({ filter: /^@stripe\/stripe-js\/pure$/ }, () => ({ path: 'stripe', namespace: 'fixture' }));
      builder.onLoad({ filter: /^stripe$/, namespace: 'fixture' }, () => ({ contents: `
        export async function loadStripe(key, options) {
          window.stripeSetup = { key, options, confirms: 0 };
          return {
            elements: () => ({ create: type => ({ mount(host) { host.textContent = type === 'payment' ? 'Mock bank element' : 'Mock card element'; }, unmount() {}, destroy() {} }) }),
            async confirmSetup(options) {
              if (options.redirect !== 'if_required') throw Error('Unexpected Stripe redirect mode');
              window.stripeSetup.confirms++;
              return { setupIntent: { id: 'seti_fixture', status: 'succeeded' } };
            },
            async confirmCardSetup() {
              window.stripeSetup.confirms++;
              return { setupIntent: { id: 'seti_fixture', status: 'succeeded' } };
            }
          };
        }
      ` }));
      builder.onResolve({ filter: /InvoiceDetailModal$/ }, () => ({ path: 'detail', namespace: 'fixture' }));
      builder.onLoad({ filter: /^detail$/, namespace: 'fixture' }, () => ({ contents: 'export const InvoiceDetailModal = () => null;' }));
    },
  }],
});
const browser = await chromium.launch({
  headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
  args: ['--no-sandbox'],
});
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('https://portal.example.test/**', route => {
    if (route.request().url().endsWith('/app.js')) {
      return route.fulfill({ contentType: 'text/javascript', body: bundle.text });
    }
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script src="/app.js"></script>' });
  });
  await page.route('https://checkout.stripe.com/**', route => route.fulfill({ body: 'Mock Stripe checkout' }));
  await page.goto('https://portal.example.test/?mjvPayCheckout=returned');
  await page.getByRole('status').filter({ hasText: 'balance will update' }).waitFor();

  await page.getByRole('button', { name: 'Pay $20.00', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.checkoutCalls.filter(call => call.name === 'mjv-pay-invoice-checkout')), []);
  assert.equal(await page.evaluate(() => window.legacyPayment[0]), 'https://payments.example.test/invoice');

  await page.getByRole('checkbox', { name: 'Select invoice QuickBooks invoice', exact: true }).check();
  await page.getByRole('button', { name: 'Pay 1 · $20.00' }).click();
  const hostedLink = page.getByRole('link', { name: 'Pay QuickBooks invoice in QuickBooks' });
  assert.equal(await hostedLink.getAttribute('href'), 'https://payments.example.test/invoice');
  assert.equal(await hostedLink.getAttribute('target'), '_blank');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Clear (1)' }).click();

  const recurring = page.getByRole('region', { name: 'MJV Pay recurring payments (sandbox)' });
  await recurring.getByRole('textbox', { name: 'Maximum per recurring invoice (USD)' }).fill('12.34');
  assert.equal(await recurring.getByRole('button', { name: 'Enter test card' }).isEnabled(), false);
  await recurring.getByRole('checkbox').check();
  await recurring.getByRole('button', { name: 'Enter test card' }).click();
  await recurring.getByText('Mock card element').waitFor();
  await recurring.getByRole('button', { name: 'Save recurring authorization' }).click();
  await recurring.getByRole('alert').waitFor();
  await recurring.getByRole('button', { name: 'Save recurring authorization' }).click();
  await recurring.getByText('Sandbox recurring payment authorization saved.').waitFor();
  assert.deepEqual(await page.evaluate(() => window.stripeSetup),
    { key: 'pk_test_fixture', options: { stripeAccount: 'acct_fixture' }, confirms: 1 });
  const consentCalls = await page.evaluate(() => window.checkoutCalls.filter(call =>
    call.name === 'mjv-pay-recurring-enrollment' && ['prepare', 'enroll'].includes(call.body.action)).map(call => call.body));
  assert.equal(consentCalls.length, 3);
  assert.ok(consentCalls.every(call => call.accepted && call.maxAmountCents === 1234 && call.requestId === consentCalls[0].requestId));
  await recurring.getByRole('button', { name: 'Revoke authorization' }).click();
  await recurring.getByText('Sandbox recurring payment authorization revoked.').waitFor();
  assert.equal(await recurring.getByRole('button', { name: 'Revoke authorization' }).count(), 0);

  await recurring.getByRole('textbox', { name: 'Maximum per recurring invoice (USD)' }).fill('18.00');
  await recurring.getByRole('checkbox').check();
  await recurring.getByRole('combobox', { name: 'Payment method' }).selectOption('ach');
  assert.equal(await recurring.getByRole('button', { name: 'Enter test bank account' }).isEnabled(), false);
  await recurring.getByRole('checkbox').check();
  await recurring.getByRole('button', { name: 'Enter test bank account' }).click();
  await recurring.getByText('Mock bank element').waitFor();
  await recurring.getByRole('button', { name: 'Save recurring authorization' }).click();
  await recurring.getByText('Fixture Bank •••• 1234').waitFor();
  const bankCalls = await page.evaluate(() => window.checkoutCalls.filter(call =>
    call.name === 'mjv-pay-recurring-enrollment' && call.body.paymentType === 'ach').map(call => call.body));
  assert.deepEqual(bankCalls.map(call => call.action), ['prepare', 'enroll']);
  assert.ok(bankCalls.every(call => call.accepted && call.maxAmountCents === 1800 && call.requestId === bankCalls[0].requestId));

  await page.getByRole('button', { name: 'Test MJVPay enrollment' }).click();
  await page.getByRole('combobox', { name: 'Test payment method' }).selectOption('ach');
  await page.getByRole('button', { name: 'Open Stripe sandbox' }).click();
  await page.getByLabel('Stripe sandbox payment details').getByText('Mock bank element').waitFor();
  await page.getByRole('button', { name: 'Verify test payment method' }).click();
  await page.getByRole('status').filter({ hasText: 'Stripe sandbox enrollment verified for this draft.' }).waitFor();
  const testActions = await page.evaluate(() => window.checkoutCalls.filter(call => call.name === 'security-mjvpay-sandbox-enrollment').map(call => call.body));
  assert.deepEqual(testActions.map(action => action.action), ['status','prepare','verify']);
  assert.ok(testActions.every(action => action.contractId === mjvInvoice));
  assert.equal(testActions[1].requestId,testActions[2].requestId);
  assert.equal(testActions[2].paymentType,'ach');
  await page.getByRole('button', { name: 'Close MJVPay sandbox test' }).click();

  await page.getByRole('checkbox', { name: 'Select invoice Sandbox invoice', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Select invoice Second sandbox invoice', exact: true }).check();
  await page.getByRole('button', { name: 'Pay 2 · $25.00' }).click();
  await page.getByRole('button', { name: 'Continue to first invoice' }).click();
  const dialog = page.getByRole('dialog', { name: 'MJV Pay sandbox checkout' });
  await dialog.getByText('Balance due $12.34', { exact: true }).waitFor();
  const amount = dialog.getByRole('textbox', { name: 'Payment amount (USD)' });
  await amount.fill('12.35');
  assert.equal(await dialog.getByRole('button', { name: 'Continue to Stripe' }).isEnabled(), false);
  await amount.fill('5.00');
  await dialog.getByRole('radio', { name: 'Bank account (ACH)' }).check();
  await dialog.getByRole('button', { name: 'Continue to Stripe' }).click();
  await dialog.getByRole('alert').filter({ hasText: 'Refresh the quote' }).waitFor();
  assert.equal(await dialog.getByRole('button', { name: 'Continue to Stripe' }).count(), 0);
  assert.deepEqual(await page.evaluate(() => window.checkoutCalls.at(-1).body),
    { action: 'checkout', invoiceId: mjvInvoice, method: 'ach', amountCents: 500, balanceCents: 1234 });

  await dialog.getByRole('button', { name: 'Refresh quote' }).click();
  await amount.fill('5.00');
  await page.evaluate(() => { window.originalSetItem = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new Error('Storage disabled'); }; });
  await dialog.getByRole('button', { name: 'Continue to Stripe' }).click();
  await dialog.getByRole('alert').filter({ hasText: 'Enable browser session storage' }).waitFor();
  assert.equal(new URL(page.url()).origin, 'https://portal.example.test');
  await page.evaluate(() => { Storage.prototype.setItem = window.originalSetItem; });
  await dialog.getByRole('button', { name: 'Refresh quote' }).click();
  await amount.fill('5.00');
  await dialog.getByRole('button', { name: 'Continue to Stripe' }).click();
  await page.waitForURL('https://checkout.stripe.com/c/pay/fixture');
  await page.goto('https://portal.example.test/portal?tab=invoices&mjvPayCheckout=returned');
  await page.getByRole('status').filter({ hasText: 'balance will update' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Print invoice and payment history' }).count(), 0);
  await page.getByRole('button', { name: 'Check payment status' }).click();
  await page.getByRole('status').filter({ hasText: 'Sandbox payment confirmed' }).waitFor();
  await page.getByRole('button', { name: 'Print invoice and payment history' }).click();
  await page.waitForFunction(() => Boolean(window.printedInvoice));
  const receipt = await page.evaluate(() => window.printedInvoice);
  assert.match(receipt, /Payment History/);
  assert.match(receipt, /credit_card/);
  assert.match(receipt, /5\.00/);
  assert.doesNotMatch(receipt, /Includes fee/);
  await page.getByRole('button', { name: 'Continue to next invoice (1 remaining)' }).click();
  await dialog.getByText('Balance due $12.34', { exact: true }).waitFor();
  await dialog.getByText('Second sandbox invoice', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.checkoutCalls.at(-1).body),
    { action: 'quote', invoiceId: nextInvoice });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
