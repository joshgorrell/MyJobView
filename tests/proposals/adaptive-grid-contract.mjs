import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../src/components/Proposals/ProposalBuilderCompact.tsx', import.meta.url), 'utf8');
assert.match(source, /containerType: 'inline-size'/);
assert.match(source, /@container \(max-width: 1199px\)/);
assert.match(source, /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
assert.doesNotMatch(source, /Proposal line items — scroll horizontally/);
assert.equal((source.match(/data-column="[^"]+" data-label="[^"]+"/g) || []).length, 13);
console.log('Adaptive grid source contracts passed');
