import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../src/components/Proposals/ProposalBuilderCompact.tsx', import.meta.url), 'utf8');
assert.match(source, /data\.column_settings\.columnOrder/);
assert.match(source, /column_settings: \{ visibleColumns: Array\.from\(columns\), columnOrder \}/);
assert.equal((source.match(/columnOrder\.filter\(id => visibleColumns\.has\(id\)\)\.map/g) || []).length, 2);
assert.match(source, /savedOrder\.filter/);
console.log('Proposal column order source contracts passed');
