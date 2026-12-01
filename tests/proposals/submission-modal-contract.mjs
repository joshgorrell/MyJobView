import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const modal = readFileSync(new URL('../../src/components/Proposals/PreSendValidationModal.tsx', import.meta.url), 'utf8');
const builder = readFileSync(new URL('../../src/components/Proposals/ProposalBuilderCompact.tsx', import.meta.url), 'utf8');
assert.ok(existsSync(new URL('../../public/MJV_icon.PNG', import.meta.url)));
assert.ok(modal.includes('src="/MJV_icon.PNG"'));
assert.ok(modal.includes('[customerName, proposalTitle].filter(Boolean)'));
assert.ok(modal.indexOf('Proposal Template') < modal.indexOf('Viewable in Customer Portal'));
assert.ok(modal.indexOf('Viewable in Customer Portal') < modal.indexOf('>Delivery</h3>'));
assert.ok(modal.includes('visibleInPortal && (canCopyLink || linkActivated)'));
assert.ok(!modal.includes('handleActivateLink'));
assert.ok(modal.includes('onClick={() => void handleSend()}'));
assert.ok(modal.includes('proposal_approval_days'));
assert.ok(modal.indexOf('Proposal Expiration') > modal.indexOf('>Delivery</h3>'));
assert.ok(builder.includes("Boolean(proposal.is_portal_visible) : true"));
console.log('Proposal submission source contracts passed');

assert.ok(modal.includes('max-h-[40dvh] md:max-h-none md:w-72'), 'Mobile settings must leave room for document preview');
assert.ok(modal.includes('disabled={locked || savingCopy} onClick={() => setTemplateOverrides({})}>Discard changes'), 'Submitted settings cannot be discarded');
