import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const modal = readFileSync('src/components/Proposals/PreSendValidationModal.tsx','utf8');
const migration = readFileSync('supabase/migrations/20261208163000_align_proposal_validity_and_presentation.sql','utf8');
const generator = readFileSync('supabase/functions/generate-proposal-pdf/index.ts','utf8');
const fields = JSON.parse(modal.match(/const previewFields = (.+) as const;/)[1]);
assert.equal(new Set(fields.map(f=>f[0])).size, fields.length);
for (const [field,,option] of fields) {
 assert.ok(migration.includes("'"+field+"'"), 'Missing allowlist: '+field);
 assert.ok(generator.includes(option+': template.'+field), 'Missing renderer mapping: '+field);
}
console.log('Preview display field mappings agree with persistence allowlist and renderer');
