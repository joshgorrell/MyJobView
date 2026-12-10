import assert from 'node:assert/strict';
import { test } from 'node:test';

test('Sales TV validates the device before and after a tenant-scoped snapshot', async context => {
  const token = 'a'.repeat(64);
  const org = '00000000-0000-0000-0000-000000000001';
  const rep = '00000000-0000-0000-0000-000000000002';
  const goalOnlyRep = '00000000-0000-0000-0000-000000000003';
  const now = new Date('2026-12-01T00:15:00Z');
  const novemberWin = '2026-11-21T18:00:00Z';
  context.mock.timers.enable({ apis: ['Date'], now });

  let handler;
  let allowed = false;
  let revokeOnDelivery = false;
  let authorizationChecks = 0;
  const tenantReads = [];
  const originalFetch = globalThis.fetch;
  globalThis.Deno = {
    env: { get: name => name === 'SUPABASE_URL' ? 'https://test.supabase.co' : 'server-key' },
    serve: callback => { handler = callback; },
  };
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const table = url.pathname.split('/').pop();
    if (table === 'tv_proposal_metrics') {
      assert.deepEqual(JSON.parse(init.body), { p_organization_id: org, p_office_id: null });
      return Response.json({ pipelineValue: 9000, proposalsOut: 1, aging: {
        toSubmissionDays: 5, activeDays: 15, toApprovalDays: 42,
      } });
    }
    if (table === 'tv_sales_snapshot_scope') {
      assert.deepEqual(JSON.parse(init.body), { p_token: token });
      authorizationChecks++;
      return Response.json(allowed && !(revokeOnDelivery && authorizationChecks === 2) ? org : null);
    }
    const orgFilter = table === 'organizations' ? 'id' : 'organization_id';
    assert.equal(url.searchParams.get(orgFilter), `eq.${org}`, table);
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer server-key');
    tenantReads.push(table);
    switch (table) {
      case 'organizations':
        return Response.json([{ name: 'Electronic Life', logo_url: '/logo' }]);
      case 'profiles':
        return Response.json([
          { id: rep, first_name: 'Avery', last_name: 'Jones', current_annual_quota: 120000 },
          { id: goalOnlyRep, first_name: 'Riley', last_name: 'Smith', current_annual_quota: 60000 },
        ]);
      case 'sales_orders':
        return Response.json([{ id: 'order', sales_rep_id: rep, created_by: goalOnlyRep, contract_total: 7500, booked_at: novemberWin }]);
      case 'sales_monthly_stats': {
        if (url.searchParams.get('year') === 'eq.2025') return Response.json([]);
        return Response.json([{ user_id: rep, year: 2026, month: 11, total_sales: 10000 }]);
      }
      case 'proposals':
        return Response.json([{ id: 'proposal', status: 'sent', total: 9000, created_by: rep }]);
      case 'sales_history_monthly':
        return Response.json([]);
      default:
        assert.fail(`Unexpected source ${table}`);
    }
  };
  try {
    await import('../../supabase/functions/tv-sales-snapshot/index.ts');
    const post = (credential = token) => handler(new Request('https://test.supabase.co/functions/v1/tv-sales-snapshot', {
      method: 'POST',
      body: JSON.stringify({ p_token: credential, timeZone: 'America/Chicago' }),
    }));

    assert.equal((await post('malformed')).status, 403);
    assert.equal((await post()).status, 403);
    assert.deepEqual(tenantReads, []);

    allowed = true;
    authorizationChecks = 0;
    const response = await post();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(authorizationChecks, 2);
    const snapshot = await response.json();
    assert.equal(snapshot.dealerName, 'Electronic Life');
    assert.equal(snapshot.data.monthlyRevenue, 10000);
    assert.equal(snapshot.data.ytdTotal, 10000);
    assert.equal(snapshot.data.pipelineValue, 9000);
    assert.equal(snapshot.aging.toApprovalDays, 42);
    assert.equal(snapshot.reps[0].ytdSales, 10000);
    assert.equal(snapshot.reps[1].repId, goalOnlyRep);
    assert.equal(snapshot.reps[1].ytdSales, 0);
    assert.equal(snapshot.recentSales[0].bookedAt, novemberWin);
    assert.ok(!Object.hasOwn(snapshot, 'organization_id'));

    authorizationChecks = 0;
    revokeOnDelivery = true;
    assert.equal((await post()).status, 403);
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.Deno;
  }
});
