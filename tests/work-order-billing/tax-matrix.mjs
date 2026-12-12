import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

globalThis.taxTestSession = { access_token: 'synthetic-user-session' };

const { outputFiles: [bundle] } = await build({
  entryPoints: ['src/lib/taxCalculations.ts'],
  bundle: true,
  format: 'esm',
  write: false,
  define: { 'import.meta.env.VITE_SUPABASE_URL': '"http://tax-fixture.test"' },
  plugins: [{
    name: 'tax-fixture',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/supabase$/ }, () => ({ path: 'supabase', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
        contents: "export const supabase = { auth: { getSession: async () => ({ data: { session: globalThis.taxTestSession } }) } };",
      }));
    },
  }],
});

const { computeTaxTotals, computeInvoiceTax, verifyAndSubmitInvoice, testTaxJarConnection } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.text).toString('base64')}`
);
const rate = 0.0935;
const estimate = {
  lineItems: [{ partsAmount: 200, laborAmount: 100 }],
  taxRate: rate,
  environment: 'residential',
  projectType: 'original_construction',
  state: 'KS',
};
assert.equal(computeTaxTotals(estimate).taxAmount, 18.7);
assert.equal(computeTaxTotals({ ...estimate, projectType: 'general_installation_repair', environment: 'commercial' }).taxAmount.toFixed(2), '28.05');
assert.equal(computeTaxTotals({ ...estimate, environment: 'commercial', projectType: 'remodel', state: 'MO' }).taxAmount, 18.7);
assert.equal(computeTaxTotals({ ...estimate, isTaxExempt: true }).taxAmount, 0);
assert.equal(computeTaxTotals({ ...estimate, taxRate: 0 }).taxAmount, 0);
assert.equal(computeTaxTotals({ ...estimate, netModifierPct: -10 }).taxAmount, 16.83);
assert.equal(computeInvoiceTax({
  ...estimate,
  environment: 'commercial',
  projectType: 'general_installation_repair',
  lineItems: [
    { itemType: 'material', amount: 100 },
    { itemType: 'material', amount: 50, isTaxable: false },
    { itemType: 'labor', amount: 100 },
    { itemType: 'labor', amount: 80, isTaxable: false },
  ],
}).taxAmount, 18.7);

const realFetch = globalThis.fetch;
try {
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'http://tax-fixture.test/functions/v1/taxjar-lookup');
    assert.equal(init.headers.Authorization, 'Bearer synthetic-user-session');
    assert.deepEqual(JSON.parse(init.body), { action: 'test' });
    return Response.json({ ok: true });
  };
  await testTaxJarConnection();
  globalThis.taxTestSession = null;
  globalThis.fetch = async () => assert.fail('No provider request without a user session');
  await assert.rejects(testTaxJarConnection(), /Sign in/);
  globalThis.taxTestSession = { access_token: 'synthetic-user-session' };
  globalThis.fetch = async () => Response.json({ error: 'TaxJar authentication failed' }, { status: 401 });
  await assert.rejects(testTaxJarConnection(), /TaxJar authentication failed/);
  globalThis.fetch = async () => Response.json({ message: 'Unexpected success payload' });
  await assert.rejects(testTaxJarConnection(), /did not confirm/);
  globalThis.fetch = async () => Response.json({ ok: false });
  await assert.rejects(testTaxJarConnection(), /did not confirm/);
  globalThis.fetch = async () => Response.json({ error: 'TaxJar unavailable' }, { status: 502 });
  await assert.rejects(verifyAndSubmitInvoice('invoice', 18.7), /TaxJar unavailable/);
  globalThis.fetch = async () => Response.json({
    tax_calculation_status: 'ready', taxjar_verified_at: '2026-12-07T00:00:00Z', tax_amount: 20,
  });
  await assert.rejects(verifyAndSubmitInvoice('invoice', 18.7), /changed the sales tax/);
} finally {
  globalThis.fetch = realFetch;
}

const admin = readFileSync('src/components/Admin/TaxRateManagement.tsx', 'utf8');
assert.match(admin, /setHasTaxjarApiKey\(settingsData\?\.has_taxjar_api_key === true\)/);
assert.match(admin, /\{hasTaxjarApiKey \? \(/);
assert.match(admin, /setHasTaxjarApiKey\(true\);\s*setTaxjarApiKey\(''\)/);
assert.match(admin, /disabled=\{testingApiKey \|\| savingApiKey \|\| !hasTaxjarApiKey \|\| !!taxjarApiKey\}/);
assert.match(admin, /await testTaxJarConnection\(\)/);
assert.match(admin, /type="password"\s+autoComplete="off"/);
delete globalThis.taxTestSession;
console.log('Saved TaxJar token status and authenticated connection test passed.');

console.log('Kansas and Missouri rules, exemptions, product and labor taxability, modifiers, and TaxJar submission guards passed.');
