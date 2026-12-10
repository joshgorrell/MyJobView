import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';

async function exercise(name, { actor = {}, target = {}, failProfile = false } = {}) {
  const writes = [];
  const admin = { id: 'admin', role: 'admin', organization_id: 'dealer-a', is_active: true, ...actor };
  const managed = { id: 'target', role: 'sales', organization_id: 'dealer-a', ...target };
  const db = {
    auth: {
      getUser: async () => ({ data: { user: { id: 'admin' } } }),
      admin: {
        getUserById: async () => ({ data: { user: { email: 'old@example.com', user_metadata: {} } } }),
        updateUserById: async (id, payload) => { writes.push(['auth-update', id, payload.email]); return {}; },
        deleteUser: async id => { writes.push(['auth-delete', id]); return {}; },
      },
    },
    from() {
      const filter = {};
      let operation, value;
      const q = {
        select() { return q; },
        eq(key, val) { filter[key] = val; return q; },
        update(val) { operation = 'update'; value = val; return q; },
        delete() { operation = 'delete'; return q; },
        async single() {
          const row = filter.id === 'admin' ? admin : managed;
          if (filter.organization_id && filter.organization_id !== row.organization_id) return { error: { message: 'not found' } };
          if (operation) {
            writes.push(['profile-' + operation, filter.id, value]);
            if (failProfile) return { error: { message: 'fixture rejection' } };
          }
          return { data: row };
        },
      };
      return q;
    },
  };
  let handler;
  const source = readFileSync(`supabase/functions/${name}/index.ts`, 'utf8').replace(/^import .*;$/gm, '');
  runInNewContext(stripTypeScriptTypes(source), {
    Deno: { env: { get: () => '' }, serve: callback => { handler = callback; } },
    createClient: () => db, Request, Response, console: { log() {}, error() {} },
  });
  const response = await handler(new Request('https://fixture/account', {
    method: 'POST', headers: { Authorization: 'Bearer fixture' },
    body: JSON.stringify({ userId: 'target', newEmail: 'new@example.com' }),
  }));
  return { status: response.status, writes, body: await response.json() };
}

for (const name of ['delete-user', 'update-user-email']) {
  for (const input of [
    { actor: { is_active: false } }, { actor: { role: 'manager' } },
    { target: { organization_id: 'dealer-b' } }, { target: { is_global_admin: true } },
  ]) {
    const result = await exercise(name, input);
    assert.equal(result.status, 400, name);
    assert.equal(result.writes.length, 0, name);
  }
  const result = await exercise(name);
  assert.equal(result.status, 200, name);
  assert.equal(result.writes.length, 2, name);
}
const failedUpdate = await exercise('update-user-email', { failProfile: true });
assert.equal(failedUpdate.status, 400);
assert.deepEqual(failedUpdate.writes.filter(write => write[0] === 'auth-update').map(write => write[2]), ['new@example.com', 'old@example.com']);
const failedDelete = await exercise('delete-user', { failProfile: true });
assert.equal(failedDelete.status, 400);
assert.equal(failedDelete.writes.some(write => write[0] === 'auth-delete'), false);
console.log('Account boundary and rollback tests passed');
