import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../src/components/Proposals/ProductDetailModal.tsx', import.meta.url), 'utf8');
assert.equal((source.match(/overflow-y-auto/g) || []).length, 1);
assert.doesNotMatch(source, /max-h-48 overflow-y-auto/);
assert.match(source, /sticky bottom-0 z-10/);
assert.match(source, /fixed inset-0 bg-black\/60.*z-20/);
console.log('Item editor scroll source contracts passed');
