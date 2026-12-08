import { proposalDeadline } from '../_shared/proposalValidity.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Content-Type': 'application/json' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const hash = async (token: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    const authorization = req.headers.get('authorization');
    if (!authorization?.startsWith('Bearer ')) return json({ error: 'Authentication required' }, 401);
    const url = Deno.env.get('SUPABASE_URL')!;
    const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const client = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
    const { data: auth, error: authError } = await client.auth.getUser();
    if (authError || !auth.user) return json({ error: 'Authentication required' }, 401);
    const { proposalId, action } = await req.json();
    if (typeof proposalId !== 'string' || !/^[0-9a-f-]{36}$/i.test(proposalId)) return json({ error: 'Invalid proposal ID' }, 400);
    if (action !== 'create' && action !== 'revoke') return json({ error: 'Invalid action' }, 400);
    const { data: profile } = await client.from('profiles').select('organization_id,role,is_active').eq('id', auth.user.id).single();
    if (!profile?.is_active || !profile.organization_id || !['admin', 'manager', 'sales', 'service_manager'].includes(profile.role)) return json({ error: 'Staff sharing permission required' }, 403);
    const { data: proposal } = await client.from('proposals').select('id,organization_id,current_portal_version,status,is_active_revision,is_portal_visible,sent_at,expires_at,valid_until').eq('id', proposalId).eq('organization_id', profile.organization_id).maybeSingle();
    if (!proposal) return json({ error: 'Proposal not found or access denied' }, 404);
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    if (action === 'revoke') {
      const { error } = await admin.from('proposal_share_links').update({ revoked_at: new Date().toISOString() }).eq('proposal_id', proposal.id).eq('organization_id', profile.organization_id).is('revoked_at', null);
      if (error) throw error;
      return json({ revoked: true });
    }
    if (!proposal.is_active_revision || !proposal.is_portal_visible || !['sent', 'viewed', 'portal', 'approved', 'approved_pending_action'].includes(proposal.status)) return json({ error: 'Submit an active, portal-visible proposal before sharing' }, 409);
    if (!proposal.sent_at || !Number.isFinite(Date.parse(proposal.sent_at)) || !proposal.expires_at || (proposalDeadline(proposal) ?? 0) <= Date.now()) return json({ error: 'Resubmit the proposal before sharing an expired viewing period' }, 409);
    // Reconstruct the same secret link without ever storing its plaintext.
    // A revoked link is rotated, so only one token can resolve per proposal.
    const { data: existing, error: lookupError } = await admin.from('proposal_share_links')
      .select('token_nonce,revoked_at,expires_at,portal_version')
      .eq('proposal_id', proposal.id).maybeSingle();
    if (lookupError) throw lookupError;
    const expired = !!existing?.expires_at && Date.parse(existing.expires_at) <= Date.now();
    const reusable = !!existing && !existing.revoked_at && !expired && Number(existing.portal_version) === Number(proposal.current_portal_version ?? 1);
    const nonce = reusable ? existing!.token_nonce : crypto.randomUUID();
    const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const signingKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const token = hex(new Uint8Array(await crypto.subtle.sign('HMAC', signingKey, new TextEncoder().encode(`proposal-share:v1:${proposal.id}:${nonce}`))));
    const tokenHash = await hash(token);
    const { error } = await admin.from('proposal_share_links').upsert({
      proposal_id: proposal.id,
      organization_id: profile.organization_id,
      token_nonce: nonce,
      token_hash: tokenHash,
      created_by: auth.user.id,
      portal_version: proposal.current_portal_version ?? 1,
      expires_at: null,
      revoked_at: null
    }, { onConflict: 'proposal_id' });
    if (error) throw error;
    return json({ token, reused: reusable });

  } catch (error) {
    console.error('Proposal share link operation failed', error);
    return json({ error: 'Unable to manage proposal share link' }, 500);
  }
});
