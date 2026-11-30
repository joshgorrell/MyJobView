import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../src/components/Proposals/AddItemToAreasModal.tsx', import.meta.url), 'utf8');
assert.equal((source.match(/overflow-y-auto/g) || []).length, 1);
assert.doesNotMatch(source, /max-h-96 overflow-y-auto/);
assert.match(source, /sticky bottom-0 z-10/);
assert.match(source, /accessoriesTotal\) \* Math.max\(1, selectedRooms.size\)/);
console.log('Item picker scroll source contracts passed');
