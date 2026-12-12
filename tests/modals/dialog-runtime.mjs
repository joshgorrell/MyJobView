import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function harness(path, imports) {
  let cursor = 0, uuidSequence = 0;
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
    module, exports: module.exports, crypto: { randomUUID: () => 'fixture-line-' + (++uuidSequence) },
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

// Invoice duplication uses the normal draft writer and never copies financial,
 // customer-specific, or source-workflow metadata from the original invoice.
const copyWrites = [];
const target = { ...contact, id: 'target', full_name: 'Second Customer', street_address: '987 Second Ave', city: 'Wichita', zip_code: '67202', tax_rate: 0.075, default_payment_terms: 'net_30' };
const original = { ...contact, tax_rate: 0.0915, default_payment_terms: 'net_10' };
const copy = harness('src/components/Invoices/CreateInvoiceModal.tsx', {
  ...invoiceImports,
  '../../lib/feedback': { notify(message, options) { assert.notEqual(options.tone, 'error', message); } },
  '../../lib/taxCalculations': {
    computeInvoiceTax: ({lineItems, taxRate}) => ({taxAmount: Math.round(lineItems.reduce((total, item) => total + item.amount, 0) * taxRate * 100) / 100}),
    lookupTaxRateByZip: async () => ({combined_rate: 0.075}),
    verifyAndSubmitInvoice: async () => { throw new Error('Duplicated invoices must never auto-submit'); },
  },
  '../../lib/supabase': {supabase: {
    from(table) {
      if (table === 'contacts') {
        let id;
        const query = {select: () => query, eq: (_key, value) => {id = value; return query;}, single: async () => ({data: id === 'target' ? target : original})};
        return query;
      }
      if (table === 'tax_classifications') return {select: async () => ({data: [{id: 'material-tax',code:'material'},{id:'labor-tax',code:'labor'}]})};
      return supabase.from(table);
    },
    async rpc(name,payload) {copyWrites.push({name,payload}); return {data:'new-invoice-id'};},
    functions: {invoke() {throw new Error('Duplicated invoices must never send communications');}},
  }},
});
const source = {
  contact_id: 'customer', invoice_list_category: 'Retail', tax_environment: 'commercial', tax_project_type: 'exempt_project',
  id: 'original-invoice-id', invoice_number: 'INV-123', amount_paid: 100, project_id: 'old-project', billing_address_line1: 'Old address', tax_snapshot_id: 'old-snapshot',
  invoice_line_items: [
    {id:'old-labor', description:'Install televisions', quantity:2, unit_price:40, cost:10, sort_order:2, item_type:'labor', is_taxable:true, tax_classifications:{code:'labor'}, notes:'Private customer note'},
    {id:'old-product', description:'Television', product_id:'tv-product', sku:'TV', quantity:2, unit_price:100, cost:45, products:{cost:50,is_discontinued:false}, item_type:'material', is_taxable:true, sort_order:1, tax_classifications:{code:'material'}},
  ],
};
const seed = copy.render(source, 'buildInvoiceDuplicateSeed');
assert.equal(seed.customerId,'customer');
assert.equal(seed.designation,'retail');
assert.equal(seed.taxEnvironment,'commercial');
assert.equal(seed.taxProjectType,'general_installation_repair','Customer-specific exemption is not inherited');
assert.equal(seed.lineItems[0].description,'Television');
assert.equal(seed.lineItems[0].unit_price,100);
assert.equal(seed.lineItems[0].cost,50);
assert.equal(seed.lineItems[1].description,'Install televisions');
assert.equal(seed.lineItems[1].notes,undefined);
assert.equal(seed.lineItems[0].id,undefined);
for (const invoice_list_category of ['Monitoring','Contract Buyout','VIP','Recurring','Project']) {
  assert.throws(() => copy.render({...source, invoice_list_category},'buildInvoiceDuplicateSeed'), /Only ordinary itemized/);
}
let newInvoiceId;
const copyProps = {duplicateSeed:seed,onClose(){},onSuccess(id){newInvoiceId=id;}};
let copyTree = await copy.settle(copyProps,'CreateInvoiceModal');
assert.ok(text(copyTree).includes('Duplicate Invoice'));
assert.equal(nodes(copyTree).find(node => node.type === 'ContactSearchSelect').props.value,'customer');
assert.equal(nodes(copyTree).find(node => node.type === 'ContactSearchSelect').props.disabled,false);
assert.ok(text(copyTree).includes('123 Main St'));
assert.equal(copyWrites.length,0);
assert.equal(nodes(copyTree).some(node=>node.type==='button'&&['Submit','Submit & Email'].includes(text(node))),false);
nodes(copyTree).find(node => node.type === 'ContactSearchSelect').props.onChange('target');
copyTree = await copy.settle(copyProps,'CreateInvoiceModal');
assert.equal(nodes(copyTree).find(node=>node.type==='ContactSearchSelect').props.value,'target');
assert.ok(text(copyTree).includes('987 Second Ave'));
assert.ok(!text(copyTree).includes('123 Main St'));
assert.equal(copyWrites.length,0);
nodes(copyTree).find(node=>node.type==='button'&&text(node)==='Save Draft').props.onClick({preventDefault(){}});
await copy.settle(copyProps,'CreateInvoiceModal');
assert.equal(copyWrites.length,1);
assert.equal(copyWrites[0].name,'create_designated_manual_invoice');
assert.equal(newInvoiceId,'new-invoice-id');
const copiedInvoice = copyWrites[0].payload.p_invoice;
assert.equal(copiedInvoice.contact_id,'target');
assert.equal(copiedInvoice.billing_address_line1,'987 Second Ave');
assert.equal(copiedInvoice.jobsite_zip,'67202');
assert.equal(copiedInvoice.tax_rate,0.075);
assert.equal(copiedInvoice.tax_amount,21);
assert.equal(copiedInvoice.project_id,null);
assert.equal(copiedInvoice.sales_order_id,null);
assert.equal(copiedInvoice.bill_to_contact_id,null);
assert.equal(copiedInvoice.notes,null);
assert.equal(copiedInvoice.invoice_number,undefined);
assert.equal(copiedInvoice.amount_paid,undefined);
assert.equal(copiedInvoice.tax_snapshot_id,undefined);
const copiedLines = copyWrites[0].payload.p_line_items;
assert.equal(copiedLines.length,2);
assert.equal(copiedLines[0].product_id,'tv-product');
assert.equal(copiedLines[0].quantity,2);
assert.equal(copiedLines[0].unit_price,100);
assert.equal(copiedLines[0].tax_classification_id,'material-tax');
assert.equal(copiedLines[1].item_type,'labor');
assert.equal(copiedLines[1].tax_classification_id,'labor-tax');
assert.equal(copiedLines[1].notes,null);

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
