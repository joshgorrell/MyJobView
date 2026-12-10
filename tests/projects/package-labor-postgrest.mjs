import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const api = 'http://127.0.0.1:3100';
const jwtSecret = process.env.PACKAGE_REST_JWT_SECRET;
assert.ok(jwtSecret, 'The disposable PostgREST service needs a test JWT signing key');

function token(organizationId) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = encode({
    role: 'authenticated',
    organization_id: organizationId,
    exp: Math.floor(Date.now() / 1000) + 300,
  });
  const signed = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + claims;
  const signature = createHmac('sha256', jwtSecret).update(signed).digest('base64url');
  return signed + '.' + signature;
}

const dealer = token('00000000-0000-0000-0000-000000000020');
const otherDealer = token('00000000-0000-0000-0000-000000000040');
const companyId = '00000000-0000-0000-0000-000000000030';
const line = {
  product_id: '00000000-0000-0000-0000-000000000010',
  quantity: 100,
  include_labor: true,
  package_unit_price: 0.38,
  package_labor_hours: 0.33,
  package_labor_rate: 125,
  package_labor_per_line: true,
};
const header = { package_name: 'REST wire run', package_price: 79.25, is_active: true };

async function request(path, { jwt, body } = {}) {
  const headers = { Accept: 'application/json' };
  if (jwt) headers.Authorization = 'Bearer ' + jwt;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(api + path, {
    method: body ? 'POST' : 'GET',
    headers,
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, data: await response.json() };
}

async function save(jwt, id, packageData, item) {
  return request('/rpc/save_product_package', {
    jwt,
    body: {
      p_package_id: id,
      p_company_id: id ? null : companyId,
      p_package: packageData,
      p_items: [item],
    },
  });
}

let readiness;
for (let attempt = 0; attempt < 25; attempt += 1) {
  try {
    readiness = await request('/product_packages?select=id&limit=1', { jwt: dealer });
    if (readiness.status === 200) break;
  } catch {
    // The container may still be starting.
  }
  await delay(400);
}
assert.equal(readiness?.status, 200, JSON.stringify(readiness));

const created = await save(dealer, null, header, line);
assert.equal(created.status, 200, JSON.stringify(created.data));
assert.match(created.data, /^[0-9a-f-]{36}$/i);
const packageId = created.data;

const rejected = await save(dealer, packageId, { ...header, package_name: 'Rejected edit' }, {
  ...line,
  product_id: '00000000-0000-0000-0000-000000000099',
});
assert.equal(rejected.status, 409, JSON.stringify(rejected.data));
assert.equal(rejected.data.code, '23503');

const foreignEdit = await save(otherDealer, packageId, header, line);
assert.equal(foreignEdit.status, 403, JSON.stringify(foreignEdit.data));
const anonymousEdit = await save(undefined, packageId, header, line);
assert.ok([401, 403, 404].includes(anonymousEdit.status), JSON.stringify(anonymousEdit.data));

const loaded = await request(
  '/product_packages?id=eq.' + packageId +
  '&select=package_name,package_price,product_package_items(quantity,package_unit_price,package_labor_hours,package_labor_rate,package_labor_per_line)',
  { jwt: dealer },
);
assert.equal(loaded.status, 200, JSON.stringify(loaded.data));
assert.deepEqual(loaded.data, [{
  package_name: 'REST wire run',
  package_price: 79.25,
  product_package_items: [{
    quantity: 100,
    package_unit_price: 0.38,
    package_labor_hours: 0.33,
    package_labor_rate: 125,
    package_labor_per_line: true,
  }],
}]);
console.log('PostgREST package save, fractional labor reload, rejected-edit rollback and access checks passed.');
