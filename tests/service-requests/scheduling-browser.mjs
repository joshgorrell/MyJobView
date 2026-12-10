import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const dir = await mkdtemp(join(tmpdir(), 'service-scheduling-'));
const fixture = `
export const useAuth = () => ({ profile: { id: 'dispatcher', organization_id: 'org', primary_office_id: 'topeka' }, hasModuleAccess: () => true });
const records = {
  organizations: [{ id: 'org', timezone: 'America/Chicago' }],
  profiles: [
    { id: 'a', full_name: 'Justin Wright', organization_id: 'org', is_active: true, is_technician: true, primary_office_id: 'topeka' },
    { id: 'b', full_name: 'Logan Smith', organization_id: 'org', is_active: true, is_technician: true, primary_office_id: 'manhattan' },
  ],
  company_offices: [
    { id: 'topeka', office_name: 'Topeka', organization_id: 'org', is_active: true, is_headquarters: true },
    { id: 'manhattan', office_name: 'Manhattan', organization_id: 'org', is_active: true, dispatch_opens_at: '09:15', dispatch_closes_at: '16:15' },
  ],
  contacts: [{ id: 'customer', full_name: 'Morgan Parker', street_address: '123 Main', city: 'Topeka', state: 'KS', zip_code: '66604' }],
  work_orders: [{ id: 'existing', title: 'Speaker installation', contact: { full_name: 'Sam Williams' }, type: 'service', organization_id: 'org', assigned_to: 'a',
    scheduled_date: '2026-12-09', scheduled_start_time: '10:00:00', scheduled_end_time: '11:00:00', status: 'assigned' }],
};
window.saves = [];
export const notifyTechJobAssigned = async () => {};
export const supabase = {
  from(table) {
    let one = false;
    const filters = [];
    const query = new Proxy({}, {
      get(_, key) {
        if (key === 'then') return (resolve, reject) => {
          const rows = (records[table] || []).filter(row => filters.every(filter => filter(row)));
          return Promise.resolve({ data: one ? rows[0] || null : rows, error: null }).then(resolve, reject);
        };
        return (...args) => {
          if (key === 'eq') filters.push(row => row[args[0]] === args[1]);
          if (key === 'single' || key === 'maybeSingle') one = true;
          return query;
        };
      }
    });
    return query;
  },
  rpc(name, args) {
    if (name === 'create_work_order_assignments') {
      window.saves.push(args);
      return Promise.resolve(window.failSave
        ? { data: null, error: { message: 'Technician is already booked during this time' } }
        : { data: [{ id: 'new', work_order_number: 'WO-101' }], error: null });
    }
    const result = Promise.resolve({ data: [], error: null });
    return Object.assign(result, { range: () => result });
  },
  channel() { const channel = { on() { return channel; }, subscribe() { return channel; } }; return channel; },
  removeChannel() {},
};
`;
const source = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CreateWorkOrderModal } from './src/components/Production/CreateWorkOrderModal';
const request = {
  id: 'request', contact_id: 'customer', customer_name: 'Morgan Parker', customer_phone: null, customer_email: null,
  job_location_address: '123 Main', job_location_city: 'Topeka', job_location_state: 'KS', job_location_zip: '66604',
  job_description: 'Diagnose intermittent Control4 after a power outage.', billable_type: 'billable',
  requested_tech_ids: [], requested_time: null, requested_date: '2026-12-12', earliest_date: '2026-12-09',
  estimated_duration: '2hrs', customer_contact_confirmed_at: '2026-12-08T18:00:00Z', priority: 'normal',
  source_type: 'internal', request_type: 'service', project_id: null, notes: null,
};
function App() {
  const [open, setOpen] = useState(true);
  return open ? <CreateWorkOrderModal serviceRequest={request} canViewWorkOrders onClose={() => setOpen(false)} onSuccess={orders => { window.createdOrders = orders; }} /> : null;
}
createRoot(document.getElementById('root')).render(<App />);
`;
const server = createServer(async (req, res) => {
  const file = req.url === '/app.js' ? 'app.js' : req.url === '/style.css' ? 'style.css' : 'index.html';
  res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html');
  res.end(await readFile(join(dir, file)));
});

let browser;
try {
  await build({
    stdin: { contents: source, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, format: 'iife', jsx: 'automatic', outfile: join(dir, 'app.js'),
    plugins: [{ name: 'fixtures', setup(plugin) {
      plugin.onResolve({ filter: /(?:lib\/supabase|\.\/supabase|contexts\/AuthContext|lib\/dispatchNotifications)$/ }, () => ({ path: 'fixture', namespace: 'fixture' }));
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: fixture }));
    } }],
  });
  const appCSS = (await readdir('dist/assets')).find(name => name.startsWith('index-') && name.endsWith('.css'));
  await writeFile(join(dir, 'style.css'), (await readFile('dist/assets/' + appCSS, 'utf8')) + await readFile(join(dir, 'app.css'), 'utf8'));
  await writeFile(join(dir, 'index.html'), '<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="style.css"><div id="root"></div><script src="app.js"></script>');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const screenshotDir = process.env.SERVICE_SCHEDULING_SCREENSHOTS;
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

  for (const viewport of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }, { width: 820, height: 1180 }, { width: 1180, height: 820 }, { width: 390, height: 844 }]) {
    const mobile = viewport.width < 700;
    const page = await browser.newPage({ viewport, timezoneId: 'America/Los_Angeles', colorScheme: mobile ? 'dark' : 'light' });

    page.setDefaultTimeout(10000);
    await page.clock.setFixedTime(new Date('2026-12-09T15:20:00Z'));
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    if (!mobile) await page.evaluate(() => { document.documentElement.setAttribute('data-theme', 'light'); });
    const dialog = page.getByRole('dialog', { name: 'Schedule Service' });
    const slot = (technician, time) => dialog.getByRole('button', { name: 'Schedule ' + technician + ' on 2026-12-09 at ' + time, exact: true });
    const description = dialog.getByLabel('Work order description');
    const save = dialog.getByRole('button', { name: 'Schedule Service', exact: true });
    await dialog.getByRole('button', { name: /Sam Williams/ }).waitFor();
    assert.equal(await description.inputValue(), 'Diagnose intermittent Control4 after a power outage.');
    assert.equal(await dialog.getByLabel('Customer contacted').inputValue(), 'yes');
    assert.equal(await slot('Justin Wright', '7:30 AM').count(), 0);
    assert.equal(await slot('Justin Wright', '8:00 AM').count(), 1);
    assert.equal(await slot('Justin Wright', '4:30 PM').count(), 1);
    assert.equal(await slot('Justin Wright', '5:00 PM').count(), 0);
    assert.equal(await slot('Justin Wright', '10:00 AM').isEnabled(), false);
    const bounds = await save.boundingBox();
    assert.ok(bounds && bounds.y + bounds.height <= viewport.height + 1, 'Save remains visible');
    if (viewport.width >= 1280) {
      for (const selector of ['.service-schedule-panel', '[data-calendar-time-grid]']) {
        assert.ok(await page.locator(selector).evaluate(element => element.scrollHeight <= element.clientHeight + 1), selector + ' fits without vertical scrolling');
      }
    }
    await description.fill('Check HDMI and restart the Control4 controller.');
    await dialog.getByRole('button', { name: /Sam Williams/ }).click();
    assert.equal(await dialog.getByRole('link', { name: 'Open work order' }).getAttribute('href'), '/work-orders?workOrderId=existing');
    await dialog.getByRole('button', { name: 'Close appointment details' }).click();
    await slot('Justin Wright', '11:00 AM').click();
    assert.equal(await dialog.getByLabel('Assigned technician').inputValue(), 'a');
    assert.equal(await dialog.getByLabel('Work order end time').inputValue(), '13:00');
    if (viewport.width === 1366) {
      const from = await slot('Logan Smith', '11:00 AM').boundingBox();
      const to = await slot('Logan Smith', '12:00 PM').boundingBox();
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
      await page.mouse.up();
      assert.equal(await dialog.getByLabel('Assigned technician').inputValue(), 'b');
      assert.equal(await dialog.getByLabel('Work order end time').inputValue(), '12:30');
      await slot('Justin Wright', '11:00 AM').click();
    }
    await dialog.getByLabel('Work order end time').fill('12:30');
    await page.waitForFunction(() => document.querySelector('.calendar-draft')?.title.includes('12:30 PM'));
    await page.evaluate(() => { Element.prototype.requestFullscreen = async () => { throw Error('Unavailable'); }; });
    await dialog.getByRole('button', { name: 'Full screen calendar' }).click();
    await page.locator('.calendar-expanded').waitFor();
    assert.equal(await description.inputValue(), 'Check HDMI and restart the Control4 controller.');
    assert.equal(await slot('Logan Smith', '2:00 PM').count(), 1);
    await dialog.getByRole('button', { name: 'Exit full screen calendar' }).click();
    await dialog.getByLabel('Calendar office').selectOption('manhattan');
    assert.equal(await slot('Logan Smith', '8:00 AM').count(), 0);
    assert.equal(await slot('Logan Smith', '9:15 AM').count(), 1);
    assert.equal(await dialog.locator('[data-calendar-time-grid]').getByText('9:15 AM', { exact: true }).count(), 1);
    await dialog.getByRole('button', { name: 'Week', exact: true }).click();
    await dialog.getByRole('button', { name: /Schedule Wed 9/ }).first().waitFor();
    await dialog.getByRole('button', { name: 'Day', exact: true }).click();
    await dialog.getByRole('button', { name: 'Show 24 hours' }).click();
    await slot('Logan Smith', '7:30 AM').click();
    assert.equal(await dialog.getByLabel('Work order start time').inputValue(), '07:30');
    await dialog.getByRole('button', { name: 'Business hours', exact: true }).click();
    await dialog.getByLabel('Calendar office').selectOption('');
    await slot('Justin Wright', '11:00 AM').click();
    if (screenshotDir && (viewport.width === 1366 || mobile)) {
      await page.locator('.service-schedule-form').evaluate(el => { el.scrollTop = 0; });
      await page.screenshot({ path: join(screenshotDir, mobile ? 'Service-Scheduling-iPhone.png' : 'Service-Scheduling-Desktop.png') });
    }
    if (mobile) {
      await dialog.getByText('Add Tasks', { exact: false }).first().click();
      await dialog.getByPlaceholder('Task title *').fill('Inspect HDMI');
      await dialog.getByRole('button', { name: 'Add Task', exact: true }).click();
      await dialog.getByRole('button', { name: 'Edit', exact: true }).click();
      await dialog.getByRole('textbox', { name: 'Edit task title' }).fill('Inspect HDMI cabling');
      await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    }
    await page.evaluate(() => { window.failSave = true; });
    await save.click();
    await dialog.getByText('Technician is already booked during this time', { exact: true }).waitFor();
    assert.equal(await description.inputValue(), 'Check HDMI and restart the Control4 controller.');
    await page.evaluate(() => { window.failSave = false; });
    await save.click();
    await page.waitForFunction(() => window.createdOrders?.[0]?.id === 'new');
    const [first, retry] = await page.evaluate(() => window.saves);
    assert.equal(first.p_request_id, retry.p_request_id);
    assert.equal(retry.p_service_request_id, 'request');
    assert.equal(retry.p_assignments[0].work_order.description, 'Check HDMI and restart the Control4 controller.');
    assert.equal(retry.p_assignments[0].work_order.assigned_to, 'a');
    assert.equal(retry.p_assignments[0].work_order.customer_contacted, true);
    assert.deepEqual(retry.p_assignments[0].tasks.map(task => task.title), mobile ? ['Inspect HDMI cabling'] : []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    await page.close();
    console.log('Service scheduling passed at ' + viewport.width + '×' + viewport.height);
  }
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
}
