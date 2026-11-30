import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../../src/components/Proposals/ProposalBuilderCompact.tsx',import.meta.url),'utf8');
assert.ok(s.includes('["sku","description","manufacturer","qty"'));
assert.ok(s.includes('savedOrder.filter'));
assert.ok(s.includes('manufacturer_model_number || item.products?.sku'));
assert.ok(s.includes('th[data-column="description"] { width: 25%; }'));
assert.ok(s.includes('proposal-description-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }'));
