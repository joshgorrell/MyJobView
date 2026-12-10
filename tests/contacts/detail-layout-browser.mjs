import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const fixture = `
export const profile = { id: 'staff', organization_id: 'org', role: 'admin', can_send_portal_invites: true };
export const useAuth = () => ({ profile, loading: false });
export const contact = {
  id: 'customer', organization_id: 'org', full_name: 'John Candy', contact_name: 'John Candy',
  title: 'Babysitter', company_name: 'Candy Inc', username: 'johncandy', contact_type: 'person',
  email: 'john@example.test', phone: '785-555-0100', street_address: '123 Main Street',
  city: 'Topeka', state: 'KS', zip_code: '66606', created_at: '2026-12-01T12:00:00Z',
  business_phone: '785-555-0101', default_payment_terms: 'Net 10', tax_rate: 0.0935,
  portal_access_enabled: true, notes: 'Customer prefers afternoon appointments.',
};
const rows = {
  proposals: [{ id: 'proposal', proposal_number: 'P-1', status: 'designing', total: 300, created_at: '2026-12-01T12:00:00Z' }],
  sales_orders: [{ id: 'order', order_number: 'SO-1', status: 'completed', contract_total: 400, created_at: '2026-12-01T12:00:00Z' }],
  work_orders: [{ id: 'work', work_order_number: 'WO-1', type: 'service', status: 'complete', notes: 'Work order visit recap.', created_at: '2026-12-01T12:00:00Z' }],
  invoices: [{ id:'invoice', invoice_number:'INV-1', status:'paid', total:100, created_at:'2026-12-01T12:00:00Z' }],
  payments: [{ id:'payment', invoice_id:'invoice', amount:100, payment_date:'2026-12-02', payment_method:'Card' }],
  customer_locations: [{ id:'site', name:'Warehouse', street_address:'500 Warehouse St', city:'Topeka', state:'KS', zip_code:'66606' }],
  projects: [{ id: 'project', name: 'Home AV', status: 'active', created_at: '2026-12-01T12:00:00Z' }],
};
export const supabase = {
  from(table) {
    const equals = {};
    const nullFields = new Set();
    let single = false;
    const result = () => {
      if (table === 'time_entries') {
        const scoped = equals.organization_id === 'org';
        const direct = scoped && equals.contact_id === 'customer';
        const legacy = scoped && nullFields.has('contact_id') && equals['work_orders.contact_id'] === 'customer';
        return { data: direct || legacy ? [{
          id: direct ? 'time' : 'legacy-time', notes: direct ? 'Current clock-out note.' : 'Older work-order clock-out note.',
          clock_out: '2026-12-02T12:00:00Z', work_order_id: 'work', technician: {full_name: 'Tech'},
        }] : [], error: null };
      }
      return { data: single ? null : rows[table] ?? [], error: null };
    };
    const query = new Proxy({}, { get(_, method) {
      if (method === 'then') return (resolve, reject) => Promise.resolve(result()).then(resolve, reject);
      if (method === 'eq') return (field, value) => { equals[field] = value; return query; };
      if (method === 'is') return field => { nullFields.add(field); return query; };
      if (method === 'single' || method === 'maybeSingle') return () => { single = true; return query; };
      return () => query;
    } });
    return query;
  },
  rpc: async () => ({ data: null, error: null }),
};
`;

const entry = `
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ContactDetail } from './src/components/Contacts/ContactDetail';
import { readContactHistoryFilter } from './src/lib/contactHistoryFilters';
import { contact } from 'contact-fixture';
function App() {
  const [closed, setClosed] = useState(false);
  return <div className="theme-workspace flex h-dvh flex-col bg-workspace">
    <div className="h-28 shrink-0">Workspace navigation</div>
    <main className="min-h-0 flex-1 overflow-y-auto px-2 py-2 sm:px-4 sm:py-4">
      {closed ? 'Contacts list' : <ContactDetail contact={contact} initialHistoryFilter={readContactHistoryFilter(new URLSearchParams(location.search))}
        onBack={() => setClosed(true)} onConverted={() => setClosed(true)}
        onNavigateToProposal={id => { window.openedProposal = id; }} />}
    </main>
  </div>;
}
createRoot(document.getElementById('root')).render(<App />);
`;

