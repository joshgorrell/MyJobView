import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
const dir=await mkdtemp(join(tmpdir(),'live-preview-'));
const fixture=`export const useAuth=()=>({profile:{id:'rep',organization_id:'org'}});
export const checkProposalReadiness=async()=>({isReady:true,sections:[]});
export const markAllSectionsReviewed=async()=>{};
export const loadProposalDocument=async(id,num,promise,template,options)=>{window.renders.push({promise,template,options});return {content:btoa('<html><body>Proposal fixture</body></html>'),mimeType:'text/html'}};
export const downloadProposalDocument=()=>{};
export const EmailProposalModal=()=>null;
export const supabase={from(table){let write=false;const result=()=>Promise.resolve({error:null,data:table==='organizations'?{proposal_approval_days:30}:table==='proposals'?{report_template_id:'t',include_promise_page:true,report_display_overrides:{}}:[{id:'t',name:'Standard',is_default:true,show_quantity:true}]});const q=new Proxy({},{get(_,key){if(key==='then')return(a,b)=>result().then(a,b);if(key==='update')return(data)=>{window.writes.push(data);return q};return()=>q}});return q}};`;
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {PreSendValidationModal} from './src/components/Proposals/PreSendValidationModal';window.renders=[];window.writes=[];window.submissions=[];createRoot(document.getElementById('root')).render(<PreSendValidationModal proposalId="p" proposalNumber="P-1" customerName="Test Customer" proposalTitle="Test Proposal" organizationId="org" onClose={()=>{}} onSend={async(...args)=>{window.submissions.push(args)}} onCopyLink={()=>{}} onNavigateToSettings={()=>{}}/>);`;
let browser,server;
try {
await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',outfile:join(dir,'app.js'),plugins:[{name:'fixture',setup(b){b.onResolve({filter:/(?:^|\/)(?:supabase|proposalValidation|proposalDocument|AuthContext|EmailProposalModal)(?:\.tsx?)?$/},()=>({path:'fixture',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:fixture}));}}]});
const css=(await readdir('dist/assets')).find(x=>x.startsWith('index-')&&x.endsWith('.css'));
server=createServer(async(req,res)=>{try{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(await readFile(join(dir,'app.js')));}else if(req.url==='/style.css'){res.setHeader('Content-Type','text/css');res.end(await readFile('dist/assets/'+css));}else{res.setHeader('Content-Type','text/html');res.end('<html><head><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');}}catch{res.statusCode=500;res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port);
const popupPromise=page.waitForEvent('popup');await page.getByRole('button',{name:'Preview Proposal'}).click();const popup=await popupPromise;
await popup.getByTitle('Proposal document preview').waitFor();
assert.equal(await popup.getByRole('button',{name:'Email',exact:true}).isDisabled(),true);
assert.equal(await popup.getByRole('button',{name:'Copy Portal Link'}).count(),0);
await popup.getByRole('checkbox',{name:'Show quantities',exact:true}).uncheck();
await page.waitForFunction(()=>window.renders.some(r=>r.options.showQuantity===false));
for(const width of [390,768,1280]){await popup.setViewportSize({width,height:900});assert.equal(await popup.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.ok(await popup.getByTitle('Proposal document preview').isVisible());}
await popup.getByRole('button',{name:'Submit Proposal',exact:true}).click();
await popup.getByRole('button',{name:'Copy Portal Link'}).waitFor();
assert.equal(await popup.getByRole('checkbox',{name:'Show quantities',exact:true}).isDisabled(),true);
assert.equal(await popup.getByRole('button',{name:'Discard changes'}).isDisabled(),true);
assert.equal(await page.evaluate(()=>window.writes[0].report_display_overrides.show_quantity),false);
assert.deepEqual(await page.evaluate(()=>window.submissions),[[30,true]]);
console.log('Live preview popup: responsive layout, customization, submission and delivery gating passed with mocked backend');
}finally{await browser?.close();server?.close();await rm(dir,{recursive:true,force:true});}
