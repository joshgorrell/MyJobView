import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../../src/components/Proposals/ProposalSettings.tsx',import.meta.url),'utf8');
assert.ok(!s.includes('.update({ contract_id: defaultContract.id })'));
assert.ok(s.includes('contract_id: defaultContract?.id || null'));
assert.ok(s.includes('<option value="">No Contract</option>'));
assert.ok(!s.includes('max-h-[300px] sm:max-h-[400px] overflow-y-auto'));
