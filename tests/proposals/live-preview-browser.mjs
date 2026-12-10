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
export const loadProposalDocument=async(id,num,promise,template,options,cover)=>{window.renders.push({promise,template,options,cover});return {content:btoa('<html><head></head><body><div class="print-actions"><button>Print PDF</button><button>Save as PDF</button></div><p>Proposal fixture</p></body></html>'),mimeType:'text/html'}};
export const downloadProposalDocument=()=>{};
export const EmailProposalModal=()=>null;
const proposal={id:'p',title:'Test Proposal',proposal_number:'P-1',status:'designing',expires_at:null,total:250,tax_amount:0,report_template_id:'t',include_promise_page:true,report_display_overrides:{}};
const templates=[{id:'t',name:'Standard',is_default:true,show_quantity:true},{id:'t2',name:'Summary',show_quantity:false}];
const items=[{id:'item',description:'Ceiling speaker',quantity:3,line_total:250,unit_price:50}];
export const supabase={
 rpc:async(name,args)=>({data:name==='get_proposal_display_template'?{template:templates.find(t=>t.id===args.p_template_id)}:null}),
 from(table){
   let one=false;
   const result=()=>Promise.resolve({error:null,data:table==='organizations'?{proposal_approval_days:30}:table==='proposals'?proposal:table==='proposal_report_templates'?templates:table==='proposal_line_items'?items:one?null:[]});
   const q=new Proxy({},{get(_,key){
     if(key==='then')return(a,b)=>result().then(a,b);
     if(key==='single'||key==='maybeSingle')return()=>{one=true;return q};
     if(key==='update')return(data)=>{window.writes.push(data);Object.assign(proposal,data);return q};
     return()=>q;
   }});
   return q;
 }
};`;
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {PreSendValidationModal} from './src/components/Proposals/PreSendValidationModal';window.renders=[];window.writes=[];window.submissions=[];createRoot(document.getElementById('root')).render(<PreSendValidationModal proposalId="p" proposalNumber="P-1" customerName="Test Customer" proposalTitle="Test Proposal" organizationId="org" previewOnly={/preview-only|report-draft/.test(location.search)} reportDraft={location.search.includes("report-draft") ? {templateId:"t2",displayOptions:{hideAllPrices:true},includePromisePage:false,coverPageImage:"https://example.test/cover.jpg"} : undefined} onClose={()=>{}} onSend={async(...args)=>{window.submissions.push(args)}} onCopyLink={()=>{}} onNavigateToSettings={()=>{}}/>);`;
let browser,server;
try {
await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',outfile:join(dir,'app.js'),plugins:[{name:'fixture',setup(b){b.onResolve({filter:/(?:^|\/)(?:supabase|proposalValidation|proposalDocument|AuthContext|EmailProposalModal)(?:\.tsx?)?$/},()=>({path:'fixture',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:fixture}));}}]});
const css=(await readdir('dist/assets')).find(x=>x.startsWith('index-')&&x.endsWith('.css'));
server=createServer(async(req,res)=>{try{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(await readFile(join(dir,'app.js')));}else if(req.url==='/style.css'){res.setHeader('Content-Type','text/css');res.end(await readFile('dist/assets/'+css));}else{res.setHeader('Content-Type','text/html');res.end('<html><head><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');}}catch{res.statusCode=500;res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox']});
const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port);
const popupPromise=page.waitForEvent('popup');await page.getByRole('button',{name:'Preview Proposal'}).click();const popup=await popupPromise;
await popup.getByText('Ceiling speaker',{exact:true}).waitFor();
assert.equal(await popup.getByRole('button',{name:'Customer Portal'}).getAttribute('aria-pressed'),'true');
assert.equal(await popup.getByRole('button',{name:'Approve Proposal',exact:true}).isDisabled(),true);
assert.equal(await popup.getByRole('button',{name:'Email',exact:true}).isDisabled(),true);
await popup.getByRole('button',{name:'Customize'}).click();
const select = popup.getByRole('dialog',{name:'Proposal Preview'}).getByRole('combobox',{name:'Proposal template'});
const quantity = popup.getByRole('checkbox',{name:'Show quantities',exact:true});
// Inspect the table header text directly. Older Chromium/Playwright combinations
// can expose a different accessible name once CSS capitalizes the header.
const quantityColumn = popup.locator('th').filter({hasText:/^qty$/i});
assert.equal(await quantity.isChecked(),true);
await select.selectOption('t2');
await popup.waitForFunction(() => document.querySelector('select[aria-label="Proposal template"]').value === 't2');
await popup.getByText('Ceiling speaker',{exact:true}).waitFor();
await quantityColumn.waitFor({state:'hidden'});
assert.equal(await quantity.isChecked(),false);
await select.selectOption('t');
await quantityColumn.waitFor();
await popup.getByRole('checkbox',{name:'Show quantities',exact:true}).uncheck();
assert.equal(await quantityColumn.count(),0);
await popup.getByRole('button',{name:'Discard changes'}).click();
await quantityColumn.waitFor();
await popup.getByRole('checkbox',{name:'Show quantities',exact:true}).uncheck();
assert.equal(await popup.getByRole('button',{name:'Print / Save PDF',exact:true}).count(),0);
await popup.getByRole('button',{name:'Print Layout',exact:true}).click();
await popup.getByTitle('Proposal document preview').waitFor();
const documentPreview = popup.frameLocator('iframe[title="Proposal document preview"]');
const documentContent = documentPreview.getByText('Proposal fixture', {exact:true});
await documentContent.waitFor();
assert.equal(await documentPreview.locator('.print-actions').isVisible(), false);
await documentContent.evaluate(element => {
  const previewWindow = element.ownerDocument.defaultView;
  previewWindow.print = () => { element.textContent = 'Print invoked'; };
});
await popup.getByRole('button',{name:'Print / Save PDF',exact:true}).click();
await documentPreview.getByText('Print invoked', {exact:true}).waitFor();
await page.waitForFunction(()=>window.renders.some(r=>r.options.showQuantity===false));
for(const width of [320,390,768,1024,1440,1920]){
  await popup.setViewportSize({width,height:900});
  assert.equal(await popup.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.ok(await popup.getByTitle('Proposal document preview').isVisible());
}
await popup.getByRole('button',{name:'Customer Portal'}).click();
await popup.getByText('Ceiling speaker',{exact:true}).waitFor();
assert.equal(await quantityColumn.count(),0);
await popup.getByRole('button',{name:'Submit Proposal',exact:true}).click();
await popup.getByRole('button',{name:'Copy Portal Link'}).waitFor();
assert.equal(await popup.getByRole('checkbox',{name:'Show quantities',exact:true}).isDisabled(),true);
assert.equal(await page.evaluate(()=>window.writes[0].report_display_overrides.show_quantity),false);
assert.deepEqual(await page.evaluate(()=>window.submissions),[[30,true]]);
await popup.close();

await page.goto('http://127.0.0.1:'+server.address().port+'?preview-only');
await page.getByText('Ceiling speaker',{exact:true}).waitFor();
await page.getByRole('button',{name:'Customize'}).click();
await page.getByRole('checkbox',{name:'Show quantities',exact:true}).uncheck();
await page.getByRole('button',{name:'Save to Proposal'}).click();
await page.waitForFunction(()=>window.writes[0]?.report_display_overrides.show_quantity===false);
assert.deepEqual(await page.evaluate(()=>window.submissions),[]);
await page.goto('http://127.0.0.1:'+server.address().port+'?report-draft');
await page.getByTitle('Proposal document preview').waitFor();
assert.deepEqual(await page.evaluate(()=>window.renders), [{
  template:'t2',promise:false,options:{hideAllPrices:true},cover:'https://example.test/cover.jpg',
}]);
assert.equal(await page.getByRole('button',{name:'Customer Portal'}).count(),0);
assert.deepEqual(await page.evaluate(()=>window.writes),[]);
console.log('Live preview popup: responsive layout, customization, submission and delivery gating passed with mocked backend');
}finally{await browser?.close();server?.close();await rm(dir,{recursive:true,force:true});}
