import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const create = readFileSync('supabase/functions/manage-proposal-share-link/index.ts','utf8');
const view = readFileSync('supabase/functions/view-shared-proposal/index.ts','utf8');
const statuses = source => source.match(/\[(?:'sent',[^\]]+)\]\.includes\(proposal.status\)/)?.[0];
assert.ok(statuses(create));
assert.equal(statuses(create), statuses(view));
for (const field of ['is_active_revision','is_portal_visible','sent_at','expires_at']) {
 assert.ok(create.includes('proposal.'+field));
 assert.ok(view.includes('proposal.'+field));
}
assert.ok(create.includes('Number(existing.portal_version) === Number(proposal.current_portal_version ?? 1)'));
assert.ok(create.includes('const nonce = reusable ?'));
console.log('Share creation and viewing eligibility contracts agree');
