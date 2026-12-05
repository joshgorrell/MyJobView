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
  assert.deepEqual(await page.evaluate(() => window.checkoutCalls), []);
  assert.equal(await page.evaluate(() => window.legacyPayment[0]), 'https://payments.example.test/invoice');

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
