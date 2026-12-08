import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const fixture = `
  const params = new URLSearchParams(location.search);
  export const useAuth = () => ({ profile: { id: 'staff', organization_id: 'dealer' } });
  export const useDepartments = () => ({
    hasModuleAccess: module => !params.has('restricted') && ['contacts', 'leads'].includes(module),
    loading: false,
  });
  export const lookupTaxRateByZip = async () => null;
  export const generateUniqueUsername = async () => 'test-contact';
  export const offlineSupabaseInsert = async (table, row) => {
    window.inserts.push({ table, row });
    await new Promise(resolve => setTimeout(resolve, 100));
    return { data: [{ id: 'new-contact' }], error: null };
  };
  export const supabase = {
    from(table) {
      const filters = {};
      const company = 'Kansas Children’s Discovery Center';
      const records = [
        { id: 'business', organization_id: 'dealer', contact_name: company, company_name: company, contact_type: 'business',
          first_name: 'Jane', last_name: 'Wong', email: 'jane@example.com', title: 'Director' },
        { id: 'person', organization_id: 'dealer', contact_name: 'Dene Mosier', company_name: company, contact_type: 'person',
          first_name: 'Dene', last_name: 'Mosier', email: 'dene@example.com' },
        { id: 'private', organization_id: 'other-dealer', contact_name: 'Private contact', company_name: company,
          contact_type: 'person', email: 'private@other.test' },
      ];
      const rows = () => table === 'profiles' ? [{ id: 'rep', full_name: 'Rep' }]
        : table === 'company_offices' ? [{ id: 'office', office_name: 'Topeka' }]
        : table === 'contacts' ? records.filter(record => (!filters.organization_id || record.organization_id === filters.organization_id) &&
          (!filters.id || record.id === filters.id) && record.id !== filters.excluded &&
          (filters.query?.includes('company_name.') || filters.query?.includes('Mosier') ||
          filters.query?.includes(record.email) || filters.id))
        : table === 'leads' && (filters.id === 'lead' || filters.query?.includes('company_name.'))
          ? [{ id: 'lead', organization_id: 'dealer', contact_name: 'Alice Turner', company_name: company }]
          : [];
      const query = {
        select() { return query; }, order() { return query; }, limit() { return query; }, abortSignal() { return query; },
        or(value) { filters.query = value; return query; },
        eq(key, value) { filters[key] = value; return query; },
        neq(key, value) { filters.excluded = value; return query; },
        single() { return Promise.resolve({ data: null, error: null }); },
        maybeSingle() {
          const data = params.has('deleted') && filters.id === 'business' ? null : rows()[0] ?? null;
          return Promise.resolve({ data, error: null });
        },
        then(resolve) { return Promise.resolve({ data: rows(), error: null }).then(resolve); },
      };
      return query;
    },
  };
`;
const entry = `
  import { useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import { ContactForm } from './src/components/Contacts/ContactForm';
  window.inserts = [];
  function App() {
    const [open, setOpen] = useState(true);
    return open ? <ContactForm onClose={() => setOpen(false)} onSuccess={id => window.created = id}
      onUseExisting={id => window.selected = id} /> : <p>Contact form closed</p>;
  }
  createRoot(document.getElementById('root')).render(<App />);
`;
const result = await build({
  stdin: { contents: entry, resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true,
  format: 'iife',
  jsx: 'automatic',
  outfile: 'app.js',
  write: false,
  plugins: [{
    name: 'contact-fixtures',
    setup(builder) {
      builder.onResolve({ filter: /\/(supabase|AuthContext|DepartmentContext|offlineSupport|taxCalculations|username)$/ },
        () => ({ path: 'fixture', namespace: 'fixture' }));
      builder.onResolve({ filter: /\/(CameraCapture|ocrService|AddressAutocomplete|CompetitorSelector)$/ },
        args => ({ path: args.path.split('/').at(-1), namespace: 'form-ui' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: fixture }));
      builder.onLoad({ filter: /.*/, namespace: 'form-ui' }, ({ path }) => ({
        contents: path === 'AddressAutocomplete' ? 'export const AddressAutocomplete = ({value, onChange}) => <input aria-label="Street address" value={value} onChange={event => onChange(event.target.value)} />;' :
          path === 'ocrService' ? 'export const processBusinessCard = async () => ({});' : 'export const ' + path + ' = () => null;',
        loader: 'jsx',
        resolveDir: process.cwd(),
      }));
    },
  }],
});
const cssName = (await readdir('dist/assets')).find(name => /^index-.*\.css$/.test(name));
const css = await readFile('dist/assets/' + cssName, 'utf8');
const source = result.outputFiles.find(file => file.path.endsWith('app.js')).text;
const server = createServer((req, res) => {
  if (req.url === '/app.js') { res.setHeader('Content-Type', 'text/javascript; charset=utf-8'); res.end(source); return; }
  if (req.url === '/style.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); return; }
  const theme = req.url.includes('dark') ? 'dark' : 'light';
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end('<html class="' + theme + '" data-theme="' + theme + '"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/app.js"></script></html>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined, args: ['--no-sandbox'] });
  const url = 'http://127.0.0.1:' + server.address().port + '/flow';
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  const prepare = async query => {
    await page.goto(url + query);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.getByText('Business', { exact: true }).click();
    await page.getByPlaceholder('Acme Corp').fill('Kansas Children’s Discovery Center');
    await page.getByPlaceholder('John', { exact: true }).fill('Dene’');
    await page.getByPlaceholder('Doe', { exact: true }).fill('Mosier');
    await page.getByPlaceholder('Account Manager').fill('CEO');
    await page.getByText('Notes and tags (optional)').click();
    await page.locator('textarea').first().fill('Preserve these notes.');
  };
  const businessView = () => page.getByRole('listitem').filter({ hasText: 'Jane Wong' }).getByRole('button', { name: 'View existing record' });

  for (const [width, height, theme] of [[390, 844, 'light'], [768, 1024, 'dark'], [1024, 768, 'light'], [1440, 900, 'dark']]) {
    await page.setViewportSize({ width, height });
    await prepare('?' + theme);
    await businessView().click();
    const dialog = page.getByRole('dialog', { name: 'Review existing record' });
    await dialog.getByText('Director', { exact: true }).waitFor();
    assert.equal(await page.getByRole('dialog').count(), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.equal(await page.getByPlaceholder('Account Manager').isVisible(), false);
    assert.equal(page.url(), url + '?' + theme);
    await page.keyboard.press('Escape');
    await businessView().waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent.includes('View existing record'));
    assert.equal(await page.getByPlaceholder('Account Manager').inputValue(), 'CEO');
    assert.equal(await page.locator('textarea').first().inputValue(), 'Preserve these notes.');
    await page.getByRole('listitem').filter({ hasText: 'Alice Turner' }).getByRole('button').click();
    await page.getByRole('dialog', { name: 'Review existing record' }).getByRole('heading', { name: 'Alice Turner', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Return to form' }).click();
    assert.equal(await page.getByText('private@other.test').count(), 0);
  }

  await prepare('?deleted');
  await businessView().click();
  await page.getByRole('alert').filter({ hasText: 'This record is unavailable' }).waitFor();
  await page.getByRole('button', { name: 'Return to form' }).click();
  assert.equal(await page.getByPlaceholder('Account Manager').inputValue(), 'CEO');

  await prepare('?restricted');
  await page.waitForTimeout(600);
  assert.equal(await page.getByText('Similar existing records').count(), 0);

  await prepare('?select');
  await page.getByPlaceholder('john@acme.com').fill('dene@example.com');
  await page.getByRole('listitem').filter({ hasText: 'dene@example.com' }).getByRole('button').click();
  await page.getByRole('button', { name: 'Use existing record' }).click();
  assert.equal(await page.evaluate(() => window.selected), 'person');
  assert.equal(await page.evaluate(() => window.inserts.length), 0);

  await prepare('?continue');
  await businessView().click();
  await page.getByRole('button', { name: 'Add contact to existing business' }).click();
  await page.getByText('Linked to Kansas Children’s Discovery Center.', { exact: false }).waitFor();
  await page.locator('select').filter({ has: page.getByRole('option', { name: 'Topeka' }) }).selectOption('office');
  await page.locator('select').filter({ has: page.getByRole('option', { name: 'Rep', exact: true }) }).selectOption('rep');
  await page.getByRole('button', { name: 'Continue creating contact' }).click();
  await page.getByRole('button', { name: 'Create Contact', exact: true }).evaluate(button => { button.click(); button.click(); });
  await page.waitForFunction(() => window.created === 'new-contact');
  const writes = await page.evaluate(() => window.inserts);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].row.business_contact_id, 'business');
  assert.equal(writes[0].row.title, 'CEO');
  assert.equal(writes[0].row.zip_code, null);
  assert.deepEqual(errors, []);
  console.log('Duplicate record review passed on desktop, iPad portrait and landscape, and iPhone viewports in both themes');
} finally {
  await browser?.close();
  server.close();
}
