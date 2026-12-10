import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {mkdtemp,readFile,readdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
const dir=await mkdtemp(join(tmpdir(),'cable-browser-'));
const server=createServer(async(req,res)=>{const file=req.url==='/app.js'?'app.js':req.url==='/style.css'?'style.css':'index.html';res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(await readFile(join(dir,file)));});
let browser;
try{
 await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import ProposalCableTracker from './src/components/Proposals/ProposalCableTracker';import {ProjectCableTracker} from './src/components/Projects/ProjectCableTracker';createRoot(document.getElementById('root')).render(location.search ? <ProjectCableTracker projectId="project1" projectName="Test project" readOnly/> : <ProposalCableTracker proposalId="p1" lines={[{id:'l1',description:'Cat6',room:'Kitchen'}]} onClose={()=>{}}/>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',outfile:join(dir,'app.js'),plugins:[{name:'mock',setup(b){b.onResolve({filter:/supabase$/},()=>({path:'mock',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({loader:'js',contents:`
 const rows=[{source_key:'l1',ordinal:1,prefix:'DATA',sequence:1,note:'Touchscreen'},{source_key:'l1',ordinal:2,prefix:'DATA',sequence:2,note:''}];
 window.saved=[];window.failSave=false;
 const q={select(){return this},eq(){return this},order(){return this},range(){return Promise.resolve({data:rows,error:null})}};
 export const supabase={from(table){if(table==='project_cable_records')return {...q,range(){return Promise.resolve({data:rows.map(r=>({...r,room:'Kitchen',location:'TV wall',model:'CAT6'})),error:null})}};return q},rpc(name,args){if(name==='project_cable_notes')return {...q,range(){return Promise.resolve({data:rows.map(r=>({...r,proposal_id:'p1'})),error:null})}};if(window.failSave)return {error:{message:'Save failed'}};window.saved.push(args);rows.find(r=>r.ordinal===args.p_ordinal).note=args.p_note;return {error:null}}};
 ` }));}}]});
 const css=(await readdir('dist/assets')).find(f=>f.startsWith('index-')&&f.endsWith('.css'));assert.ok(css,'Production CSS exists');await writeFile(join(dir,'style.css'),await readFile('dist/assets/'+css));
 await writeFile(join(dir,'index.html'),'<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
 const page=await browser.newPage();
 for(const width of [375,1280]){
 await page.setViewportSize({width,height:800});await page.goto('http://127.0.0.1:'+server.address().port);
 const first=page.getByRole('textbox',{name:'Note for DATA-001'}),second=page.getByRole('textbox',{name:'Note for DATA-002'});
 await first.waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'No page overflow at '+width);assert.ok((await first.boundingBox()).height>=44,'Note input touch target');assert.equal(await first.inputValue(),'Touchscreen');assert.equal(await second.inputValue(),'');
 await page.getByRole('columnheader',{name:'Room',exact:true}).waitFor();
 await second.fill('Behind TV');await second.press('Enter');await page.waitForFunction(()=>window.saved.length===1);
 assert.equal(await page.evaluate(()=>window.saved[0].p_ordinal),2);assert.equal(await first.inputValue(),'Touchscreen');
 await page.evaluate(()=>window.failSave=true);await first.fill('New note');await first.press('Enter');await page.getByRole('alert').waitFor();
 await page.evaluate(()=>window.failSave=false);await page.getByRole('button',{name:'Retry'}).click();await page.waitForFunction(()=>window.saved.length===2);
 assert.equal(await page.evaluate(()=>window.saved[1].p_note),'New note');
 }
 await page.goto('http://127.0.0.1:'+server.address().port+'/?project=1');
 await page.getByRole('button',{name:'Print Avery Labels'}).waitFor();
 const techNote=page.getByRole('textbox',{name:'Note for DATA-001'});
 await techNote.waitFor();
 assert.equal(await techNote.inputValue(),'Touchscreen');
 await techNote.fill('Field verified');await techNote.press('Enter');
 await page.waitForFunction(()=>window.saved.some(s=>s.p_note==='Field verified'));
 const technicianSave=await page.evaluate(()=>window.saved.find(s=>s.p_note==='Field verified'));
 assert.equal(technicianSave.p_proposal_id,'p1','Technician updates the source proposal');
 assert.equal(technicianSave.p_source_key,'l1');
 assert.equal(technicianSave.p_ordinal,1);
 await page.waitForFunction(()=>!document.querySelector('input[aria-label="Note for DATA-001"]').disabled);
 assert.equal(await page.getByRole('textbox',{name:'Note for DATA-002'}).inputValue(),'','Neighboring cable note is unchanged');
 await page.evaluate(()=>{window.printed='';window.open=()=>({opener:null,document:{open(){},write(html){window.printed=html},close(){}},focus(){},print(){}})});
 await page.getByRole('button',{name:'Print Pre-Wire Sheet'}).click();
 assert.ok((await page.evaluate(()=>window.printed)).includes('Field verified'),'Printed sheet includes technician note');
 const firstLabel=page.getByRole('spinbutton',{name:'First label'});
 const print=page.getByRole('button',{name:'Print Avery Labels'});
 await firstLabel.fill('31');assert.equal(await print.isDisabled(),true);
 await firstLabel.fill('30');assert.equal(await print.isEnabled(),true);
 await page.getByRole('combobox',{name:'Avery template'}).selectOption('5163');
 assert.equal(await firstLabel.inputValue(),'1');
 assert.equal(await page.getByRole('button',{name:'Generate Cable List'}).count(),0);
 console.log('Cable note editing, independent identities and retry passed at mobile and desktop viewport sizes.');
}finally{await browser?.close();server.close();await rm(dir,{recursive:true,force:true});}
