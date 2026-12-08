import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

// Build with VITE_SUPABASE_URL=https://tv-fixture.supabase.co VITE_SUPABASE_ANON_KEY=test-key.
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, args: ['--no-sandbox'] });
const host = 'https://tv.myjobview.com';
const pairing = { state: 'pairing', code: '048123' };
const production = {
  dealerName: 'Electronic Life', dealerLogo: '', techs: [], today: [], yesterday: [], service: Array.from({ length: 7 }, (_, i) => ({
    id: `service-request-${i}`, customer_name: i === 0 ? 'Bruce Willis' : `Customer ${i + 1}`, job_description: 'Living room TV not responding',
    status: 'open', has_work_order: false, created_at: '2026-12-08T16:40:00Z',
  })),
  punch: [], customerDrafts: [], currentCount: 0, previousCount: 0, incompleteYesterday: 0,
  serviceCount: 10, punchCount: 0, draftCount: 0, averageWait: null, partialFailure: false,
};
const sales = {
  dealerName: 'Electronic Life', dealerLogo: '', reps: [], recentSales: [],
  aging: { toSubmissionDays: 5, activeDays: 15, toApprovalDays: 42 },
  data: { monthlyRevenue: 24000, ytdTotal: 400000, pipelineValue: 600000, proposalsOut: 12, salesOrderCount: 3 },
};

try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const tokens = [];
  const assetPaths = [];
  let status = pairing;
  let breakSnapshot = false;
  let statusRequests = 0;
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === host) {
      assetPaths.push(url.pathname);
      return route.fulfill({ path: resolve('dist', '.' + (url.pathname === '/' ? '/index.html' : url.pathname)) });
    }
    assert.equal(url.origin, 'https://tv-fixture.supabase.co');
    const headers = {
      'access-control-allow-origin': host,
      'access-control-allow-headers': 'apikey,content-type',
      'access-control-allow-methods': 'POST,OPTIONS',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    tokens.push(request.postDataJSON().p_token);
    if (url.pathname.endsWith('/tv_display_status')) {
      statusRequests++;
      return route.fulfill({ json: status, headers });
    }
    if (breakSnapshot) return route.fulfill({ status: 503, json: {}, headers });
    const expected = status.channel === 'production' ? 'tv_production_snapshot' : status.officeId ? 'tv_office_sales_snapshot' : 'tv-sales-snapshot';
    assert.ok(url.pathname.endsWith(expected), url.pathname);
    const snapshot = status.channel === 'production' ? production : sales;
    return route.fulfill({ json: status.officeId ? { ...snapshot, officeName: 'Topeka' } : snapshot, headers });
  });

  await page.clock.install({ time: new Date('2026-12-08T17:00:00Z') });
  await page.goto(host);
  await page.getByText(pairing.code, { exact: true }).waitFor();
  assert.match(tokens[0], /^[0-9a-f]{64}$/);

  status = { state: 'paired', channel: 'production', name: 'Warehouse' };
  await page.clock.fastForward(5000);
  await page.getByRole('heading', { name: 'Production', exact: true }).waitFor();
  await page.getByText('Bruce Willis', { exact: true }).waitFor();
  await page.getByText('Living room TV not responding', { exact: true }).first().waitFor();
  const serviceQueue = page.getByRole('table', { name: 'Service requests' });
  for (const [width, height] of [[1920, 1080], [3840, 2160]]) {
    await page.setViewportSize({ width, height });
    assert.equal(await serviceQueue.evaluate(table => table.scrollHeight <= table.parentElement.clientHeight), true);
  }

  status = { state: 'paired', channel: 'sales', name: 'Warehouse' };
  await page.clock.fastForward(5000);
  await page.getByRole('heading', { name: 'Sales Scoreboard' }).waitFor();
  await page.getByText('$24K', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Sales TV settings').count(), 0);
  assert.equal(await page.getByText('Bruce Willis').count(), 0);

  await page.reload();
  await page.getByText('$24K', { exact: true }).waitFor();
  assert.ok(tokens.every(token => token === tokens[0]));
  assert.ok(assetPaths.every(path => !path.includes('EmployeeApp')));
  await page.setViewportSize({ width: 3840, height: 2160 });
  assert.equal(await page.evaluate(() => document.body.scrollHeight <= innerHeight && document.body.scrollWidth <= innerWidth), true);

  breakSnapshot = true;
  await page.clock.fastForward(31000);
  await page.getByRole('alert').getByText('Connection interrupted. Retrying automatically.').waitFor();
  assert.equal(await page.getByText('$24K', { exact: true }).count(), 1);
  breakSnapshot = false;
  await page.clock.fastForward(5000);
  await page.getByRole('alert').waitFor({ state: 'hidden' });

  await page.getByText('LIVE', { exact: false }).waitFor();
  status = { ...status, officeId: 'office-a' };
  await page.clock.fastForward(5000);
  await page.getByRole('heading', { name: 'Sales Scoreboard · Topeka' }).waitFor();
  await page.getByText('Office Bookings · MTD', { exact: true }).waitFor();
  await page.getByText('Awaiting Approval', { exact: true }).waitFor();
  await page.getByRole('region', { name: 'Proposal aging' }).getByText('42.0 d', { exact: true }).waitFor();

  status = { state: 'invalid' };
  const requestsBeforeRevocation = statusRequests;
  await page.clock.fastForward(5000);
  await page.getByRole('heading', { name: 'Connecting display…' }).waitFor();
  assert.ok(statusRequests > requestsBeforeRevocation);
  assert.equal(await page.getByText('$24K', { exact: true }).count(), 0);
  status = { state: 'pairing', code: '063272' };
  await page.clock.fastForward(5000);
  await page.getByText(status.code, { exact: true }).waitFor();
  assert.notEqual(tokens[0], tokens.at(-1));
  console.log('Dedicated host, TV pairing, Production and Sales views, remote switch, stale data, recovery, persistence, and revocation passed.');
} finally {
  await browser.close();
}
