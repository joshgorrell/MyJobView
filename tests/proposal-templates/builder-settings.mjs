import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

const source = await readFile('src/components/Proposals/ProposalBuilderCompact.tsx', 'utf8');
const ast = ts.createSourceFile('builder.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function handler(name, sourceAst = ast) {
  let node;
  function visit(current) {
    if (ts.isFunctionDeclaration(current) && current.name?.text === name) node = current;
    ts.forEachChild(current, visit);
  }
  visit(sourceAst);
  assert.ok(node, `Actual builder handler ${name} exists`);
  return ts.transpileModule(node.getText(sourceAst).replace(/^export\s+/, ''), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
}
const apply = handler('applyTemplateSettings');
for (const sku of [true, false]) for (const model of [true, false]) {
  let options;
  const context = vm.createContext({ setPdfDisplayOptions: value => { options = value; }, template: {
    show_sku: sku, show_model_number: model, show_item_color: false, color_scheme: 'default',
    show_installed_price: false, show_labor_total: true, show_labor_hours: false, show_subtotal: true,
  } });
  vm.runInContext(`${apply}; applyTemplateSettings(template)`, context);
  assert.equal(options.showSKU, sku);
  assert.equal(options.showModelNumber, model);
  assert.equal(options.showColor, false);
  assert.equal(options.showInstalledPrice, false);
  assert.equal(options.showLaborPerLine, true);
}
const load = handler('loadPdfTemplates');
async function loadCase({ preferred, saved, personal, rows } = {}) {
  const templates = rows ?? [
    { id: 'company', is_default: true, is_personal: false },
    { id: 'personal', is_personal: true },
    { id: 'new', is_personal: true },
  ];
  let selected = 'stale', applied;
  const query = {
    select() { return query; }, or() { return query; }, order() { return query; },
    then(resolve) { resolve({ data: templates, error: null }); },
  };
  const context = vm.createContext({
    profile: { id: 'creator', default_proposal_report_template_id: personal },
    proposal: { report_template_id: saved },
    preferred, supabase: { from: () => query }, setPdfTemplates() {},
    setSelectedTemplateId: id => { selected = id; },
    applyTemplateSettings: template => { applied = template.id; },
    notify() {}, console,
  });
  await vm.runInContext(`${load}; loadPdfTemplates(preferred)`, context);
  return { selected, applied };
}
assert.deepEqual(await loadCase({ preferred: 'new', saved: 'company', personal: 'personal' }), { selected: 'new', applied: 'new' });
assert.deepEqual(await loadCase({ saved: 'company', personal: 'personal' }), { selected: 'company', applied: 'company' });
assert.deepEqual(await loadCase({ personal: 'personal' }), { selected: 'personal', applied: 'personal' });
assert.deepEqual(await loadCase({ personal: 'deleted' }), { selected: 'company', applied: 'company' });
assert.deepEqual(await loadCase({ saved: 'deleted' }), { selected: null, applied: undefined });
assert.deepEqual(await loadCase({ preferred: 'deleted' }), { selected: null, applied: undefined });
assert.deepEqual(await loadCase({ rows: [] }), { selected: null, applied: undefined });

const save = handler('saveAsTemplate');
async function saveCase({ personal = true, admin = false, existing = null, edit = false, hidePrices = false } = {}) {
  const calls = [], notices = [];
  let reloadedId;
  const query = table => {
    const q = { select() { return q; }, eq(field, value) { calls.push({ table, filter: [field, value] }); return q; },
      single: async () => ({ data: { id: table === 'company_settings' ? 'current-company' : 'new' }, error: null }),
      insert(data) { calls.push({ table, operation: 'insert', data }); return q; },
      update(data) { calls.push({ table, operation: 'update', data }); return q; }, then(resolve) { resolve({ error: null }); },
    };
    return q;
  };
  const context = vm.createContext({
    newTemplateName: ' Current settings ', newTemplateDescription: '', newTemplateIsPersonal: personal,
    canManageCompanyTemplates: admin, profile: { id: 'creator', organization_id: 'org' },
    selectedTemplateId: existing?.id ?? null, editingReportTemplateId: edit ? existing?.id ?? 'missing' : null, pdfTemplates: existing ? [existing] : [],
    pdfDisplayOptions: { showSKU: false, showModelNumber: true, showColor: true, showInstalledPrice: true, showLaborPerLine: false, hideAllPrices: hidePrices },
    supabase: { from: query }, setSavingTemplate() {}, setShowSaveTemplateModal() {}, setNewTemplateName() {},
    setNewTemplateDescription() {}, setNewTemplateIsPersonal() {}, loadPdfTemplates(id) { reloadedId = id; },
    notify: message => notices.push(message), console,
  });
  await vm.runInContext(`${save}; saveAsTemplate()`, context);
  return { calls, notices, reloadedId, write: calls.find(c => c.operation) };
}
let result = await saveCase();
assert.equal(result.write.operation, 'insert');
assert.equal(result.reloadedId, 'new');
assert.equal(result.write.data.show_sku, false);
assert.equal(result.write.data.show_model_number, true);
assert.equal(result.write.data.show_item_color, true);
assert.equal(result.write.data.show_installed_price, true);
assert.equal(result.write.data.show_labor_total, false);
assert.equal(result.write.data.organization_id, 'org');
assert.equal(result.write.data.company_id, 'current-company');
assert.ok(result.calls.some(c => c.table === 'company_settings' && c.filter?.[0] === 'organization_id' && c.filter[1] === 'org'));
result = await saveCase({ edit: true, existing: { id: 'legacy', created_by: 'creator', company_id: null, is_personal: true, is_default: false } });
assert.equal(result.write.operation, 'update');
assert.equal(result.reloadedId, 'legacy');
for (const key of ['organization_id', 'company_id', 'created_by', 'is_personal', 'is_default', 'color_scheme']) assert.ok(!(key in result.write.data), `${key} remains immutable on updates`);
result = await saveCase({ personal: false });
assert.equal(result.calls.length, 0);
assert.match(result.notices[0], /administrators/);
result = await saveCase({ personal: false, admin: true });
assert.equal(result.write.data.is_personal, false);
result = await saveCase({ personal: false, admin: true, existing: { id: 'mine', created_by: 'creator', is_personal: true } });
assert.equal(result.write.operation, 'insert', 'Save as Template creates a new copy even when a template is selected');
result = await saveCase({ existing: { id: 'mine', created_by: 'creator', is_personal: true } });
assert.equal(result.write.operation, 'insert', 'Save as Template never overwrites the selected personal template');
result = await saveCase({ edit: true, personal: false, admin: true, existing: { id: 'mine', created_by: 'creator', is_personal: true } });
assert.equal(result.write, undefined, 'Explicit edit cannot change scope');
result = await saveCase({ edit: true });
assert.equal(result.write, undefined, 'Missing edit target never falls back to insert');
result = await saveCase({ hidePrices: true });
assert.equal(result.write.data.show_installed_price, false);
assert.equal(result.write.data.show_labor_total, false);
console.log('Actual builder handlers preserve independent model/SKU/color/installed/labor flags, enforce company permissions and preserve template ownership.');

// Exercise the existing unified product/package search predicates.
const searchSource = await readFile('src/components/Proposals/InlineProductSearch.tsx', 'utf8');
const searchAst = ts.createSourceFile('search.tsx', searchSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const packageContext = vm.createContext({});
vm.runInContext(handler('matchesPackageSearch', searchAst) + handler('isSelectablePackage', searchAst), packageContext);
const matchPackage = packageContext.matchesPackageSearch;
const selectable = packageContext.isSelectablePackage;
const validPackage = { is_active: true, package_name: 'Patio Audio', package_sku: null, description: 'Outdoor speakers', items: [{ quantity: 2, product: { is_active: true } }] };
assert.equal(matchPackage(validPackage, '  PATIO '), true);
assert.equal(matchPackage(validPackage, 'outdoor'), true);
assert.equal(matchPackage({ ...validPackage, package_sku: 'PKG-12' }, 'pkg-12'), true);
assert.equal(matchPackage(validPackage, 'no match'), false);
assert.equal(matchPackage(validPackage, '  '), false);
assert.equal(selectable(validPackage), true);
assert.equal(selectable({ ...validPackage, is_active: false }), false);
assert.equal(selectable({ ...validPackage, items: [] }), false);
assert.equal(selectable({ ...validPackage, items: [{ quantity: 1 }] }), false);
assert.equal(selectable({ ...validPackage, items: [{ quantity: 0, product: { is_active: true } }] }), false);
assert.equal(selectable({ ...validPackage, items: [{ quantity: 1, product: { is_active: false } }] }), false);
console.log('Unified search package name, SKU, description and usable component checks passed.');

// Exercise actual add-item save handler without a live database.
const addSource = await readFile('src/components/Proposals/AddItemToAreasModal.tsx', 'utf8');
const addAst = ts.createSourceFile('add.tsx', addSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const phaseSource = await readFile('src/components/Products/AdditionalLaborPhases.tsx', 'utf8');
const phaseAst = ts.createSourceFile('phases.tsx', phaseSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const phaseHandlers = handler('validAdditionalLaborPhases', phaseAst) + handler('snapshotAdditionalLabor', phaseAst);
const appendSource = await readFile('src/components/Proposals/insertProposalItemsAtEnd.ts', 'utf8');
const appendAst = ts.createSourceFile('append.ts', appendSource, ts.ScriptTarget.Latest, true);
const appendHandler = handler('insertProposalItemsAtEnd', appendAst);
const roomMaxOrders = new Map([['living', 9999], ['patio', 25], ['room-a', 18], ['room-b', 9999]]);

function itemOrderDatabase(writes, insertError = null, readError = null) {
  return {
    from(table) {
      let roomId;
      return {
        select(columns) { assert.equal(columns, 'sort_order'); return this; },
        eq(column, value) {
          if (column === 'room_id') roomId = value;
          else assert.deepEqual([column, value], ['proposal_id', 'proposal']);
          return this;
        },
        is(column, value) { assert.equal(column, 'room_id'); roomId = value; return this; },
        order(column, options) {
          assert.equal(column, 'sort_order');
          assert.equal(options.ascending, false);
          assert.equal(options.nullsFirst, false);
          return this;
        },
        limit(count) { assert.equal(count, 1); return this; },
        async maybeSingle() {
          assert.notEqual(roomId, undefined, 'Read the maximum for the destination only');
          const max = roomMaxOrders.get(roomId);
          return { data: max == null ? null : { sort_order: max }, error: readError };
        },
        async insert(rows, options) {
          writes.push({ table, rows, options });
          return { error: insertError };
        },
      };
    },
  };
}

async function addCase(rooms, fail = false, additionalLabor = [], readError = null) {
  const writes = [], messages = []; let saved = false, added = false, sequence = 0;
  const context = vm.createContext({
    additionalLabor, laborPhases: [{id:'programming', name:'Programming', default_price:125}],
    selectedProduct: {id:'product'}, saving:false, saved:false, itemSaveLock:{current:false}, proposalId:'proposal', selectedRooms:new Set(rooms),
    form:{description:'Speaker',quantity:2,unit:'ea',unit_price:100,cost:50,class_id:'class',labor_hours:1,labor_rate:75,labor_phase_id:'phase',item_type:'material',display_mode:'bundle',is_taxable:true},
    pendingAccessories:[{product:{id:'accessory',unit:'ea'},quantity:3,unit_price:10,cost:5,description:'Mount'}],
    crypto:{randomUUID:()=> 'parent-'+(++sequence)}, supabase: itemOrderDatabase(writes, fail ? { message: 'test failure' } : null, readError),
    setSaving(){},setSaved(value){saved=value},notify(message){messages.push(message)},setTimeout(fn){fn()},onItemsAdded(){added=true},
  });
  await vm.runInContext(appendHandler + phaseHandlers + handler('handleSave',addAst)+'; Promise.all([handleSave(), handleSave()])',context);
  return {writes,messages,saved,added};
}
for (const rooms of [[],['living','patio']]) {
  const {writes,saved,added}=await addCase(rooms);
  assert.equal(writes.length,1);assert.equal(writes[0].options.defaultToNull,false);assert.equal(saved,true);assert.equal(added,true);
  const rows=writes[0].rows;assert.equal(rows.length,Math.max(rooms.length,1)*2);
  for(let i=0;i<rows.length;i+=2){const [parent,child]=rows.slice(i,i+2);assert.equal(parent.room_id,rooms[i/2]??null);assert.equal(child.room_id,parent.room_id);assert.equal(child.parent_item_id,parent.id);assert.equal(parent.class_id,'class');assert.equal(parent.line_total,200);assert.equal(parent.labor_total,150);assert.equal(child.line_total,30);}
  assert.deepEqual(Array.from(rows, row => row.sort_order), rooms.length ? [10000, 10001, 26, 27] : [0, 1]);
  if(rooms.length>1)assert.notEqual(rows[0].id,rows[2].id);
}
const failedAdd=await addCase(['living','patio'],true);assert.equal(failedAdd.writes.length,1);assert.equal(failedAdd.saved,false);assert.equal(failedAdd.added,false);assert.match(failedAdd.messages[0],/test failure/);
console.log('Multi-room item and accessory save uses a single batch, preserves totals and reports failure without success callback.');
const failedRead = await addCase(['living', 'patio'], false, [], { message: 'order lookup failed' });
assert.equal(failedRead.writes.length, 0);
assert.match(failedRead.messages[0], /order lookup failed/);
const phased = await addCase(['living', 'patio'], false, [{phase_id:'programming',hours:3}]);
assert.equal(phased.saved, true);
assert.equal(phased.writes.length, 1);
assert.equal(phased.writes[0].rows.length, 6);
assert.deepEqual(Array.from(phased.writes[0].rows, row => row.sort_order), [10000, 10001, 10002, 26, 27, 28]);
for (const room of ['living', 'patio']) {
  const phase = phased.writes[0].rows.find(row => row.room_id === room && row.labor_phase_id === 'programming');
  assert.equal(phase.item_type, 'labor');
  assert.equal(phase.quantity * phase.labor_hours, 6);
  assert.equal(phase.labor_rate, 125);
  assert.equal(phase.labor_total, 750);
  assert.equal(phase.line_total, 0);
}
const invalidPhase = await addCase(['living'], false, [{phase_id:'programming',hours:0}]);
assert.equal(invalidPhase.writes.length, 0);
assert.equal(invalidPhase.saved, false);
assert.match(invalidPhase.messages[0], /positive hours/);


const packagePriceSource = await readFile('src/components/Products/packagePricing.ts','utf8');
const packagePriceAst = ts.createSourceFile('packagePricing.ts',packagePriceSource,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const pricingContext = vm.createContext({exports:{}});
vm.runInContext(handler('fixedPackageLaborTotal',packagePriceAst) + handler('packageItemTotal',packagePriceAst),pricingContext);
const priceLine=pricingContext.packageItemTotal ?? pricingContext.exports.packageItemTotal;
const master={our_price:400,default_labor_hours:2,labor_phases:{default_price:100}};
assert.equal(priceLine({quantity:2,include_labor:true,package_unit_price:347.5,labor_hours:1.5,package_labor_rate:100,product:master}),995);
assert.equal(priceLine({quantity:2,include_labor:true,package_unit_price:0,labor_hours:0,package_labor_rate:0,product:master}),0);
assert.equal(priceLine({quantity:2,include_labor:false,package_unit_price:347.5,labor_hours:1.5,package_labor_rate:100,product:master}),695);
assert.equal(master.our_price,400);assert.equal(master.default_labor_hours,2);
console.log('Package-specific pricing and per-unit labor totals preserve master values.');

const packageRowsSource=await readFile('src/components/Proposals/packageProposalRows.ts','utf8');
const packageRowsAst=ts.createSourceFile('packageProposalRows.ts',packageRowsSource,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const rowsContext=vm.createContext({exports:{}, fixedPackageLaborTotal:pricingContext.fixedPackageLaborTotal});
vm.runInContext(handler('buildPackageLines',packageRowsAst) + handler('buildPackageProposalRows',packageRowsAst),rowsContext);
const buildRows=rowsContext.buildPackageProposalRows ?? rowsContext.exports.buildPackageProposalRows;
const configuredPackage={is_active:true,package_price:995,items:[{quantity:2,include_labor:true,package_unit_price:347.5,package_labor_hours:1.5,package_labor_rate:100,package_labor_phase_id:'trim',product:{id:'speaker',is_active:true,our_price:400,cost:150,default_labor_hours:2,labor_phases:{default_price:150},unit:'ea',name:'Speaker',is_taxable:true}}]};
const packageRows=buildRows(configuredPackage,'proposal',['room-a','room-b','room-a'],'class');
assert.equal(packageRows.length,2);for(const row of packageRows){assert.equal(row.unit_price,347.5);assert.equal(row.labor_hours,1.5);assert.equal(row.labor_rate,100);assert.equal(row.labor_phase_id,'trim');assert.equal(row.line_total+row.labor_total,995);assert.equal(row.class_id,'class');assert.equal(row.cost,150);}
assert.equal(buildRows(configuredPackage,'proposal',[],null)[0].room_id,null);
assert.throws(()=>buildRows({...configuredPackage,package_price:1095},'proposal',[],null),/saved total/);
assert.equal(configuredPackage.items[0].product.our_price,400);
console.log('Configured package snapshots expand per selected room without repricing; mismatched legacy totals rejected.');

const phaseLine = configuredPackage.items[0];
const productWithPhase = {...phaseLine.product, labor_phase_id:'catalog-phase'};
const noPhasePackage = {...configuredPackage, items:[{...phaseLine, product:productWithPhase, package_labor_phase_id:null}]};
assert.equal(buildRows(noPhasePackage,'proposal',[],null)[0].labor_phase_id,null);
const legacyPackage = {...configuredPackage, package_price:1400, items:[{quantity:2, include_labor:true, product:productWithPhase}]};
assert.equal(buildRows(legacyPackage,'proposal',[],null)[0].labor_phase_id,'catalog-phase');

async function exercisePackageSave(pkg, rooms, databaseError = null, duplicate = false) {
  const writes = [];
  const notices = [];
  let saved = false;
  let completed = 0;
  let saving = false;
  const context = vm.createContext({
    selectedPackage: pkg, selectedRooms: new Set(rooms), packageClass: 'class',
    proposalId: 'proposal', saving, saved, itemSaveLock: {current:false}, buildPackageProposalRows: buildRows,
    setSaving(value) { saving = value; },
    setSaved(value) { saved = value; },
    onItemsAdded() { completed++; },
    setTimeout(callback) { callback(); },
    notify(message) { notices.push(message); },
    supabase: itemOrderDatabase(writes, databaseError),
  });
  await vm.runInContext(appendHandler + handler('handleSavePackage', addAst) + (duplicate ? '; Promise.all([handleSavePackage(), handleSavePackage()])' : '; handleSavePackage()'), context);
  assert.equal(saving, false);
  return {writes, notices, saved, completed};
}

const successfulPackageSave = await exercisePackageSave(configuredPackage, ['room-a', 'room-b'], null, true);
assert.equal(successfulPackageSave.writes.length, 1);
assert.equal(successfulPackageSave.writes[0].table, 'proposal_line_items');
assert.deepEqual(Array.from(successfulPackageSave.writes[0].rows, row => row.room_id), ['room-a', 'room-b']);
assert.deepEqual(Array.from(successfulPackageSave.writes[0].rows, row => row.sort_order), [19, 10000]);
assert.equal(successfulPackageSave.saved, true);
assert.equal(successfulPackageSave.completed, 1);

const failedPackageSave = await exercisePackageSave(configuredPackage, [], {message:'Fixture insert failed'});
assert.equal(failedPackageSave.writes.length, 1);
assert.equal(failedPackageSave.writes[0].rows[0].room_id, null);
assert.equal(failedPackageSave.saved, false);
assert.equal(failedPackageSave.completed, 0);
assert.match(failedPackageSave.notices[0], /Fixture insert failed/);

const invalidPackageSave = await exercisePackageSave({...configuredPackage, package_price:1095}, ['room-a']);
assert.equal(invalidPackageSave.writes.length, 0);
assert.equal(invalidPackageSave.completed, 0);
assert.match(invalidPackageSave.notices[0], /saved total/);

const roomUpdates = [];
const existingSelection = new Set(['living', 'office']);
const roomContext = vm.createContext({
  selectedRooms: existingSelection,
  setSelectedRooms(update) { roomUpdates.push(update); },
});
vm.runInContext(handler('toggleRoom', addAst) + "; toggleRoom('patio'); toggleRoom('office');", roomContext);
const finalSelection = roomUpdates.reduce((selection, update) => update(selection), existingSelection);
assert.deepEqual(Array.from(finalSelection), ['living', 'patio']);
assert.deepEqual(Array.from(existingSelection), ['living', 'office']);

const initialRoomContext = vm.createContext({});
vm.runInContext(handler('initialRoomSelection', addAst), initialRoomContext);
const initialRooms = [{id:'living'}, {id:'patio'}];
const selectInitialRooms = initialRoomContext.initialRoomSelection;
assert.deepEqual(Array.from(selectInitialRooms(initialRooms, [], 'living')), []);
assert.deepEqual(Array.from(selectInitialRooms(initialRooms, undefined, 'living')), ['living']);
assert.deepEqual(Array.from(selectInitialRooms(initialRooms, undefined, 'stale')), []);
assert.deepEqual(Array.from(selectInitialRooms(initialRooms, ['patio', 'stale', 'patio'], 'living')), ['patio']);

const roomCreateNotices = [];
const roomCreateTables = [];
const failedRoomContext = vm.createContext({
  newAreaName:'Patio', areaMutationLock:{current:false}, exactArea:null, proposalId:'proposal',
  setCreatingArea() {},
  notify(message) { roomCreateNotices.push(message); },
  supabase:{from(table) {
    roomCreateTables.push(table);
    return {select() { return this; }, eq() { return this; },
      async single() { return {data:null, error:{message:'Fixture lookup failed'}}; }};
  }},
});
await vm.runInContext(handler('handleCreateArea', addAst) + '; Promise.all([handleCreateArea(), handleCreateArea()])', failedRoomContext);
assert.deepEqual(roomCreateTables, ['proposals']);
assert.match(roomCreateNotices[0], /Fixture lookup failed/);

assert.equal(failedRoomContext.areaMutationLock.current, false);

let roomSearch = 'Patio';
let roomSelection = new Set(['living']);
let createdRooms;
const successfulRoomContext = vm.createContext({
  newAreaName:'Patio', areaMutationLock:{current:false}, exactArea:null,
  proposalId:'proposal', localRooms:[{id:'living'}],
  setCreatingArea() {},
  setLocalRooms(rooms) { createdRooms = rooms; },
  onRoomsUpdate:undefined,
  setSelectedRooms(update) { roomSelection = update(roomSelection); },
  setNewAreaName(update) { roomSearch = update(roomSearch); },
  notify(message) { assert.fail(message); },
  supabase:{from(table) {
    return {select() { return this; }, eq() { return this; }, insert() { return this; },
      async single() {
        if (table === 'proposals') return {data:{organization_id:'org'}};
        roomSearch = 'Garage';
        roomSelection.add('office');
        return {data:{id:'patio'}};
      }};
  }},
});
await vm.runInContext(handler('handleCreateArea', addAst) + '; handleCreateArea()', successfulRoomContext);
assert.equal(roomSearch, 'Garage');
assert.deepEqual(Array.from(roomSelection), ['living', 'office', 'patio']);
assert.equal(createdRooms.length, 2);

const renameNotices = [];
const staleRenameContext = vm.createContext({
  editingAreaId: 'removed-area', editingAreaName: 'Patio',
  proposalId: 'proposal', areaMutationLock: {current:false},
  setCreatingArea() {},
  notify(message) { renameNotices.push(message); },
  setLocalRooms() { assert.fail('A missing room must not update the picker'); },
  supabase: {from() {
    return {update() {return this;}, eq() {return this;}, select() {return this;},
      async maybeSingle() {return {data:null, error:null};}};
  }},
});
await vm.runInContext(handler('handleRenameArea', addAst) + '; handleRenameArea()', staleRenameContext);
assert.match(renameNotices[0], /area could not be found or updated/);
assert.equal(staleRenameContext.areaMutationLock.current, false);

assert.match(addSource, /value=\{editingAreaName\} autoFocus disabled=\{creatingArea\}/);
assert.match(addSource, /disabled=\{creatingArea\} onClick=\{\(\) => \{ setEditingAreaId\(room\.id\)/);

const detailSource = await readFile('src/components/Proposals/ProductDetailModal.tsx', 'utf8');
const detailAst = ts.createSourceFile('detail.tsx', detailSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const editedItem = { id: 'item-a', proposal_id: 'proposal', product_id: 'product', room_id: 'room-a' };
const updates = [];
let saved = false;
const editContext = vm.createContext({
  panelData: {}, initialPanelData: {}, proposalItemChanges: () => ({}),
  lineItem: editedItem, lineItemId: editedItem.id, roomId: '', rooms: [{ id: 'room-a' }, { id: 'room-b' }],
  saving: false, newImage: null, setSaving() {}, setMatchingItems(value) { assert.equal(value, null); },
  onSaved() { saved = true; },
  notify(message) { throw new Error(message); }, console,
  proposalItemUpdate(item, changes, isOpenedItem) {
    assert.equal(item, editedItem);
    assert.equal(isOpenedItem, true);
    return changes;
  },
  supabase: {
    from(table) {
      assert.equal(table, 'proposal_line_items');
      return { update(values) {
        const filters = [];
        updates.push({ values, filters });
        return { eq(field, value) {
          filters.push([field, value]);
          return this;
        } };
      } };
    },
  },
});
await vm.runInContext(
  ['pendingChanges', 'handleSave', 'requestSave'].map(name => handler(name, detailAst)).join('\n') + '\nrequestSave()',
  editContext,
);
assert.equal(saved, true);
assert.deepEqual(JSON.parse(JSON.stringify(updates)), [
  { values: { room_id: null }, filters: [['proposal_id', 'proposal'], ['id', 'item-a']] },
  { values: { room_id: null }, filters: [['proposal_id', 'proposal'], ['parent_item_id', 'item-a']] },
], 'Unassigning an existing item leaves other copies in their rooms and moves only its accessories');

for (const recalculate of [false, true]) {
  const savedProposal = { id: 'proposal', total: 625, tax_amount: 25 };
  const refreshedProposal = { ...savedProposal, total: 650 };
  const settings = { proposal_id: 'proposal', tax_rate: 0.05 };
  const unassignedItem = { id: 'item-without-room', room_id: null };
  const rpcCalls = [];
  const proposals = [];
  const hydratedSettings = [];
  const roomOrder = [];
  const context = vm.createContext({
    recalculate, proposalId: 'proposal',
    console: { log() {}, error(message, cause) { throw new Error(message, { cause }); } },
    notify(message) { throw new Error(message); },
    setLoading() {}, loadProposalReadiness() {},
    setProposal(value) { proposals.push(value); },
    setProposalSettings(value) { hydratedSettings.push(value); },
    setBuilderClasses() {}, setRooms() {}, setUnassignedItems() {},
    supabase: {
      from(table) {
        return { select() { return this; }, eq() { return this; },
          single() {
            assert.equal(table, 'proposals');
            return { data: rpcCalls.length ? refreshedProposal : savedProposal };
          },
          maybeSingle() {
            if (table === 'proposals') return { data: savedProposal };
            assert.equal(table, 'proposal_settings');
            return { data: settings };
          },
          order(column) {
            if (table === 'proposal_rooms') roomOrder.push(column);
            return this;
          },
          then(resolve) { resolve({ data: table === 'proposal_line_items' ? [unassignedItem] : [] }); },
        };
      },
      rpc(name, params) { rpcCalls.push([name, params.p_proposal_id]); return {}; },
    },
  });
  const loaded = await vm.runInContext(handler('loadData') + '\nloadData(recalculate)', context);
  assert.equal(loaded.unassignedItems[0], unassignedItem);
  assert.deepEqual(roomOrder, ['sort_order', 'id']);
  assert.deepEqual(hydratedSettings, [settings]);
  assert.deepEqual(rpcCalls, recalculate ? [['calculate_proposal_totals', 'proposal']] : []);
  assert.deepEqual(proposals, recalculate ? [savedProposal, refreshedProposal] : [savedProposal]);
}

let onItemsAdded;
function findAddCallback(node) {
  if (ts.isJsxAttribute(node) && node.name.getText(ast) === 'onItemsAdded') {
    assert.equal(onItemsAdded, undefined, 'Expected one proposal add callback');
    onItemsAdded = node.initializer?.expression;
  }
  ts.forEachChild(node, findAddCallback);
}
findAddCallback(ast);
assert.ok(onItemsAdded);
const addCallback = ts.transpileModule('const addItems = ' + onItemsAdded.getText(ast), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;
const existingUnassigned = { id: 'existing', line_total: 10 };
const newUnassigned = { id: 'new', quantity: 2, unit_price: 40, line_total: 80, labor_total: 15, labor_hours: 0.5, labor_rate: 15, labor_phase_id: 'trim' };
const changeEvents = [];
const changeContext = vm.createContext({
  isCoMode: true, changeOrderId: 'change', rooms: [], unassignedItems: [existingUnassigned],
  setAskAddition(value) { changeEvents.push(['ask-addition', value]); },
  setShowAddItemToAreasModal() {},
  async loadData() { return { rooms: [], unassignedItems: [existingUnassigned, newUnassigned] }; },
  async loadCOLineItems() { return []; },
  async recordCOAction(changeId, itemId, action, values, roomName) {
    changeEvents.push([changeId, itemId, action, values.line_total, values.labor_total, values.labor_hours, values.labor_rate, values.labor_phase_id, roomName]);
  },
  onCORefresh() {},
  async updateCOTotals(changeId) { changeEvents.push(['totals', changeId]); },
  async refreshCOLineItems() { changeEvents.push(['refresh']); },
});
await vm.runInContext(addCallback + '\naddItems()', changeContext);
assert.deepEqual(changeEvents, [
  ['ask-addition', null],
  ['change', 'new', 'add', 80, 15, 0.5, 15, 'trim', 'Unassigned'],
  ['totals', 'change'],
  ['refresh'],
]);

await import('../proposals/item-inline-picker-contract.mjs');


const wireLine = {
  quantity: 100, include_labor: true, package_unit_price: 0.38,
  package_labor_hours: 0.33, package_labor_rate: 125, package_labor_per_line: true,
  package_labor_phase_id: 'rough-in',
  product: { id: 'cable', name: 'Cat6', unit: 'ft', is_active: true },
};
const wirePriceLine = { ...wireLine, labor_hours: '.33' };
assert.equal(priceLine(wirePriceLine), 79.25);
const fractionalCentLine = { ...wireLine, package_labor_rate: 125.50 };
assert.equal(priceLine({ ...wirePriceLine, package_labor_rate: 125.50 }), 79.42);
assert.equal(buildRows({ is_active: true, package_price: 158.84, items: [fractionalCentLine, fractionalCentLine] },
  'proposal', [], null).filter(row => row.item_type === 'labor').reduce((sum, row) => sum + row.labor_total, 0), 82.84);
assert.equal(priceLine({ ...wirePriceLine, quantity: 200 }), 117.25);
assert.equal(priceLine({ ...wirePriceLine, include_labor: false }), 38);
assert.equal(priceLine({ ...wirePriceLine, package_labor_per_line: false }), 4163);

const wirePackage = { is_active: true, package_price: 79.25, items: [wireLine] };
const wireRows = buildRows(wirePackage, 'proposal', ['living', 'garage'], null);
assert.equal(wireRows.length, 4);
for (const room of ['living', 'garage']) {
  const [cable, labor] = wireRows.filter(row => row.room_id === room);
  assert.equal(cable.product_id, 'cable');
  assert.equal(cable.quantity, 100);
  assert.equal(cable.line_total, 38);
  assert.equal(cable.labor_total, 0);
  assert.equal(labor.product_id, null);
  assert.equal(labor.item_type, 'labor');
  assert.equal(labor.quantity, 1);
  assert.equal(labor.labor_hours, 0.33);
  assert.equal(labor.labor_phase_id, 'rough-in');
  assert.equal(labor.labor_total, 41.25);
}
const zeroLabor = { ...wireLine, package_labor_hours: 0 };
assert.equal(buildRows({ ...wirePackage, package_price: 38, items: [zeroLabor] }, 'proposal', [], null).length, 1);
console.log('Wire packages preserve fractional hours and apply fixed labor once in each selected room.');

const invoiceSource = await readFile('src/components/Invoices/CreateInvoiceModal.tsx', 'utf8');
const invoiceAst = ts.createSourceFile('CreateInvoiceModal.tsx', invoiceSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const documentSource = await readFile('src/lib/documentPriceSnapshot.ts', 'utf8');
const documentAst = ts.createSourceFile('documentPriceSnapshot.ts', documentSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
let invoiceRows;
let sequence = 0;
const invoiceContext = vm.createContext({
  exports: {}, wirePackage,
  lineItems: [{ id: 'blank', description: '', quantity: 1, unit_price: 0 }],
  crypto: { randomUUID: () => String(++sequence) },
  buildPackageLines: rowsContext.buildPackageLines,
  money: value => Number.isFinite(value) && value >= 0,
  keepEntryRow(rows) { invoiceRows = rows; },
  notify(message) { assert.fail(message); },
});
vm.runInContext(handler('snapshotDocumentLine', documentAst) + handler('handlePackageSelect', invoiceAst) +
  "; handlePackageSelect(wirePackage, 'blank')", invoiceContext);
assert.equal(invoiceRows.length, 2);
assert.equal(invoiceRows[0].amount, 38);
assert.equal(invoiceRows[1].item_type, 'labor');
assert.equal(invoiceRows[1].quantity, 0.33);
assert.equal(invoiceRows[1].amount, 41.25);
console.log('Direct invoice package selection keeps fixed wire-run labor and material pricing.');

// Exercise the real compact-builder mutation handlers, not a separate pricing implementation.
const pricingModule = await import('data:text/javascript;base64,' + Buffer.from(
  ts.transpileModule(await readFile('src/components/Proposals/proposalItemChanges.ts', 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText
).toString('base64'));
const amountWrites = [];
let compactPricingContext;
const compactSpeaker = { id: 'speaker', product_id: 'product', quantity: 1, unit_price: 299.95,
  line_total: 299.95, labor_hours: 1, labor_rate: 125, labor_total: 125 };
compactPricingContext = vm.createContext({
  proposalId: 'proposal', proposal: { is_locked: false }, isCoMode: false,
  rooms: [{ line_items: [compactSpeaker, { ...compactSpeaker, id: 'second', quantity: 3, line_total: 899.85, labor_total: 375 }] }],
  proposalItemUpdate: pricingModule.proposalItemUpdate, console,
  setRooms(fn) { compactPricingContext.rooms = fn(compactPricingContext.rooms); },
  setProposal() {}, setPendingBulkUpdate() {}, setBulkUpdateLoading() {},
  notify(message) { throw new Error(message); },
  supabase: {
    from(table) {
      return {
        update(values) { assert.equal(table, 'proposal_line_items'); amountWrites.push(JSON.parse(JSON.stringify(values))); return this; },
        eq() { return this; }, select() { return this; }, maybeSingle() { return { data: null }; }
      };
    },
    rpc() { return {}; }
  }
});
await vm.runInContext(handler('applyLineItemUpdate') + ';applyLineItemUpdate("speaker",{quantity:2})', compactPricingContext);
assert.deepEqual(amountWrites[0], { quantity: 2, line_total: 599.9, labor_total: 250 });
assert.equal(compactPricingContext.rooms[0].line_items[0].line_total, 599.9);
await vm.runInContext('applyLineItemUpdate("speaker",{description:"New description"})', compactPricingContext);
assert.deepEqual(amountWrites[1], { description: 'New description' }, 'Description edit must not rewrite prices');
compactPricingContext.pendingBulkUpdate = { fieldName: 'unit_price', productId: 'product', newValue: 300, fullUpdates: { unit_price: 300 } };
await vm.runInContext(handler('handleBulkUpdateAll') + ';handleBulkUpdateAll()', compactPricingContext);
assert.deepEqual(amountWrites.slice(2), [
  { unit_price: 300, line_total: 600, labor_total: 250 },
  { unit_price: 300, line_total: 900, labor_total: 375 }
], 'Bulk updates persist parts and per-quantity labor together');
assert.equal(compactPricingContext.rooms[0].line_items[1].labor_total, 375);
console.log('Compact builder quantity, description and bulk price writes preserve canonical separated parts and labor.');
