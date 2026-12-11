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

// The ordinary portal/presentation request must not fetch internal columns,
// even when rendering in a staff browser. This is not a direct-API RLS test.
const portal = readFileSync('src/components/Portal/PortalProposalDetail.tsx','utf8');
const details = portal.slice(portal.indexOf('async function loadProposalDetails()'), portal.indexOf('if (proposalRes.error)'));
assert.ok(!/\.select\(\s*['`"]\s*\*/.test(details), 'Portal detail must use allowlisted projections');
assert.ok(!/\b(?:cost|dealer_cost|margin|markup|internal_notes|install_notes|tech_notes)\b/.test(details), 'Internal fields must not be requested');
assert.ok(!/\bproposal\.notes\b/.test(portal), 'Only customer-facing notes should render');
assert.ok(portal.includes('proposal.customer_notes'));
console.log('Portal detail avoids wildcard requests and internal notes');
