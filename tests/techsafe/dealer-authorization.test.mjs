import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { takeTechsafeCallback } from '../../src/lib/techsafe/authorizationCallback.mjs';
import { createTechsafeAuthorization } from '../../supabase/functions/techsafe-authorization/handler.mjs';
import { challenge, random } from '../../supabase/functions/techsafe-authorization/protocol.mjs';
import { createVaultTechsafeSecretReader } from '../../supabase/functions/_shared/techsafe-vault-secret-reader.mjs';

test('Techsafe returns stay separate from Supabase authentication and password recovery', () => {
  const cancelled = new URL('https://tenant.myjobview.com/settings/integrations?integration=techsafe&state=state&error=access_denied&error_description=denied');
  assert.deepEqual(takeTechsafeCallback(cancelled), {action: 'callback', state: 'state', code: null, error: 'access_denied'});
  assert.equal(cancelled.search, '?integration=techsafe');
  const approved = new URL('https://tenant.myjobview.com/settings/integrations?integration=techsafe&code=code&state=state');
  assert.equal(takeTechsafeCallback(approved).code, 'code');
  assert.equal(approved.search, '?integration=techsafe');
  const reset = new URL('https://tenant.myjobview.com/reset-password?code=recovery&state=auth');
  assert.equal(takeTechsafeCallback(reset), null);
  assert.equal(reset.searchParams.get('code'), 'recovery');
});

