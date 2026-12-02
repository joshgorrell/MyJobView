import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const p=readFileSync(new URL('../../src/components/Products/ProductDetailPanel.tsx',import.meta.url),'utf8');
const a=readFileSync(new URL('../../src/components/Proposals/AddItemToAreasModal.tsx',import.meta.url),'utf8');
assert.ok(a.includes('mode="edit"\n                  compactDescription'));
assert.ok(p.includes('md:grid-cols-[9rem_minmax(0,1fr)]'));
assert.ok(p.includes('rows={compactDescription ? 2 : 5}'));
assert.ok(p.includes('<details open={!compactDescription || !isEdit}>'));
