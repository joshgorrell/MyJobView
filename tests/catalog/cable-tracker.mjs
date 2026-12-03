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
  assert.match(source,/"SEC","AC","SH"/);
});
