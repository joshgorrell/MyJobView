import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../src/components/Proposals/ProposalBuilderCompact.tsx', import.meta.url), 'utf8');
assert.match(source, /proposalSettings\?\.show_classes_in_builder && room.line_items.some/);
assert.match(source, /return \(parent \|\| item\).class_id \|\| ''/);
assert.match(source, /return !left \? -1 : !right \? 1/);
assert.match(source, /Unassigned Class/);
assert.match(source, /showClassHeader && <tr>/);
console.log('Class grouping source contracts passed');
