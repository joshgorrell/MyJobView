import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';
const exports={};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../../src/lib/cableTrackerPrint.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{exports});
const {labelPositions,wireSheetHtml,averyHtml,averyTemplates}=exports;
const rows=Array.from({length:73},(_,i)=>({label:'AC-'+String(i+1).padStart(3,'0'),room:'Office',location:'Door',model:'CAT6'}));
test('73 runs produce 146 labels on five sheets with matching ends',()=>{
 const p=labelPositions(rows,'5160');
 assert.equal(p.length,146);assert.equal(p.at(-1).page,4);
 assert.equal(p[0].row.label,p[1].row.label);assert.equal(p[2].row.label,'AC-002');
});
test('partial sheets and all template boundaries',()=>{
 for(const [key,t] of Object.entries(averyTemplates)){
 const p=labelPositions(rows,key,2,t.rows*t.columns);
 assert.equal(p[0].page,0);assert.equal(p[1].page,1);
 for(const v of p){assert.ok(v.x+v.width<=8.5);assert.ok(v.y+v.height<=11);}
 }
 assert.throws(()=>labelPositions(rows,'5160',0));
});
test('wire sheet uses Note and escapes catalog text',()=>{
 const html=wireSheetHtml([{...rows[0],room:'<script>'}],'Project & Co');
 assert.ok(html.includes('<th>Note</th>'));assert.ok(html.includes('&lt;script&gt;'));assert.ok(html.includes('Project &amp; Co'));
 assert.ok(averyHtml(rows,'5160').includes('AC-073'));
});

test('individual notes print beside the correct room and label but never on Avery labels',()=>{
 const cables=[{...rows[0],room:'Kitchen',location:'Touchscreen wall',note:'In-wall touchscreen <left>'},{...rows[1],room:'Office',location:'Desk',note:'Desk & monitor'},{...rows[2],location:'',note:''}];
 const html=wireSheetHtml(cables,'Test project');
 assert.ok(html.includes('<th>Wire Label</th><th>Location</th><th>Wire / Model</th><th>Note</th>'));
 assert.ok(html.includes('<td>AC-001</td><td>Touchscreen wall</td><td>CAT6</td><td>In-wall touchscreen &lt;left&gt;</td>'));
 assert.ok(html.includes('<td>AC-002</td><td>Desk</td><td>CAT6</td><td>Desk &amp; monitor</td>'));
 assert.ok(html.includes('<td>AC-003</td><td>Office</td><td>CAT6</td><td></td>'));
 assert.ok(!averyHtml(cables,'5160').includes('touchscreen'));
 assert.ok(!averyHtml(cables,'5160').includes('Desk'));
});
