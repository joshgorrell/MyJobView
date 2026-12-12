import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function harness(path, imports) {
  let cursor = 0;
  const values = [], deps = [], effects = [], errors = [];
  const react = {
    useState(initial) { const i = cursor++; if (!(i in values)) values[i] = typeof initial === 'function' ? initial() : initial; return [values[i], value => { values[i] = typeof value === 'function' ? value(values[i]) : value; }]; },
    useRef(initial) { const i = cursor++; return values[i] ||= { current: initial }; },
    useCallback(fn) { cursor++; return fn; },
    useEffect(fn, next) { const i = cursor++; if (!deps[i] || next.some((value, j) => value !== deps[i][j])) { deps[i] = next; effects.push(fn); } },
  };
  const jsx = (type, props) => ({ type, props });
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    window: { setTimeout, clearTimeout },
    module, exports: module.exports, crypto: { randomUUID: () => 'fixture-line' },
    console: { error(...args) { errors.push(args); } },
    require(name) {
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
      if (name === 'lucide-react') return new Proxy({}, { get: (_, key) => key });
      if (name in imports) return imports[name];
      throw new Error(`Unmocked import: ${name}`);
    },
  });
  return {
    render(props, name) { cursor = 0; return module.exports[name](props); },
    async settle(props, name) {
      let tree;
      for (let i = 0; i < 4; i++) {
        tree = this.render(props, name);
        for (const effect of effects.splice(0)) effect();
        await new Promise(setImmediate);
      }
      assert.deepEqual(errors, [], 'Dialog effects must complete without runtime errors');
      return tree;
    },
  };
}
function nodes(tree) { if (!tree || typeof tree !== 'object') return []; if (Array.isArray(tree)) return tree.flatMap(nodes); return [tree, ...nodes(tree.props?.children)]; }
function text(tree) { if (Array.isArray(tree)) return tree.map(text).join(''); if (!tree || typeof tree !== 'object') return tree == null ? '' : String(tree); return text(tree.props?.children); }
const contact = { id: 'customer', first_name: 'Ada', last_name: 'Customer', full_name: 'Ada Customer', street_address: '123 Main St', city: 'Topeka', state: 'KS', zip_code: '66603', email: 'fixture@example.test' };
const file = { id: 'file', file_name: 'Plan.pdf', file_type: 'application/pdf', file_size: 1024, storage_path: 'fixture/plan.pdf', uploaded_at: '2026-10-16', uploaded_by: 'owner' };
const mutations = [];
const supabase = {
  from(table) {
    let single = false, deleting = false;
    const query = new Proxy({}, { get(_, key) {
      if (key === 'then') return (resolve, reject) => {
        if (deleting) mutations.push({ table, action: 'delete' });
        return Promise.resolve({ data: deleting ? null : single ? contact : table === 'file_attachments' ? [file] : [], error: null }).then(resolve, reject);
      };
      return () => { if (key === 'single' || key === 'maybeSingle') single = true; if (key === 'delete') deleting = true; return query; };
    } });
    return query;
  },
  storage: { from: () => ({ remove: async paths => { mutations.push({ paths }); return { error: null }; } }) },
};
const feedback = { notify() { throw new Error('Unexpected error feedback'); } };
const invoiceImports = {
  '../Shared/SalesTaxLabel': { SalesTaxLabel: 'SalesTaxLabel' },
  '../Shared/AddressAutocomplete': { AddressAutocomplete: 'AddressAutocomplete', AddressMapLink: 'AddressMapLink' },
  '../../lib/documentPriceSnapshot': { snapshotDocumentLine: line => ({ ...line, amount: Math.round(line.unit_price * line.quantity * 100) / 100 }) },
  '../../lib/feedback': feedback, '../../lib/supabase': { supabase },
  '../../contexts/AuthContext': { useAuth: () => ({ companySettings: { id: 'company' } }) },
  '../../lib/utils': { formatCurrency: value => `$${value}` },
  '../../lib/taxCalculations': { computeInvoiceTax: () => ({ taxAmount: 0 }), lookupTaxRateByZip: async () => ({ combined_rate: 0.0915 }) },
  '../../lib/dealerTax': { useDealerTaxFallback: () => null },
  '../../lib/customerZip': { confirmCustomerInformation: async () => true, validCustomerZip: value => /^\d{5}(?:-\d{4})?$/.test(value ?? '') },
  '../Products/ProductStatusNotice': { default: 'ProductStatusNotice' },
  '../Shared/ContactSearchSelect': { ContactSearchSelect: 'ContactSearchSelect' },
  '../Proposals/InlineProductSearch': { default: 'InlineProductSearch' },
  '../Proposals/packageProposalRows': { buildPackageLines() { throw new Error('Unexpected package selection'); } },
  './InvoiceCatalogBrowser': { default: 'InvoiceCatalogBrowser' },
  '../Shared/TaxRulesBadge': { TaxRulesBadge: 'TaxRulesBadge' },
};
const invoice = harness('src/components/Invoices/CreateInvoiceModal.tsx', invoiceImports);
const invoiceProps = { contactId: 'customer', onClose() {}, onSuccess() {} };
let tree = await invoice.settle(invoiceProps, 'CreateInvoiceModal');
assert.ok(text(tree).includes('Ada Customer'));
assert.ok(text(tree).includes('123 Main St'));
nodes(tree).find(node => node.props?.title === 'Edit billing address').props.onClick();
tree = invoice.render(invoiceProps, 'CreateInvoiceModal');
nodes(tree).find(node => node.type === 'input' && node.props.placeholder === 'Billing name...').props.onChange({ target: { value: 'Customer Accounts' } });
tree = invoice.render(invoiceProps, 'CreateInvoiceModal');
assert.equal(nodes(tree).find(node => node.type === 'input' && node.props.placeholder === 'Billing name...').props.value, 'Customer Accounts');
nodes(tree).find(node => node.type === 'AddressAutocomplete' && node.props.placeholder === 'Street address...').props.onChange('456 Fixture Ave', { city: 'Wichita', state: 'KS', zip: '67202-1600' });
tree = invoice.render(invoiceProps, 'CreateInvoiceModal');
const updatedAddress = nodes(tree).find(node => node.type === 'AddressAutocomplete' && node.props.placeholder === 'Street address...');
assert.equal(updatedAddress.props.value, '456 Fixture Ave');
assert.equal(updatedAddress.props.mapAddress.city, 'Wichita');
assert.equal(updatedAddress.props.mapAddress.state, 'KS');
assert.equal(updatedAddress.props.mapAddress.zip, '67202-1600');
assert.equal(mutations.length, 0, 'Editing billing details must not create or submit an invoice');

