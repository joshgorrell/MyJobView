import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../../src/components/'+p,import.meta.url),'utf8');
const panel=read('Products/ProductDetailPanel.tsx');
assert.ok(panel.includes('!classes.some(option => option.name.trim().toLowerCase() === name.toLowerCase())'));
assert.ok(panel.includes('onChange(created.id)'));
for(const path of ['Proposals/AddItemToAreasModal.tsx','Proposals/ProductDetailModal.tsx'])assert.ok(read(path).includes("profile?.role === 'admin' ? handleCreateClass : undefined"));
assert.ok(read('Proposals/ClassManager.tsx').includes("createProposalClass('New Class', classes.length)"));
