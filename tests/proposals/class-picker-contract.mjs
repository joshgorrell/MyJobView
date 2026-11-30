import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../src/components/Products/ProductDetailPanel.tsx', import.meta.url), 'utf8');
assert.match(source, /classes.filter\(option => option.name.toLowerCase\(\).includes/);
assert.match(source, /aria-label="Search classes"/);
assert.match(source, /onChange\?\.\('classId', null\)/);
assert.ok(source.indexOf('>Unassigned Class</button>') < source.indexOf('{classChoices.map'));
assert.match(source, /onChange\?\.\('classId', option.id\)/);
console.log('Class picker source contracts passed');
