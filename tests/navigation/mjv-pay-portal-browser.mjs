import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const fixture = `
const invoice = { id: 'mjv', invoice_number: 'Sandbox invoice', status: 'sent', invoice_date: '2026-12-05', amount_due: 10, amount_paid: 0, total: 10 };
const rows = [invoice, { ...invoice, id: 'qbo', invoice_number: 'QuickBooks invoice', amount_due: 20,
  qbo_invoice_id: 'legacy', qbo_payment_url: 'https://payments.example.test/invoice' }];
window.checkoutCalls = [];
window.open = (...args) => { window.legacyPayment = args; };
export const supabase = {
  auth: { getUser: async () => ({ data: { user: { id: 'customer' } } }) },
  rpc: async () => ({ data: null }),
  from(table) {
    const values = { invoices: rows, profiles: { contact_id: 'contact' }, company_settings: {}, recurring_subscriptions: [] };
    const query = new Proxy({}, { get(_, key) {
      if (key === 'then') return (resolve, reject) => Promise.resolve({ data: values[table] ?? [] }).then(resolve, reject);
      return () => query;
    } });
    return query;
  },
  functions: {
    async invoke(name, { body }) {
      window.checkoutCalls.push({ name, body });
      if (name === 'mjv-pay-recurring-enrollment') {
        if (body.action === 'status') return { data: { canEnroll: true, authorizations: [] } };
        if (body.action === 'prepare') return { data: {
          clientSecret: 'seti_fixture_secret_setup', setupIntentId: 'seti_fixture', customerId: 'cus_fixture',
          connectedAccountId: 'acct_fixture', publishableKey: 'pk_test_fixture',
        } };
        if (body.action === 'enroll') {
          if (!window.verifiedOnce) { window.verifiedOnce = true; return { error: { message: 'Retry recording' } }; }
          return { data: { authorizationId: 'fake-authorization' } };
        }
        if (body.action === 'revoke') return { data: { revoked: true } };
      }
      if (body.action === 'quote') return { data: { amountCents: 1234, currency: 'usd', methods: ['card', 'ach'] } };
      if (!window.checkedOut) {
        window.checkedOut = true;
        return { error: { message: 'Quote changed' } };
      }
      return { data: { url: 'https://checkout.stripe.com/c/pay/fixture' } };
    }
  }
};
`;

const { outputFiles: [bundle] } = await build({
  stdin: {
    contents: `
      import { createRoot } from 'react-dom/client';
      import { PortalInvoices } from './src/components/Portal/PortalInvoices';
      createRoot(document.getElementById('root')).render(<PortalInvoices isEmbedded />);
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
            elements: () => ({ create: () => ({ mount(host) { host.textContent = 'Mock card element'; }, unmount() {} }) }),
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

  const recurring = page.getByRole('region', { name: 'MJV Pay recurring cards (sandbox)' });
  await recurring.getByRole('textbox', { name: 'Maximum per recurring invoice (USD)' }).fill('12.34');
  assert.equal(await recurring.getByRole('button', { name: 'Enter test card' }).isEnabled(), false);
  await recurring.getByRole('checkbox').check();
  await recurring.getByRole('button', { name: 'Enter test card' }).click();
  await recurring.getByText('Mock card element').waitFor();
  await recurring.getByRole('button', { name: 'Save recurring authorization' }).click();
  await recurring.getByRole('alert').waitFor();
  await recurring.getByRole('button', { name: 'Save recurring authorization' }).click();
  await recurring.getByText('Sandbox recurring card authorization saved.').waitFor();
  assert.deepEqual(await page.evaluate(() => window.stripeSetup),
    { key: 'pk_test_fixture', options: { stripeAccount: 'acct_fixture' }, confirms: 1 });
  const consentCalls = await page.evaluate(() => window.checkoutCalls.filter(call =>
    call.name === 'mjv-pay-recurring-enrollment' && ['prepare', 'enroll'].includes(call.body.action)).map(call => call.body));
  assert.equal(consentCalls.length, 3);
  assert.ok(consentCalls.every(call => call.accepted && call.maxAmountCents === 1234 && call.requestId === consentCalls[0].requestId));
  await recurring.getByRole('button', { name: 'Revoke authorization' }).click();
  await recurring.getByText('Sandbox recurring card authorization revoked.').waitFor();
  assert.equal(await recurring.getByRole('button', { name: 'Revoke authorization' }).count(), 0);

  await page.getByRole('button', { name: 'Pay $10.00', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'MJV Pay sandbox checkout' });
  await dialog.getByText('Pay $12.34', { exact: true }).waitFor();
  await dialog.getByRole('radio', { name: 'Bank account (ACH)' }).check();
  await dialog.getByRole('button', { name: 'Continue to Stripe' }).click();
  await dialog.getByRole('alert').filter({ hasText: 'Refresh the quote' }).waitFor();
  assert.equal(await dialog.getByRole('button', { name: 'Continue to Stripe' }).count(), 0);
  assert.deepEqual(await page.evaluate(() => window.checkoutCalls.at(-1).body),
    { action: 'checkout', invoiceId: 'mjv', method: 'ach', amountCents: 1234 });

  await dialog.getByRole('button', { name: 'Refresh quote' }).click();
  await dialog.getByRole('button', { name: 'Continue to Stripe' }).click();
  await page.waitForURL('https://checkout.stripe.com/c/pay/fixture');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
