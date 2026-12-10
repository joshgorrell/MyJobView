import { createClient } from '@supabase/supabase-js';
import { loadSalesTvSnapshot } from '../_shared/tv-sales-snapshot.ts';

const tvOrigin = 'https://tv.myjobview.com';
const headers = {
  'Access-Control-Allow-Origin': tvOrigin,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'apikey, content-type',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function reply(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers });
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply({ error: 'Method unavailable' }, 405);

  let input: { p_token?: unknown; timeZone?: unknown };
  try {
    const body = await request.text();
    if (body.length > 512) return reply({ error: 'Invalid input' }, 400);
    input = JSON.parse(body);
    if (!input || typeof input !== 'object') return reply({ error: 'Invalid input' }, 400);
  } catch {
    return reply({ error: 'Invalid input' }, 400);
  }

  const { p_token: token, timeZone = 'UTC' } = input;
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return reply({ error: 'Display unavailable' }, 403);
  if (typeof timeZone !== 'string' || timeZone.length > 80) return reply({ error: 'Invalid display time zone' }, 400);
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    return reply({ error: 'Invalid display time zone' }, 400);
  }

  try {
    const scope = await client.rpc('tv_sales_snapshot_scope', { p_token: token });
    if (scope.error) throw scope.error;
    if (!scope.data) return reply({ error: 'Display unavailable' }, 403);
    const snapshot = await loadSalesTvSnapshot(client, scope.data, timeZone);
    // Revocation, disablement, or a channel change during the refresh must take effect before delivery.
    const current = await client.rpc('tv_sales_snapshot_scope', { p_token: token });
    if (current.error) throw current.error;
    if (current.data !== scope.data) return reply({ error: 'Display unavailable' }, 403);
    return reply(snapshot, 200);
  } catch {
    return reply({ error: 'Sales data unavailable' }, 503);
  }
});
