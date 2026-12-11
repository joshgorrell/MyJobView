import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
const dir=await mkdtemp(join(tmpdir(),'live-preview-'));
const fixture=`export const useAuth=()=>({profile:{id:'rep',organization_id:'org'}});
export const EmailProposalModal=({deliveryMode})=>{window.openedEmail=deliveryMode;return null;};
const reviewed=Object.fromEntries(['details','scope','contract','billing','tax','fees'].map(section=>[section+'_reviewed_at','2026-12-10']));
const proposal={id:'p',contact_id:'contact',contacts:{full_name:'John Candy',company_name:'Candy Inc',email:null},title:'Test Proposal',proposal_number:'P-1',status:'designing',expires_at:null,total:250,tax_amount:0,report_template_id:'t',include_promise_page:true,report_display_overrides:{},tax_environment:'taxable',tax_project_type:'residential',proposal_line_items:[{count:1}],proposal_settings:{scope_of_work:'Install speakers',contract_id:'contract',require_deposit:false,deposit_type:'none',...reviewed}};
const templates=[{id:'t',name:'Standard',is_default:true,show_quantity:true},{id:'t2',name:'Summary',show_quantity:false}];
const items=[{id:'item',description:'Ceiling speaker',quantity:3,line_total:250,unit_price:50}];
export const supabase={
 functions:{invoke:async(name,{body})=>{
   const {templateId,displayOptions,coverPageImage}=body;
   const {includePromisePage,...options}=displayOptions;
   window.renders.push({promise:includePromisePage,template:templateId,options,cover:coverPageImage});
   const rows=Array.from({length:50},(_,i)=>'<tr style="height:42px"><td>Line '+(i+1)+'</td><td>Ceiling speaker</td><td>$140.50</td></tr>').join('');
   return {data:'<!DOCTYPE html><html><head><style>table{width:100%}td{border-bottom:1px solid #ccc}</style></head><body><div class="print-actions"><button>Print</button></div><p>Proposal fixture</p><table>'+rows+'</table></body></html>',error:null};
 }},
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
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {PreSendValidationModal} from './src/components/Proposals/PreSendValidationModal';import {ManualApprovalModal} from './src/components/Proposals/ManualApprovalModal';window.renders=[];window.writes=[];window.submissions=[];createRoot(document.getElementById('root')).render(location.search.includes('approval-dialog') ? <ManualApprovalModal proposalId="p" proposalNumber="P-1" contactEmail="user@example.test" onClose={()=>{window.approvalClosed=true}} onSuccess={()=>{}}/> : <PreSendValidationModal proposalId="p" proposalNumber="P-1" customerName="John Candy" proposalTitle="Test Proposal" organizationId="org" presentationLocked={location.search.includes("locked")} previewOnly={/preview-only|report-draft/.test(location.search)} reportDraft={location.search.includes("report-draft") ? {templateId:"t2",displayOptions:{hideAllPrices:true},includePromisePage:false,coverPageImage:"https://example.test/cover.jpg"} : undefined} onClose={()=>{}} onSend={async(...args)=>{window.submissions.push(args)}} onCopyLink={()=>{window.copiedPortalLink=true}} onEmailProposal={()=>{window.openedEmail=true}} onNavigateToSettings={()=>{}}/>);`;
let browser,server;
try {
await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',outfile:join(dir,'app.js'),plugins:[{name:'fixture',setup(b){b.onResolve({filter:/(?:^|\/)(?:supabase|AuthContext|EmailProposalModal)(?:\.tsx?)?$/},()=>({path:'fixture',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:fixture}));}}]});
const css=(await readdir('dist/assets')).find(x=>x.startsWith('index-')&&x.endsWith('.css'));
server=createServer(async(req,res)=>{try{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(await readFile(join(dir,'app.js')));}else if(req.url==='/style.css'){res.setHeader('Content-Type','text/css');res.end(await readFile('dist/assets/'+css));}else{res.setHeader('Content-Type','text/html');res.end('<html><head><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><div aria-hidden="true" style="position:fixed;inset:0;z-index:2147483647"></div><script src="/app.js"></script></body></html>');}}catch{res.statusCode=500;res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox']});
const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port);
await page.getByText('John Candy | Test Proposal', {exact:true}).waitFor();
const submission = page.getByRole('dialog',{name:'Share Proposal'});
assert.equal(await submission.evaluate(el=>el.matches(':modal')), true);
const visibility = submission.getByRole('switch');
assert.equal(await submission.getByRole('button',{name:/Email Proposal Link/}).isDisabled(),true);
assert.equal(await submission.getByRole('button',{name:/Email PDF/}).isDisabled(),true);
await submission.getByText('Viewable in Customer Portal',{exact:true}).click();
assert.equal(await visibility.isChecked(),false);
await submission.getByText('Viewable in Customer Portal',{exact:true}).click();
await page.getByRole('button',{name:'Preview Proposal'}).click();
const preview=page.getByRole('dialog',{name:'Proposal Preview'});
await preview.getByText('Ceiling speaker',{exact:true}).waitFor();
assert.equal(await preview.getByRole('button',{name:'Customer Portal'}).getAttribute('aria-pressed'),'true');
assert.equal(await preview.getByRole('button',{name:'Approve Proposal',exact:true}).isDisabled(),true);
assert.equal(await preview.getByRole('button',{name:'Email',exact:true}).isDisabled(),true);
await preview.getByRole('button',{name:'Customize'}).click();
const select = preview.getByRole('combobox',{name:'Proposal template'});
const quantity = preview.getByRole('checkbox',{name:'Show quantities',exact:true});
// Inspect the table header text directly. Older Chromium/Playwright combinations
// can expose a different accessible name once CSS capitalizes the header.
const quantityColumn = preview.locator('th').filter({hasText:/^qty$/i});
assert.equal(await quantity.isChecked(),true);
await select.selectOption('t2');
await page.waitForFunction(() => document.querySelector('select[aria-label="Proposal template"]').value === 't2');
await preview.getByText('Ceiling speaker',{exact:true}).waitFor();
await quantityColumn.waitFor({state:'hidden'});
assert.equal(await quantity.isChecked(),false);
await select.selectOption('t');
await quantityColumn.waitFor();
await preview.getByRole('checkbox',{name:'Show quantities',exact:true}).uncheck();
assert.equal(await quantityColumn.count(),0);
await preview.getByRole('button',{name:'Discard changes'}).click();
await quantityColumn.waitFor();
await preview.getByRole('checkbox',{name:'Show quantities',exact:true}).uncheck();
assert.equal(await preview.getByRole('button',{name:'Print',exact:true}).count(),1);
await preview.getByRole('button',{name:'Document',exact:true}).click();
await preview.getByTitle('Proposal document preview').waitFor();
const documentPreview = preview.frameLocator('iframe[title="Proposal document preview"]');
const documentContent = documentPreview.getByText('Proposal fixture', {exact:true});
await documentContent.waitFor();
assert.equal(await documentPreview.locator('.print-actions').isVisible(), false);
await documentContent.evaluate(element => {
  const previewWindow = element.ownerDocument.defaultView;
  previewWindow.print = () => { element.textContent = 'Print invoked'; };
});
await preview.getByRole('button',{name:'Print',exact:true}).click();
await documentPreview.getByText('Print invoked', {exact:true}).waitFor();
const downloadPromise=page.waitForEvent('download');
await preview.getByRole('button',{name:'Download PDF',exact:true}).click();
const download=await downloadPromise;
assert.equal(download.suggestedFilename(),'Proposal-P-1.pdf');
const pdf=(await readFile(await download.path())).toString('latin1');
assert.ok(pdf.startsWith('%PDF-'));
assert.match(pdf,/\/MediaBox \[0 0 612\.? 792\.?\]/);
assert.ok((pdf.match(/\/Type \/Page\b/g) || []).length > 1, 'long proposal must fit across Letter pages');
await page.waitForFunction(()=>window.renders.some(r=>r.options.showQuantity===false));
for(const width of [320,390,768,1024,1440,1920]){
  await page.setViewportSize({width,height:900});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.ok(await preview.getByTitle('Proposal document preview').isVisible());
}
await preview.getByRole('button',{name:'Customer Portal'}).click();
await preview.getByText('Ceiling speaker',{exact:true}).waitFor();
assert.equal(await quantityColumn.count(),0);
await preview.getByRole('button',{name:'Submit Proposal',exact:true}).click();
await preview.getByRole('button',{name:'Copy Portal Link'}).waitFor();
assert.equal(await preview.getByRole('checkbox',{name:'Show quantities',exact:true}).isDisabled(),true);
assert.equal(await page.evaluate(()=>window.writes[0].report_display_overrides.show_quantity),false);
assert.deepEqual(await page.evaluate(()=>window.submissions),[[30,true]]);
await preview.getByRole('button',{name:'Close Preview',exact:true}).click();
const delivery = page.getByRole('dialog',{name:'Share Proposal'});
await delivery.waitFor();
await delivery.getByRole('button',{name:/Copy Proposal Link/}).click();
assert.equal(await page.evaluate(()=>window.copiedPortalLink),true);
await delivery.getByRole('button',{name:/Email Proposal Link/}).click();
assert.equal(await page.evaluate(()=>window.openedEmail),'link');

await page.goto('http://127.0.0.1:'+server.address().port+'?preview-only');
await page.getByText('Ceiling speaker',{exact:true}).waitFor();
await page.getByRole('button',{name:'Customize'}).click();
await page.getByRole('checkbox',{name:'Show quantities',exact:true}).uncheck();
await page.getByRole('button',{name:'Save to Proposal'}).click();
await page.waitForFunction(()=>window.writes[0]?.report_display_overrides.show_quantity===false);
assert.deepEqual(await page.evaluate(()=>window.submissions),[]);
await page.goto('http://127.0.0.1:'+server.address().port+'?preview-only&locked');
const lockedPreview = page.getByRole('dialog',{name:'Proposal Preview'});
await lockedPreview.getByText('Ceiling speaker',{exact:true}).waitFor();
assert.equal(await lockedPreview.getByText('Unlock this proposal in the builder to submit it.', {exact:true}).count(),0);
assert.equal(await lockedPreview.locator('header').getByText('Standard',{exact:true}).count(),0);
assert.equal(await lockedPreview.getByRole('button',{name:'Print',exact:true}).isEnabled(),true);
await page.goto('http://127.0.0.1:'+server.address().port+'?locked');
await page.getByRole('dialog',{name:'Share Proposal'}).getByText('Unlock this proposal in the builder to submit it.',{exact:true}).waitFor();
await page.goto('http://127.0.0.1:'+server.address().port+'?report-draft');
await page.getByTitle('Proposal document preview').waitFor();
assert.deepEqual(await page.evaluate(()=>window.renders), [{
  template:'t2',promise:false,options:{hideAllPrices:true},cover:'https://example.test/cover.jpg',
}]);
assert.equal(await page.getByRole('button',{name:'Customer Portal'}).count(),0);
assert.deepEqual(await page.evaluate(()=>window.writes),[]);
await page.goto('http://127.0.0.1:'+server.address().port+'?approval-dialog');
const approval = page.getByRole('dialog',{name:'Approve Proposal'});
await approval.getByText('Contract total:', {exact:false}).waitFor();
assert.equal(await approval.evaluate(el=>el.matches(':modal')),true);
assert.equal(await approval.locator('header img').getAttribute('src'),'/MJV_icon.PNG');
await approval.getByRole('button',{name:'Cancel',exact:true}).click();
assert.equal(await page.evaluate(()=>window.approvalClosed),true);
console.log('Proposal submission and approval dialogs remain interactive above workspace overlays; preview, print, and Letter PDF checks passed');
}finally{await browser?.close();server?.close();await rm(dir,{recursive:true,force:true});}
