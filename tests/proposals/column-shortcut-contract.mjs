import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../../src/components/Proposals/ProposalSettings.tsx',import.meta.url),'utf8');
const b=readFileSync(new URL('../../src/components/Proposals/ProposalBuilderCompact.tsx',import.meta.url),'utf8');
assert.doesNotMatch(b, /Customize columns/i);
assert.ok(s.includes("setActiveTab('visibility')"));
assert.ok(s.includes('moveColumn(column!.id, -1)'));
assert.ok(s.includes('moveColumn(column!.id, 1)'));
assert.ok(s.includes('saveColumnPreferences(visibleColumns, order)'));
