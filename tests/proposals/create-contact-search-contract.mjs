import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../../src/components/Proposals/CreateProposalModal.tsx',import.meta.url),'utf8');
assert.ok(s.includes('if (!q) { setLoading(false); return; }'));
assert.ok(s.includes('request === searchRequestRef.current'));
assert.ok(s.includes('searchResults.slice(0, 4)'));
assert.ok(s.includes('{searchQuery.trim() && <div'));
console.log('Contact search contracts passed');