// The jobsite editor must remain separate from billing, and location choices cannot
// save or submit an invoice just by picking a Google suggestion.
const editLocation = () => nodes(tree).find(node => node.props?.['aria-label'] === 'Edit invoice location address');
const street = () => nodes(tree).find(node => node.type === 'AddressAutocomplete' && node.props.id === 'invoice-location-street');
editLocation().props.onClick();
tree = invoice.render(invoiceProps, 'CreateInvoiceModal');
assert.equal(editLocation().props['aria-expanded'], true);
assert.equal(street().props.value, '123 Main St');
assert.equal(street().props.mapAddress.zip, '66603');
assert.equal(nodes(tree).find(node => node.type === 'button' && text(node) === 'Save Draft').props.disabled, true);
street().props.onChange('Manual street');
tree = invoice.render(invoiceProps, 'CreateInvoiceModal');
assert.equal(street().props.mapAddress.zip, '66603', 'Manual street editing retains manually editable city/state/ZIP');
street().props.onChange('New construction', { city: 'Wichita', state: 'KS' });
tree = invoice.render(invoiceProps, 'CreateInvoiceModal');
assert.equal(street().props.mapAddress.zip, '', 'A new Google selection without ZIP must clear the old ZIP');
await nodes(tree).find(node => node.type === 'button' && text(node) === 'Use for This Invoice').props.onClick();
tree = invoice.render(invoiceProps, 'CreateInvoiceModal');
assert.ok(text(tree).includes('Enter a street address, city, two-letter state, and valid ZIP.'));
street().props.onChange('789 Fixture Ave', { city: 'Wichita', state: 'KS', zip: '67202-1600' });
tree = invoice.render(invoiceProps, 'CreateInvoiceModal');
await nodes(tree).find(node => node.type === 'button' && text(node) === 'Use for This Invoice').props.onClick();
tree = await invoice.settle(invoiceProps, 'CreateInvoiceModal');
assert.equal(editLocation().props['aria-expanded'], false);
assert.equal(street(), undefined);
assert.ok(text(tree).includes('789 Fixture Ave, Wichita, KS, 67202-1600'));
assert.equal(nodes(tree).find(node => node.type === 'AddressMapLink' && node.props.address === '789 Fixture Ave').props.zip, '67202-1600');
assert.equal(mutations.length, 0, 'Invoice-only location does not update a customer or create an invoice');
editLocation().props.onClick();
tree = invoice.render(invoiceProps, 'CreateInvoiceModal');
street().props.onChange('Discard this edit');
tree = invoice.render(invoiceProps, 'CreateInvoiceModal');
editLocation().props.onClick();
tree = invoice.render(invoiceProps, 'CreateInvoiceModal');
assert.ok(text(tree).includes('789 Fixture Ave, Wichita, KS, 67202-1600'), 'Cancel retains the saved invoice-only address');

