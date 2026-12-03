import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';
const exports={};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../../src/lib/cableTrackerReconcile.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{exports});
const reconcile=exports.reconcileCableRecords;
const scope={sourceKey:'line-1',prefix:'AC',quantity:3,room:'Lobby',location:'Door',model:'Composite'};
test('retirement, expansion and room edits preserve identity',()=>{
 const initial=reconcile([], [scope]);
 const reduced=reconcile(initial,[{...scope,quantity:1,room:'Entry'}]);
 const expanded=reconcile(reduced,[{...scope,quantity:3,room:'Entry'}]);
 assert.equal(expanded.filter(x=>!x.retired).map(x=>x.label).join(','),'AC-001,AC-004,AC-005');
 assert.equal(expanded[0].room,'Entry');assert.equal(initial[0].room,'Lobby');
 assert.equal(JSON.stringify(reconcile(expanded,[{...scope,room:'Entry'}])),JSON.stringify(expanded));
});
test('prefixes are independent, duplicate scope and fractional quantities rejected',()=>{
 const rows=reconcile([],[scope,{...scope,sourceKey:'line-2',prefix:'DATA',quantity:1}]);
 assert.equal(rows.at(-1).label,'DATA-001');
 assert.throws(()=>reconcile([], [scope,scope]));
 assert.throws(()=>reconcile([], [{...scope,quantity:1.5}]));
});
