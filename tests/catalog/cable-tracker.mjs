import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source = readFileSync(new URL('../../src/components/Products/SinglePageProductForm.tsx', import.meta.url),'utf8');
test('new products opt out and edit and duplicate hydrate the prefix', () => {
  assert.match(source, /cable_prefix: '',/);
  assert.equal((source.match(/cable_prefix: data\.cable_prefix/g)||[]).length,2);
  assert.equal((source.match(/installation_video_url,\s+cable_prefix\s+\x60/g)||[]).length,2);
});
test('saving disabled tracking clears prefix and access control is available', () => {
  assert.match(source,/cable_prefix: formData\.cable_prefix \|\| null/);
  assert.match(source,/rpc\('list_cable_prefixes'\)/);
  assert.match(source,/cablePrefixes\.filter\(p=>p\.active\)/);
});

const modal=readFileSync(new URL('../../src/components/Products/ProductDetailModal.tsx',import.meta.url),'utf8');
test('modal hydrates persisted prefix and saves only selected tracking',()=>{
 assert.match(modal,/setSavedCablePrefix\(p\.cable_prefix/);
 assert.match(modal,/setDraftCablePrefix\(savedCablePrefix\)/);
 assert.match(modal,/cable_prefix: cableEnabled \? draftCablePrefix : null/);
 assert.match(modal,/Select an active cable prefix/);
 assert.match(modal,/rpc\('list_cable_prefixes'\)/);
});
