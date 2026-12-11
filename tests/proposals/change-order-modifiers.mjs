import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const source = read('src/lib/changeOrderModifiers.ts');
const { inheritChangeOrderModifiers, excludeChangeOrderModifiers, changeOrderModifierSubtotal } =
  await import('data:text/javascript;base64,' + Buffer.from(transformSync(source, { loader: 'ts', format: 'esm' }).code).toString('base64'));

const original = Object.freeze({ misc_parts_percent: 5, project_management_percent: 2, credit_card_fee_percent: 3, custom_modifier_1_percent: 1, custom_modifier_1_label: 'Handling' });
const inherited = inheritChangeOrderModifiers(original);
assert.deepEqual(inheritChangeOrderModifiers([original]), inherited);
assert.equal(inherited.apply_misc_parts, true);
assert.equal(inherited.misc_parts_percent, 5);
assert.equal(inherited.apply_project_management, true);
assert.equal(inherited.custom_modifier_1_label, 'Handling');
assert.equal(inherited.apply_credit_card_fee, false);
assert.equal(inherited.credit_card_fee_percent, 0);
assert.equal(changeOrderModifierSubtotal(1000, inherited), 1080);

const oneCO = { ...inherited, apply_misc_parts: false };
assert.equal(changeOrderModifierSubtotal(1000, oneCO), 1030);
assert.equal(changeOrderModifierSubtotal(1000, { ...oneCO, apply_misc_parts: true, misc_parts_percent: 3 }), 1060);
assert.equal(changeOrderModifierSubtotal(1000, excludeChangeOrderModifiers(inherited)), 1000);
assert.equal(changeOrderModifierSubtotal(1000, inheritChangeOrderModifiers(original)), 1080);
assert.equal(original.misc_parts_percent, 5);
assert.equal(inherited.apply_misc_parts, true);
assert.equal(excludeChangeOrderModifiers(inherited).misc_parts_percent, 5);
assert.equal(changeOrderModifierSubtotal(-1000, inherited), -1080);
assert.equal(changeOrderModifierSubtotal(1000, inheritChangeOrderModifiers({ discount_percent: 5 })), 950);
assert.equal(changeOrderModifierSubtotal(1000, inheritChangeOrderModifiers(null)), 1000);
assert.equal(changeOrderModifierSubtotal(1000, inheritChangeOrderModifiers([])), 1000);
assert.equal(changeOrderModifierSubtotal(1000, inheritChangeOrderModifiers({ misc_parts_percent: 0 })), 1000);

// Both launch paths must save the independent snapshot at creation; the same
// calculation must be used in the wizard preview and insert.
const create = read('src/components/Production/CreateChangeOrderModal.tsx');
assert.match(create, /inheritChangeOrderModifiers\(data\.proposal\?\.proposal_settings\)/);
assert.match(create, /setOriginalModifiers\(inherited\);\s*setModifiers\(\{ \.\.\.inherited \}\)/);
assert.equal((create.match(/\.\.\.modifiers,\n/g) || []).length, 2);
assert.match(create, /changeOrderModifierSubtotal\(baseSubtotal, modifiers\)/);
assert.match(create, /changeOrderModifierSubtotal\(calcBase, modifiers\)/);
assert.match(create, /\[isOpen, selectedSalesOrder\]/);
assert.match(create, /if \(!isCurrent\(\)\) return/);
assert.match(create, /disabled=\{loading \|\| !title \|\| !orderReady\}/);
assert.match(create, /setModifiers\(\{ \.\.\.originalModifiers \}\)/);
assert.match(create, /excludeChangeOrderModifiers\(current\)/);
const builder = read('src/components/Proposals/ProposalBuilderCompact.tsx');
// The same dialog serves proposals and COs, but proposal_settings has no
// apply_* columns. Exercise its actual save handler in both modes.
const modalSave = builder.match(/  const handleSave = (async \(\) => \{[\s\S]*?\n  \});\n\n  return \(/);
assert.ok(modalSave, 'Expected the pricing modifier modal save handler');
const modalState = {
  discountPercent: 1, pmPercent: 2, designPercent: 3, systemDesignPercent: 4,
  miscPartsPercent: 5, custom1Label: 'Handling', custom1Percent: 6,
  custom2Label: '', custom2Percent: 0, applyDiscount: true, applyPm: true,
  applyDesign: true, applySystemDesign: true, applyMiscParts: false,
  applyCustom1: true, applyCustom2: false,
};
const runModalSave = new Function('showApplyToggles', 'onSave', 'setSaving',
  ...Object.keys(modalState), `return (${modalSave[1]})();`);
const expectedProposal = {
  discount_percent: 1, project_management_percent: 2, project_design_percent: 3,
  system_design_percent: 4, misc_parts_percent: 5, custom_modifier_1_label: 'Handling',
  custom_modifier_1_percent: 6, custom_modifier_2_label: null, custom_modifier_2_percent: 0,
};
for (const isCO of [false, true]) {
  let saved;
  await runModalSave(isCO, async payload => { saved = payload; }, () => {}, ...Object.values(modalState));
  assert.deepEqual(saved, isCO ? {
    ...expectedProposal, apply_discount: true, apply_project_management: true,
    apply_project_design: true, apply_system_design: true, apply_misc_parts: false,
    apply_custom_modifier_1: true, apply_custom_modifier_2: false,
  } : expectedProposal);
}
assert.match(builder, /proposal=\{isCoMode \? coRecord :/);
assert.match(builder, /\.eq\('id', changeOrderId\)\s*\.eq\('status', 'draft'\)\s*\.eq\('is_locked', false\)/);
assert.match(builder, /await updateCOTotals\(changeOrderId, onCORefresh\)/);
assert.match(builder, /onClick=\{excludeAll\}/);
assert.match(builder, /onClick=\{resetOriginal\}/);
assert.match(builder, /CO total:.*coRecord\.change_amount/);
assert.match(builder, /Promise\.all\(\[loadCOLineItems\(changeOrderId\), loadCORecord\(\)\]\)/);
assert.doesNotMatch(builder, /ccFeeAmount|ccFeePercent/);
const settings = read('src/components/Proposals/ProposalSettings.tsx');
assert.doesNotMatch(settings, /Credit Card Fee %/);
assert.match(settings, /credit_card_fee_percent: 0,/);
// The existing tax breakdown must not treat a legacy payment-method rate as
// an additional project modifier. Exercise the real report calculation.
const taxReport = read('src/components/Proposals/ProposalTaxReport.tsx');
const reportModifierCalculation = taxReport.match(/let discountPercent = [\s\S]*?const netModifierPercent\s*=[\s\S]*?;/);
assert.ok(reportModifierCalculation);
const reportModifierPercent = new Function('settingsData', 'proposalData',
  `${reportModifierCalculation[0]}\nreturn netModifierPercent;`);
assert.equal(reportModifierPercent({ misc_parts_percent: 5, credit_card_fee_percent: 3 }, {}), 5);
assert.equal(reportModifierPercent({ credit_card_fee_percent: 3 }, {}), 0);
console.log('Change order modifier inheritance, independent overrides, pricing and draft-only save contracts passed');
