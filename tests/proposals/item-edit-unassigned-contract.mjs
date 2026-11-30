import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../src/components/Proposals/ProductDetailModal.tsx', import.meta.url), 'utf8');
assert.ok(source.includes('changes.room_id = roomId || null;'));
assert.ok(source.includes("'room_id' in changes && roomId && !rooms.some"));
assert.ok(source.includes('.update({ room_id: changes.room_id })'));
assert.ok(source.indexOf('<option value="">Unassigned</option>') < source.indexOf('{rooms.map(room => <option'));
console.log('Optional reassignment source contracts passed');
