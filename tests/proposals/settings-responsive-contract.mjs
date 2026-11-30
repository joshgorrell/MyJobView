import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../src/components/Proposals/ProposalSettings.tsx', import.meta.url), 'utf8');
assert.match(source, /grid grid-cols-2 min-\[400px\]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-6/);
assert.doesNotMatch(source, /overflow-x-auto scrollbar-hide/);
assert.match(source, /w-full table-fixed break-words divide-y divide-gray-200/);
console.log('Proposal settings responsive source contracts passed');