const retailSaves = [];
const warnings = [];
const walkInCustomer = { id: 'walk-in', first_name: 'Walk-in', last_name: 'Customer', full_name: 'Walk-in Customer' };
const retail = harness('src/components/Invoices/CreateInvoiceModal.tsx', {
  ...invoiceImports,
  '../../lib/feedback': { notify(message, options) { assert.notEqual(options.tone, 'error', message); } },
  '../../lib/dealerTax': { useDealerTaxFallback: () => ({
    rate: 0.0935, address: { street: '1 Dealer St', city: 'Topeka', state: 'KS', zip: '66603' },
  }) },
  '../../lib/customerZip': {
    ...invoiceImports['../../lib/customerZip'],
    confirmCustomerInformation: async (id, options) => { warnings.push({ id, ...options }); return true; },
  },
  '../../lib/supabase': { supabase: {
    from(table) {
      if (table !== 'contacts') return supabase.from(table);
      const query = { select: () => query, eq: () => query, single: async () => ({ data: walkInCustomer }) };
      return query;
    },
    async rpc(name, payload) { retailSaves.push({ name, payload }); return { data: 'walk-in-invoice' }; },
  } },
});
const retailProps = { ...invoiceProps, contactId: 'walk-in' };
let retailTree = await retail.settle(retailProps, 'CreateInvoiceModal');
nodes(retailTree).find(node => node.props?.placeholder === 'Description *').props.onChange({ target: { value: 'Replacement part' } });
retailTree = retail.render(retailProps, 'CreateInvoiceModal');
nodes(retailTree).find(node => node.type === 'button' && text(node) === 'Save Draft').props.onClick({ preventDefault() {} });
await retail.settle(retailProps, 'CreateInvoiceModal');
assert.equal(retailSaves.length, 0, 'A standalone invoice needs a designation before saving');
retailTree = retail.render(retailProps, 'CreateInvoiceModal');
nodes(retailTree).find(node => node.props?.id === 'invoice-designation').props.onChange({ target: { value: 'retail' } });
retailTree = retail.render(retailProps, 'CreateInvoiceModal');
nodes(retailTree).find(node => node.type === 'button' && text(node) === 'Save Draft').props.onClick({ preventDefault() {} });
await retail.settle(retailProps, 'CreateInvoiceModal');
assert.equal(warnings.length, 1);
assert.equal(warnings[0].rate, 0.0935);
assert.equal(warnings[0].fallback, true);
assert.equal(retailSaves[0].name, 'create_designated_manual_invoice');
assert.equal(retailSaves[0].payload.p_designation, 'retail');
assert.equal(retailSaves[0].payload.p_invoice.billing_zip, null);
assert.equal(retailSaves[0].payload.p_invoice.jobsite_zip, '66603');
assert.equal(retailSaves[0].payload.p_invoice.tax_rate, 0.0935);

let deleted = 0;
const attachments = harness('src/components/FileUpload/FileAttachmentsList.tsx', {
  '../../lib/feedback': feedback, '../../lib/supabase': { supabase }, '../ui/ConfirmModal': { default: 'ConfirmModal' },
});
const attachmentProps = { contextType: 'proposal', contextId: 'proposal', canDelete: true, onFileDeleted: () => deleted++ };
tree = await attachments.settle(attachmentProps, 'FileAttachmentsList');
nodes(tree).find(node => node.props?.title === 'Delete').props.onClick();
tree = attachments.render(attachmentProps, 'FileAttachmentsList');
let confirmation = nodes(tree).find(node => node.type === 'ConfirmModal');
assert.equal(confirmation.props.isOpen, true);
assert.ok(confirmation.props.message.includes('Plan.pdf'));
assert.equal(mutations.length, 0, 'Opening confirmation must not delete anything');
confirmation.props.onCancel();
tree = attachments.render(attachmentProps, 'FileAttachmentsList');
assert.equal(nodes(tree).find(node => node.type === 'ConfirmModal').props.isOpen, false);
assert.equal(mutations.length, 0);
nodes(tree).find(node => node.props?.title === 'Delete').props.onClick();
tree = attachments.render(attachmentProps, 'FileAttachmentsList');
await nodes(tree).find(node => node.type === 'ConfirmModal').props.onConfirm();
assert.equal(mutations.length, 2, 'Confirmation removes the stored file and its attachment row');
assert.equal(deleted, 1);
console.log('Invoice billing state/editing and file-delete confirmation/cancel/complete pass without runtime errors.');
