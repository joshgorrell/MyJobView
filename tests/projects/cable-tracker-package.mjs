import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';
function load(path, globals = {}){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{exports, ...globals});return exports;}
const packagePricing = load('src/components/Products/packagePricing.ts');
const {buildPackageProposalRows}=load('src/components/Proposals/packageProposalRows.ts', {
  require: path => {
    assert.equal(path, '../Products/packagePricing');
    return packagePricing;
  },
});
const {reconcileCableRecords}=load('src/lib/cableTrackerReconcile.ts');
const products=[{id:'cat',name:'Cat6',is_active:true,our_price:10},{id:'coax',name:'RG6',is_active:true,our_price:5}];
const pkg={is_active:true,package_price:25,items:products.map((product,i)=>({product,quantity:i===0?2:1}))};
const rows=buildPackageProposalRows(pkg,'proposal',['kitchen','living','bedroom','kitchen'],null);
assert.equal(rows.length,6);
const scope=rows.map((row,i)=>({sourceKey:String(i),prefix:row.product_id==='cat'?'DATA':'COAX',quantity:row.quantity,room:row.room_id,location:row.description,model:row.product_id}));
const records=reconcileCableRecords([],scope);
assert.equal(records.length,9);
assert.equal(records.filter(r=>r.prefix==='DATA').length,6);
assert.equal(records.filter(r=>r.prefix==='COAX').length,3);
assert.equal(new Set(records.map(r=>r.label)).size,9);
console.log('Package expansion and cable numbering passed');
