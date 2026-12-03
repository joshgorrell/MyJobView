import { challenge, fingerprint, opaque, random, tenantRedirect, uuid, verifiedConnection } from './protocol.mjs';

export function createTechsafeAuthorization({ sql, site, redirects, enabled, partner, authenticate }) {
  return async req => {
    const origin = req.headers.get('origin');
    const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' });
    const reply = (body, status = 200) => Response.json(body, { status, headers });
    if (!origin || !Array.isArray(redirects) || !redirects.includes(`${origin}/settings/integrations?integration=techsafe`)) {
      return reply({ error: 'access_denied' }, 403);
    }
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Headers', 'authorization, apikey, x-client-info, content-type');
    headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (req.method !== 'POST' || !enabled) {
      return reply({ error: 'unavailable' }, 503);
    }
    try {
      const user = await authenticate(req.headers.get('authorization'));
      if (!user) return reply({ error: 'access_denied' }, 403);
      const body = await req.json();
      return await sql.begin(async tx => {
        const [actor] = await tx`SELECT p.organization_id, o.name, o.subdomain
          FROM public.profiles p JOIN public.organizations o ON o.id=p.organization_id
          WHERE p.id=${user.id} AND p.role='admin' AND p.is_active AND p.contact_id IS NULL AND o.is_active
          FOR SHARE OF p,o`;
        const redirect = actor && tenantRedirect(origin, actor.subdomain, redirects);
        if (!redirect) return reply({ error: 'access_denied' }, 403);
        const organizationId = actor.organization_id;
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'techsafe-authorization:' + organizationId},0))`;
        if (body.action === 'start') {
          const state = random();
          const verifier = random();
          const result = await partner({ action: 'request', response_type: 'code', code_challenge_method: 'S256', organizationId, companyName: actor.name,
            redirect_uri: redirect, state, code_challenge: await challenge(verifier) });
          const authorize = new URL(result.authorize);
          if (authorize.origin !== site.origin || authorize.pathname !== '/partner/authorize' || !uuid(authorize.searchParams.get('request'))) {
            throw new Error('unexpected_authorization_url');
          }
          await tx`DELETE FROM techsafe_source.dealer_authorization_attempts
            WHERE organization_id=${organizationId} AND (user_id=${user.id} OR expires_at<=now())`;
          await tx`INSERT INTO techsafe_source.dealer_authorization_attempts
            (state_hash,organization_id,user_id,redirect_uri,verifier)
            VALUES(${await fingerprint(state)},${organizationId},${user.id},${redirect},${verifier})`;
          return reply({ authorize: authorize.href, state });
        }
        if (body.action === 'callback') {
          if (!opaque(body.state) || (body.error !== 'access_denied' && !opaque(body.code))) {
            return reply({ error: 'invalid_callback' }, 400);
          }
          const [attempt] = await tx`DELETE FROM techsafe_source.dealer_authorization_attempts
            WHERE state_hash=${await fingerprint(body.state)} AND organization_id=${organizationId}
              AND user_id=${user.id} AND redirect_uri=${redirect} AND expires_at>now()
            RETURNING verifier`;
          if (!attempt) return reply({ error: 'invalid_callback' }, 400);
          if (body.error === 'access_denied') {
            const [local] = await tx`SELECT connection_id,generation,disconnected_at FROM techsafe_source.dealer_authorizations WHERE organization_id=${organizationId}`;
            return reply({ ...verifiedConnection(await partner({ action: 'status', organizationId }), local), cancelled: true });
          }
          const result = await partner({ action: 'token', grant_type: 'authorization_code', organizationId,
            redirect_uri: redirect, code: body.code, code_verifier: attempt.verifier });
          if (result.token_type !== 'Bearer' || !opaque(result.access_token) || !['active', 'paused'].includes(result.status) || !uuid(result.connectionId) || !Number.isSafeInteger(result.generation) ||
              result.generation < 1 || typeof result.dealer !== 'string') throw new Error('invalid_token_response');
          const name = `techsafe_receiver_${result.connectionId}_g${result.generation}`;
          const [vault] = await tx`SELECT vault.create_secret(${result.access_token},${name},'Dealer-authorized Techsafe receiver credential') AS id`;
          await tx`INSERT INTO techsafe_source.dealer_authorizations(organization_id,connection_id,generation,vault_secret_id)
            VALUES(${organizationId},${result.connectionId},${result.generation},${vault.id})
            ON CONFLICT (organization_id) DO UPDATE SET connection_id=EXCLUDED.connection_id,
              generation=EXCLUDED.generation,vault_secret_id=EXCLUDED.vault_secret_id,disconnected_at=NULL`;
          await tx`UPDATE techsafe_source.integration_connections SET connection_generation=${result.generation},updated_at=now()
            WHERE connection_id=${result.connectionId} AND organization_id=${organizationId}
              AND dispatch_environment='production' AND connection_generation<${result.generation}`;
          return reply({ status: result.status === 'active' ? 'connected' : 'paused', dealer: result.dealer, managed: true });
        }
        if (body.action === 'disconnect') {
          const result = await partner({ action: 'disconnect', organizationId });
          if (result.status !== 'disconnected') throw new Error('disconnect_unverified');
          await tx`UPDATE techsafe_source.dealer_authorizations SET disconnected_at=now() WHERE organization_id=${organizationId}`;
          await tx`DELETE FROM techsafe_source.dealer_authorization_attempts WHERE organization_id=${organizationId}`;
          return reply({ status: 'disconnected', managed: true });
        }
        if (body.action === 'status') {
          const [local] = await tx`SELECT connection_id,generation,disconnected_at FROM techsafe_source.dealer_authorizations
            WHERE organization_id=${organizationId}`;
          return reply(verifiedConnection(await partner({ action: 'status', organizationId }), local));
        }
        return reply({ error: 'invalid_request' }, 400);
      });
    } catch {
      return reply({ error: 'authorization_failed' }, 400);
    }
  };
}
