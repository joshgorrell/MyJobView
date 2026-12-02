import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../../src/components/Proposals/AddItemToAreasModal.tsx',import.meta.url),'utf8');
assert.ok(s.includes('if (model === q) return 0;'));
assert.ok(s.includes('if (model.startsWith(q)) return 1;'));
assert.ok(s.includes('modelSearchRank(a) - modelSearchRank(b)'));
assert.ok(s.includes('manufacturer_model_number || product.sku || product.name'));
assert.ok(s.includes('formatCurrency(product.unit_price'));
