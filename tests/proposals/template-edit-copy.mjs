import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../../src/components/Proposals/ProposalBuilderCompact.tsx', import.meta.url), 'utf8');
const editor = source.slice(source.indexOf('{/* Save Template Modal */}'), source.indexOf('{/* Copy to Areas Modal */}'));
const save = source.slice(source.indexOf('async function saveAsTemplate()'), source.indexOf('async function deleteTemplate('));
assert.match(source, /setEditingReportTemplateId\(template\.id\);\s*setNewTemplateName\(template\.name\)/);
assert.match(source, /setEditingReportTemplateId\(null\);\s*setNewTemplateName\(''\)/);
assert.match(save, /const isEditing = editingReportTemplateId && pdfTemplates\.find/);
assert.match(save, /if \(editingReportTemplateId && !isEditing\) throw/);
assert.match(save, /\.update\(templateData\)\s*\.eq\('id', editingReportTemplateId\)/);
assert.match(editor, /const isEditing = editingReportTemplateId !== null/);
assert.doesNotMatch(editor, /!newTemplateName\)\s*\{/);
assert.match(editor, /disabled=\{isEditing \|\| !canManageCompanyTemplates\}/);
assert.doesNotMatch(editor, /max-h-\[70vh\] overflow-y-auto/);
console.log('Template edit/copy source contract passed');