const result = await build({
  stdin: { contents: entry, resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, format: 'iife', jsx: 'automatic',
  loader: { '.css': 'empty' },
  define: { 'import.meta.env': '{}' },
  plugins: [{
    name: 'contact-fixture',
    setup(builder) {
      builder.onResolve({ filter: /contact-fixture$|\/supabase$|\/AuthContext$/ }, () => ({ path: 'fixture', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: fixture }));
    },
  }],
});
const cssFile = (await readdir('dist/assets')).find(file => /^index-.*\.css$/.test(file));
const css = await readFile('dist/assets/' + cssFile);
const server = createServer((req, res) => {
  if (req.url === '/app.js') {
    res.setHeader('Content-Type', 'text/javascript');
    res.end(result.outputFiles[0].text);
  } else if (req.url === '/style.css') {
    res.setHeader('Content-Type', 'text/css');
    res.end(css);
  } else {
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/app.js"></script>');
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  for (const width of [390, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: width >= 1024 ? 600 : 720 });
    await page.goto(url);
    await page.getByRole('heading', { name: 'John Candy' }).waitFor();
    assert.equal(await page.getByText('Portal Access Active').count(), 0);
    assert.ok(await page.getByRole('button', { name: 'Portal', exact: true }).isVisible());
    assert.ok(await page.getByRole('combobox', { name: 'Quick Actions' }).isVisible());
    assert.ok(await page.getByRole('button', { name: 'Back to Contacts' }).isVisible());
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    const sectionNav = page.getByRole('group', { name: 'Contact sections' });
    assert.equal(await sectionNav.evaluate(el => new Set([...el.children].map(tab => tab.getBoundingClientRect().top)).size), 1);
    const overview = sectionNav.getByRole('button', { name: 'Overview', exact: true });
    assert.equal(await overview.getAttribute('aria-pressed'), 'true');
    assert.ok(await page.getByRole('heading', {name:'Customer Details', exact:true}).isVisible());
    assert.ok(await page.getByRole('heading', {name:'Addresses', exact:true}).isVisible());
    const email = page.getByRole('link', { name: 'john@example.test', exact: true });
    assert.ok(await email.evaluate(link => {
      const value = link.getBoundingClientRect();
      const label = link.closest('dd').previousElementSibling.getBoundingClientRect();
      return label.right <= value.left && label.top < value.bottom && value.top < label.bottom;
    }), 'Email label and value share a row');
    if (width >= 1024) assert.equal(await page.locator('main').evaluate(el => el.scrollHeight > el.clientHeight), false, `Overview should fit at ${width}px`);
  }
  const shortcuts = page.getByRole('group', { name: 'Contact sections' });
  await page.getByRole('link', {name:/500 Warehouse St/}).waitFor();
  await shortcuts.getByRole('button', {name:'Payments 1', exact:true}).click();
  assert.equal(await page.getByRole('link', {name:'Invoice #INV-1'}).getAttribute('href'), '/invoices?id=invoice');
  await shortcuts.getByRole('button', {name:'Invoices 1', exact:true}).click();
  await page.getByRole('link', {name:/Invoice INV-1/}).waitFor();
  const workOrders = shortcuts.getByRole('button', {name:'Work Orders 1',exact:true});
  await workOrders.click();
  const workHistory = page.getByRole('region', {name:'Work order history'});
  await workHistory.getByRole('button', {name:'Completed 1',exact:true}).click();
  assert.ok(await workHistory.getByRole('link', {name:/WO-1/}).isVisible());
  await workHistory.getByRole('searchbox').fill('unknown');
  assert.ok(await workHistory.getByText('No work orders match.').isVisible());
  await shortcuts.getByRole('button', {name:'Portal',exact:true}).click();
  assert.ok(await page.getByRole('switch', {name:'Portal access'}).isChecked());
  const portalActions = page.getByRole('group', {name:'Portal actions'});
  assert.equal(await portalActions.evaluate(el => new Set([...el.children].map(button => button.getBoundingClientRect().top)).size), 1);
  await page.evaluate(() => { window.open = (...args) => { window.previewArgs = args; }; });
  await portalActions.getByRole('button', {name:'Open Portal'}).click();
  const previewArgs = await page.evaluate(() => window.previewArgs);
  assert.equal(new URL(previewArgs[0]).searchParams.get('portalPreview'), 'customer');
  assert.equal(previewArgs[1], '_blank');
  await portalActions.getByRole('button', {name:'Send Link'}).click();
  assert.ok(await page.getByText('Send a portal sign-in link to john@example.test?').isVisible());
  await page.getByRole('button', {name:'Cancel',exact:true}).click();
  await portalActions.getByRole('button', {name:'Reset Access'}).click();
  assert.ok(await page.getByText(/Revoke all existing sign-in links/).isVisible());
  await page.getByRole('button', {name:'Cancel',exact:true}).click();
  await shortcuts.getByRole('button', { name: 'Proposals' }).click();
  await page.getByRole('link', { name: /Proposal P-1/ }).click();
  assert.equal(await page.evaluate(() => window.openedProposal), 'proposal');
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await shortcuts.getByRole('button', { name: 'Sales Orders' }).click();
  assert.equal(await page.getByRole('link', { name: /Sales Order SO-1/ }).getAttribute('href'), '/sales-orders?openOrderId=order');
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await shortcuts.getByRole('button', { name: 'Job Notes' }).click();
  for (const note of ['Work order visit recap.', 'Current clock-out note.', 'Older work-order clock-out note.']) {
    assert.ok(await page.getByText(note, { exact: true }).isVisible());
  }
  await page.getByRole('button', { name: 'Back to Contacts' }).click();
  await page.getByText('Contacts list', { exact: true }).waitFor();
  await page.goto(url + '?contactHistory=sales_order');
  await page.getByRole('link', { name: /Sales Order SO-1/ }).waitFor();
  assert.equal(await page.getByRole('link', { name: /Proposal P-1/ }).count(), 0);
  console.log('Contact Overview, single-row navigation, counted work orders, Portal controls and history links pass.');
} finally {
  await browser?.close();
  server.close();
}