test('same-user and same-tenant callback, Vault credential binding, reconnect and disconnect', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA vault; CREATE SCHEMA techsafe_source;
      CREATE TABLE vault.secrets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text UNIQUE,secret text);
      CREATE VIEW vault.decrypted_secrets AS SELECT id,name,secret AS decrypted_secret FROM vault.secrets;
      CREATE FUNCTION vault.create_secret(text,text,text) RETURNS uuid LANGUAGE SQL
      AS $$INSERT INTO vault.secrets(name,secret) VALUES($2,$1) RETURNING id$$;
      CREATE TABLE public.organizations(id uuid PRIMARY KEY, name text, subdomain text, is_active boolean);
      CREATE TABLE public.profiles(id uuid PRIMARY KEY, organization_id uuid REFERENCES public.organizations,
        role text, is_active boolean, contact_id uuid);
      CREATE TABLE techsafe_source.integration_connections(connection_id uuid PRIMARY KEY, organization_id uuid,
        connection_generation bigint, enabled boolean, status text, dispatch_environment text, updated_at timestamptz);`);
    const migration = new URL('../../supabase/migrations/20261203120000_techsafe_dealer_authorization.sql', import.meta.url);
    await db.exec(await readFile(migration, 'utf8'));
    const [org, otherOrg, admin, secondAdmin, employee, otherAdmin, connectionId] =
      Array.from({length: 7}, () => crypto.randomUUID());
    await db.query("INSERT INTO public.organizations VALUES ($1,'Existing MJV company','tenant',true),($2,'Other company','other',true)", [org, otherOrg]);
    await db.query(`INSERT INTO public.profiles VALUES ($1,$5,'admin',true,NULL),($2,$5,'admin',true,NULL),
      ($3,$5,'sales',true,NULL),($4,$6,'admin',true,NULL)`, [admin, secondAdmin, employee, otherAdmin, org, otherOrg]);
    const tagged = queryable => (parts, ...values) =>
      queryable.query(parts.reduce((sql, part, i) => sql + (i ? '$' + i : '') + part, ''), values).then(result => result.rows);
    const sql = tagged(db);
    sql.begin = work => db.transaction(tx => work(tagged(tx)));
    const origin = 'https://tenant.myjobview.com';
    const otherOrigin = 'https://other.myjobview.com';
    const uri = origin => origin + '/settings/integrations?integration=techsafe';
    const site = new URL('https://techsafe.example');
    const dealer = 'Existing Techsafe dealer';
    const code = random();
    let pushed, token, remote = {status: 'disconnected'}, generation = 0, exchanges = 0, failDisconnect = false, held = false;
    const partner = async body => {
      assert.equal(body.organizationId, org);
      if (body.action === 'request') {
        assert.equal(body.redirect_uri, uri(origin));
        assert.equal(body.companyName, 'Existing MJV company');
        assert.equal(body.code_challenge_method, 'S256');
        pushed = body;
        return {authorize: new URL('/partner/authorize?request=' + crypto.randomUUID(), site).href};
      }
      if (body.action === 'token') {
        assert.equal(body.redirect_uri, pushed.redirect_uri);
        assert.equal(body.code, code);
        assert.equal(await challenge(body.code_verifier), pushed.code_challenge);
        exchanges++;
        generation++;
        token = random();
        remote = {status: held ? 'paused' : 'active', dealer, connectionId, generation};
        return {...remote, token_type: 'Bearer', access_token: token};
      }
      if (body.action === 'disconnect') {
        if (failDisconnect) throw new Error('remote unavailable');
        generation++;
        remote = {status: 'disconnected'};
      }
      return remote;
    };
    const handle = createTechsafeAuthorization({ sql, site, enabled: true, redirects: [uri(origin), uri(otherOrigin)], partner,
      authenticate: async header => header ? {id: header.slice(7)} : null });
    const post = (body, user = admin, from = origin) => handle(new Request('https://supabase.example/functions/v1/techsafe-authorization', {
      method: 'POST', headers: {origin: from, authorization: 'Bearer ' + user, 'Content-Type': 'application/json'},
      body: JSON.stringify(body),
    }));
    const json = async response => (await response).json();
    assert.equal((await post({action: 'start'}, employee)).status, 403);
    assert.equal((await post({action: 'start'}, admin, otherOrigin)).status, 403);
    assert.equal((await post({action: 'start'}, admin, origin + '.evil.test')).status, 403);

    const initial = await json(post({action: 'start', organizationId: otherOrg}));
    assert.equal(initial.state, pushed.state);
    assert.equal('code_verifier' in initial, false);
    const callback = {action: 'callback', state: initial.state, code};
    assert.equal((await post({...callback, state: random()})).status, 400);
    assert.equal((await post(callback, secondAdmin)).status, 400);
    assert.equal((await post(callback, otherAdmin, otherOrigin)).status, 400);
    assert.equal(exchanges, 0);
    assert.deepEqual(await json(post(callback)), {status: 'connected', dealer, managed: true});
    assert.equal(exchanges, 1);
    assert.equal((await post(callback)).status, 400);

    let fallback = 0;
    const read = createVaultTechsafeSecretReader({environment: 'production',
      pool: {connect: async () => ({query: (...args) => db.query(...args), release() {}})},
      readEnvironmentSecret: async () => { fallback++; return {token: 'legacy'}; },
    });
    const scope = {connectionId, organizationId: org, generation};
    assert.equal(await read(scope), null, 'consent alone does not authorize an order');
    await db.query("INSERT INTO techsafe_source.integration_connections VALUES($1,$2,$3,true,'active','production',now())", [connectionId, org, generation]);
    assert.equal((await read(scope)).token, token);
    assert.equal(await read({...scope, organizationId: otherOrg}), null);
    assert.equal(fallback, 0);

    const cancelled = await json(post({action: 'start'}));
    assert.deepEqual(await json(post({action: 'callback', error: 'access_denied', state: cancelled.state})),
      {status: 'connected', dealer, managed: true, cancelled: true});
    failDisconnect = true;
    assert.equal((await post({action: 'disconnect'})).status, 400);
    assert.equal((await read(scope)).token, token);
    failDisconnect = false;
    assert.deepEqual(await json(post({action: 'disconnect'})), {status: 'disconnected', managed: true});
    assert.equal(await read(scope), null);
    const reconnect = await json(post({action: 'start'}));
    assert.deepEqual(await json(post({...callback, state: reconnect.state})), {status: 'connected', dealer, managed: true});
    assert.equal(await read(scope), null);
    assert.equal((await read({...scope, generation})).token, token);
    assert.equal(fallback, 0);
    held = true;
    await db.exec("UPDATE techsafe_source.integration_connections SET status='held',enabled=false");
    const heldAttempt = await json(post({action: 'start'}));
    assert.deepEqual(await json(post({...callback, state: heldAttempt.state})), {status: 'paused', dealer, managed: true});
    const [binding] = (await db.query('SELECT status, enabled FROM techsafe_source.integration_connections')).rows;
    assert.deepEqual(binding, {status: 'held', enabled: false});
    assert.equal(await read({...scope, generation}), null);
    remote = {...remote, status: 'revoked'};
    assert.deepEqual(await json(post({action: 'status'})), {status: 'disconnected', managed: true});
  } finally {
    await db.close();
  }
});
