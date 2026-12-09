import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../src/components/Proposals/ProposalSettings.tsx', import.meta.url), 'utf8');
assert.match(source, /if \(snapshot === hydratedBilling.current\) return/);
assert.match(source, /hydratedBilling.current = billingSnapshot\(settingsRes.data\);\s*setSettings/);
assert.match(source, /hydratedBilling.current = billingSnapshot\(data\);\s*hydratedScope.current = [^\n]+;\s*setSettings\(data\)/);
assert.match(source, /hydratedTax.current = taxSnapshot\(proposalRes.data/);
assert.match(source, /!taxSettingsLocked && hydratedTax.current !== null && taxSnapshot\(proposal, taxEnvironment, taxProjectType\) !== hydratedTax.current/);
console.log('Proposal settings hydration source contracts passed');
