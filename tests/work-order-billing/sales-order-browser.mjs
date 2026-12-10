import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile, readdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const { outputFiles: [bundle] } = await build({
  stdin: {
    contents: `
      import { createRoot } from 'react-dom/client';
      import { CreateSOInvoiceModal } from './src/components/Sales/CreateSOInvoiceModal';
      const prior = Number(new URLSearchParams(location.search).get('prior'));
      const order = { id: 'order', order_number: 'SO-1', organization_id: 'org', contact_id: 'contact',
        contact: { id: 'contact', tax_rate: 0.15 },
        proposal: { id: 'approved', tax_rate: 0.0935, tax_amount: 70.13, tax_environment: 'commercial',
          tax_project_type: 'general_installation_repair', jobsite_state: 'MO', jobsite_zip: '63101' } };
      createRoot(document.getElementById('root')).render(
        <CreateSOInvoiceModal order={order} originalTotal={1000} changeOrders={[]}
          totalInvoiced={prior} remainingToInvoice={1000-prior} preSelectedIds={['contract']}
          billingScheduleAmount={250} onSuccess={id => { window.invoiceId = id; }} onClose={() => {}} />
      );`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  format: 'iife',
  jsx: 'automatic',
  define: { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('http://sales-order.test') },
  plugins: [{
    name: 'sales-order-fixtures',
    setup(builder) {
      builder.onResolve({ filter: /^(\.\.\/\.\.\/)?(lib\/(supabase|customerZip|dealerTax|feedback)|contexts\/AuthContext)$|^\.\/supabase$/ },
        ({ path }) => ({ path, namespace: 'mock' }));
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
        contents: path.endsWith('supabase') ? `
          export const supabase = {
            auth: { getUser: async () => ({ data: { user: { id: 'user' } } }) },
            from(table) {
              if (!['tax_classifications', 'proposal_line_items'].includes(table)) throw Error('Unexpected query: ' + table);
              return { select: () => table === 'tax_classifications'
                ? Promise.resolve({ data: [] })
                : { eq: async () => ({ data: [{ item_type: 'material', line_total: 1000 }] }) } };
            },
            async rpc(name, args) {
              if (name === 'allocate_billing_amount') {
                return { data: { allocations: [{ classification_code: 'material', allocated_amount: args.p_amount_to_bill }] } };
              }
              if (name !== 'create_sales_order_invoice_atomic') throw Error('Unexpected RPC: ' + name);
              window.createdInvoice = args;
              return { data: 'invoice' };
            }
          };`
          : path.endsWith('AuthContext') ? "export const useAuth = () => ({ profile: { organization_id: 'org' } });"
          : path.endsWith('customerZip') ? 'export const confirmCustomerInformation = async () => true;'
          : path.endsWith('dealerTax') ? "export const useDealerTaxFallback = () => null; export const missingDealerTaxRate = 'Rate unavailable';"
          : 'export const notify = () => {};',
      }));
    },
  }],
});

const stylesheet = (await readdir('dist/assets')).find(name => /^index-.*\.css$/.test(name));
const css = await readFile(`dist/assets/${stylesheet}`, 'utf8');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
try {
  for (const [prior, expectedTax, width] of [[0, 17.53, 390], [250, 17.54, 820], [750, 17.53, 1280]]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    await page.route('http://sales-order.test/**', route => route.fulfill({
      contentType: 'text/html',
      body: '<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>',
    }));
    await page.goto(`http://sales-order.test/?prior=${prior}`);
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: bundle.text });
    await page.getByRole('button', { name: 'How sales tax is calculated' }).click();
    await page.getByText('Approved proposal', { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.getByRole('button', { name: 'Create Invoice', exact: true }).click();
    await page.waitForFunction(() => window.invoiceId === 'invoice');
    const payload = await page.evaluate(() => window.createdInvoice);
    assert.equal(payload.p_invoice.tax_amount, expectedTax);
    assert.equal(payload.p_invoice.total, 250);
    assert.equal(payload.p_invoice.tax_rate, 0.0935);
    assert.equal(payload.p_invoice.tax_environment, 'commercial');
    assert.equal(payload.p_invoice.jobsite_zip, '63101');
    assert.equal(payload.p_line_items[0].tax_amount, expectedTax);
    await page.close();
  }
  console.log('First and later Sales Order draws create directly with approved settings and reconciled line tax.');
} finally {
  await browser.close();
}
