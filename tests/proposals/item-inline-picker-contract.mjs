import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../../src/components/Proposals/ProductDetailModal.tsx',import.meta.url),'utf8');
for(const kind of ['room','class']){
 assert.ok(s.includes('Search or create '+kind+'...'));
 assert.ok(s.includes("createChoice('"+kind+"')"));
 assert.ok(s.includes("openPicker === '"+kind+"'"));
}
assert.match(s,/eq\('id', lineItem\.proposal_id\)/);
assert.match(s,/organization_id: proposal\.organization_id/);
assert.match(s,/setRoomId\(data\.id\)/);
assert.match(s,/handlePanelChange\('classId', data\.id\)/);
assert.match(s,/creatingChoiceRef\.current/);
assert.doesNotMatch(s,/<select id="proposal-item-(room|class)"/);
console.log('Item editor inline room/class source contracts passed');
