import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../src/components/Proposals/ProposalBuilderCompact.tsx', import.meta.url), 'utf8');
assert.ok(source.includes('setPreviewHideCosts(false); setShowPortalPreview(true);'));
assert.ok(source.includes('void loadPdfTemplates(); setShowPdfModal(true);'));
assert.ok(source.includes('previewMode={true}'));
assert.ok(source.includes('templateOverrideId={draftPreviewTemplateId && !presentation.locked ? draftPreviewTemplateId : proposal?.report_template_id ?? null}'));
console.log('Preview entry point contracts passed');

assert.ok(source.includes('Preview Saved Template'));
assert.ok(source.includes('unsaved report options not applied'));
