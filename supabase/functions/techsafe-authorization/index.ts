import postgres from 'npm:postgres@3.4.7';
import { createClient } from 'npm:@supabase/supabase-js@2.94.0';
import { createTechsafeAuthorization } from './handler.mjs';

const url = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } });
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { ssl: 'require', prepare: false, max: 2 });
const clientId = Deno.env.get('TECHSAFE_AUTHORIZATION_CLIENT_ID');
const secret = Deno.env.get('TECHSAFE_AUTHORIZATION_CLIENT_SECRET');
const endpoint = new URL(Deno.env.get('TECHSAFE_AUTHORIZATION_ENDPOINT') ?? 'https://invalid.invalid');
const site = new URL(Deno.env.get('TECHSAFE_AUTHORIZATION_SITE') ?? 'https://invalid.invalid');
const redirects: string[] = JSON.parse(Deno.env.get('TECHSAFE_AUTHORIZATION_REDIRECTS') ?? '[]');

async function partner(request: Record<string, unknown>) {
  const response = await fetch(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
    headers: { 'Content-Type': 'application/json', 'x-partner-secret': secret! },
    body: JSON.stringify({ ...request, clientId }),
  });
  if (!response.ok) throw new Error('partner_request_failed');
  return await response.json();
}

Deno.serve(createTechsafeAuthorization({
  sql, site, redirects, partner,
  enabled: Deno.env.get('TECHSAFE_PARTNER_AUTHORIZATION_ENABLED') === 'true' && !!clientId && !!secret &&
    endpoint.protocol === 'https:' && site.protocol === 'https:',
  authenticate: async (authorization: string | null) => authorization?.startsWith('Bearer ')
    ? (await admin.auth.getUser(authorization.slice(7))).data.user : null,
}));