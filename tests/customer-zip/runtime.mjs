import assert from 'node:assert/strict';
import { build } from 'esbuild';

const contacts = new Map([
  ['walk-in', { contact_name: 'Walk-in customer' }],
  ['complete', { contact_name: 'Customer', street_address: '1 Main St', city: 'Topeka', state: 'KS', zip_code: '66603' }],
]);
const offices = new Map([
  ['dealer-a', { address_line1: '1 Office St', city: 'Topeka', state: 'KS', zip: '66603' }],
  ['dealer-b', { address_line1: '2 Office St', city: 'St. Louis', state: 'MO', zip: '63101' }],
]);
globalThis.taxFixtures = { contacts, offices, configured: new Map(), rates: new Map([['66603', 0.0935], ['63101', 0]]) };

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './src/lib/customerZip'; export * from './src/lib/dealerTax';",
    resolveDir: process.cwd(),
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{
    name: 'mock-tax-services',
    setup(builder) {
      builder.onResolve({ filter: /^(react|\.\/supabase|\.\/taxCalculations)$/ }, args => ({ path: args.path, namespace: 'fixtures' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixtures' }, ({ path }) => ({
        contents: {
          react: 'export const useEffect = () => {}; export const useState = () => [];',
          './supabase': `export const supabase = { from(table) {
            const filters = {};
            const query = {
              select: () => query,
              eq(field, value) { filters[field] = value; return query; },
              order() { return query; }, limit() { return query; },
              async single() {
                if (table !== 'contacts') throw Error('Unexpected contact query');
                return { data: taxFixtures.contacts.get(filters.id) };
              },
              async maybeSingle() {
                if (table !== 'company_offices' || filters.is_active !== true || !filters.organization_id) throw Error('Unscoped office lookup');
                return { data: taxFixtures.offices.get(filters.organization_id) };
              }
            };
            return query;
          } };`,
          './taxCalculations': `export const getDefaultTaxJurisdiction = async org => taxFixtures.configured.get(org);
            export const lookupTaxRateByZip = async zip => taxFixtures.rates.has(zip)
              ? { combined_rate: taxFixtures.rates.get(zip) } : null;`,
        }[path],
      }));
    },
  }],
});

const tax = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
for (const zip of [null, '', '1234', 'ABCDE', '123456', '12345-12']) assert.equal(tax.validCustomerZip(zip), false);
for (const zip of ['66610', '66610-1234', ' 66502 ']) assert.equal(tax.validCustomerZip(zip), true);
assert.equal(await tax.confirmCustomerInformation('complete', { rate: 0 }), true);
assert.equal(await tax.confirmCustomerInformation('complete', { rate: 0.0935 }), true);
for (const proceed of [true, false]) {
  const result = tax.confirmCustomerInformation('walk-in', { rate: 0.0935, fallback: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(tax.getZipRequest().missing, ['street address', 'city', 'state', 'ZIP code']);
  assert.equal(tax.getZipRequest().rate, 0.0935);
  tax.finishZipRequest(proceed);
  assert.equal(await result, proceed);
  assert.equal(tax.getZipRequest(), null);
}
assert.equal(contacts.get('walk-in').zip_code, undefined);
assert.equal(await tax.confirmCustomerInformation('walk-in', { location: contacts.get('complete') }), true);
assert.equal((await tax.getDealerTaxFallback('dealer-a')).rate, 0.0935);
assert.equal((await tax.getDealerTaxFallback('dealer-b')).rate, 0);
assert.equal(await tax.getDealerTaxFallback('unknown'), null);
offices.set('dealer-a', { ...offices.get('dealer-a'), zip: '66604' });
taxFixtures.configured.set('dealer-a', { zip_code: '66603', city: 'Topeka', state: 'KS', combined_rate: 0.0935 });
assert.equal(await tax.getDealerTaxFallback('dealer-a'), null);
taxFixtures.rates.set('66604', 0.10);
assert.equal((await tax.getDealerTaxFallback('dealer-a')).rate, 0.10);
console.log('Customer completeness and tenant-scoped dealer tax tests passed.');
