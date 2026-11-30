import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../../src/components/Products/ProductDetailPanel.tsx',import.meta.url),'utf8');
assert.equal((s.match(/<CurrencyField /g)||[]).length,3);
assert.ok(s.includes('minimumFractionDigits: 2, maximumFractionDigits: 2'));
assert.ok(s.includes('inputMode="decimal"'));
assert.ok(s.includes('text-right tabular-nums'));
