import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const panel=readFileSync(new URL('../../src/components/Products/ProductDetailPanel.tsx',import.meta.url),'utf8');
const edit=readFileSync(new URL('../../src/components/Proposals/ProductDetailModal.tsx',import.meta.url),'utf8');
assert.ok(panel.includes('export function ProposalClassPicker'));
assert.ok(panel.includes('onChange(null)'));
assert.ok(panel.includes('Search classes'));
assert.ok(edit.includes('<ProposalClassPicker classes={classes}'));
assert.ok(edit.includes('disabled={saving}'));
