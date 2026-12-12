import assert from'node:assert/strict';import{build}from'esbuild';import{mkdtemp,readFile,readdir,writeFile,rm,mkdir}from'node:fs/promises';import{tmpdir}from'node:os';import{join}from'node:path';import{createServer}from'node:http';import{chromium}from'playwright';import{resetFixture,loadGenerator,requestDocument}from'./document-fixture.mjs';
const dir=await mkdtemp(join(tmpdir(),'model-sku-browser-'));
const fixture=`window.calls=[];const params=new URLSearchParams(location.search);export const useAuth=()=>({user:{id:'rep'},profile:{id:'rep',organization_id:'org',role:params.get('role')||'sales'},companySettings:{id:'company'}});export const notify=()=>{};export const requestConfirmation=async()=>false;
const flags={presentation_style:params.get('style')||'classic',include_cover_page:true,show_model_number:params.get('model')!=='0',show_sku:params.get('sku')!=='0',show_item_color:true,show_quantity:true,show_unit_price:params.get('pricing')!=='investment',show_line_item_total:params.get('pricing')!=='investment',show_installed_price:params.get('pricing')!=='investment',show_labor_total:params.get('pricing')!=='investment',show_labor_hours:params.get('pricing')!=='investment',show_labor_rate:params.get('pricing')!=='investment',show_area_descriptions:true,show_area_subtotals:params.get('pricing')!=='investment',show_scope_of_work:params.get('scope')!=='0',show_subtotal:params.get('pricing')!=='investment',show_discount:params.get('pricing')!=='investment',show_project_management_fee:params.get('pricing')!=='investment'};
const product={id:'product',manufacturer_model_number:'Existing alias',sku:'FACTORY-9',manufacturer_id:'maker',is_active:true,item_type:'material',item_color:'White',sales_description:'Ceiling speaker',cost:100,our_price:150};
const proposal={id:'proposal',organization_id:'org',proposal_number:'P-1',title:'Home cinema',report_template_id:'company-template',status:'sent',contacts:{full_name:'Customer'},total:487.19,subtotal:525,discount_amount:105,project_management_amount:30,expires_at:'2099-01-01'};
const tables={manufacturers:[{id:'maker',name:'Maker'}],products:[product],profiles:[{}],proposal_report_templates:[{id:'company-template',name:'Company locked',is_default:true,is_personal:false,created_by:'admin',...flags},{id:'personal-template',name:'My template',is_default:false,is_personal:true,created_by:'rep',...flags}],proposals:[proposal],proposal_settings:[{scope_of_work:'Install and commission the theater',class_display_mode:'none'}],proposal_rooms:[{id:'room',name:'Media room',show_scope:true}],proposal_line_items:[{id:'item',room_id:'room',description:'Ceiling speaker',quantity:3,unit_price:100,line_total:300,labor_total:225,labor_hours:1,labor_rate:75,is_hidden:false,products:{sku:'MFR-X-009',manufacturer_model_number:'Theater alias',item_color:'White'}}]};
export const supabase={from(table){let one=false;const q=new Proxy({},{get(_,key){if(key==='then')return(resolve,reject)=>Promise.resolve({data:one?(tables[table]||[])[0]||null:tables[table]||[],error:null}).then(resolve,reject);return(...args)=>{window.calls.push(['query',table,key,...args]);if(key==='single'||key==='maybeSingle')one=true;return q}}});return q},rpc:async(name,args)=>{window.calls.push(['rpc',name,args]);return{data:name==='get_proposal_display_template'?{template:flags,can_customize:false}:name==='start_proposal_engagement'?'visit':null,error:params.has('fail')&&name==='get_proposal_display_template'?{message:'Failed'}:null}},functions:{invoke:async()=>({data:null,error:null})},storage:{from:()=>({createSignedUrl:async()=>({data:null,error:null})})}};`;
const source=`import React from'react';import{createRoot}from'react-dom/client';import Single from'./src/components/Products/SinglePageProductForm';import Comprehensive from'./src/components/Products/ComprehensiveProductForm';import Templates from'./src/components/Proposals/ProposalTemplateManager';import{PortalProposalDetail}from'./src/components/Portal/PortalProposalDetail';const p=new URLSearchParams(location.search),edit=p.has('edit')?'product':undefined;createRoot(document.getElementById('root')).render(p.get('view')==='portal'?<PortalProposalDetail proposalId="proposal" previewMode onBack={()=>{}}/>:p.get('view')==='templates'?<Templates/>:p.get('view')==='comprehensive'?<Comprehensive productId={edit} onClose={()=>{}} onSave={()=>{}}/>:<Single productId={edit} onClose={()=>{}} onSave={()=>{}}/>);`;
const server=createServer(async(req,res)=>{const name=req.url.startsWith('/app.js')?'app.js':req.url.startsWith('/style.css')?'style.css':'index.html';res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html');res.end(await readFile(join(dir,name)));});let browser;
try{
 await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',outfile:join(dir,'app.js'),plugins:[{name:'fixtures',setup(b){b.onResolve({filter:/supabase$|contexts\/AuthContext$|lib\/feedback$/},()=>({path:'fixture',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:fixture,loader:'tsx',resolveDir:process.cwd()}));}}]});
 const css=(await readdir('dist/assets')).find(p=>p.startsWith('index-')&&p.endsWith('.css'));await writeFile(join(dir,'style.css'),await readFile('dist/assets/'+css));await writeFile(join(dir,'index.html'),'<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="style.css"><body><div id="root"></div><script src="app.js"></script></body>');await new Promise(r=>server.listen(0,'127.0.0.1',r));
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));const url='http://127.0.0.1:'+server.address().port;
 for(const view of['single','comprehensive']){
  await page.goto(url+'?view='+view);const model=page.getByPlaceholder(view==='single'?'Enter model number':'MFG-123-ABC',{exact:true}),sku=view==='single'?page.getByLabel(/^SKU\b/):page.getByPlaceholder('Manufacturer / distributor ordering SKU',{exact:true});
  await model.fill('Theater alias');await sku.waitFor();await page.waitForFunction(input=>input.value==='Theater alias',await sku.elementHandle());
  assert.equal(await sku.inputValue(),'Theater alias');await sku.fill('FACTORY-7');await model.fill('New theater alias');assert.equal(await sku.inputValue(),'FACTORY-7','Manual purchasing SKU remains independent');
  await page.goto(url+'?view='+view+'&edit');await model.waitFor();await page.waitForFunction(()=>Array.from(document.querySelectorAll('input')).some(i=>i.value==='FACTORY-9'));await model.fill('Renamed alias');assert.equal(await sku.inputValue(),'FACTORY-9','Editing existing model never overwrites purchasing SKU');
 }
 for(const width of[320,390,768,1440])for(const theme of['light','dark']){
  await page.setViewportSize({width,height:1000});await page.goto(url+'?view=portal&model=1&sku=1');await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.getByText('Model: Theater alias',{exact:true}).waitFor();await page.getByText('SKU: MFR-X-009',{exact:true}).waitFor();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Portal fits '+width);const row=page.getByRole('row').filter({hasText:'Ceiling speaker'});assert.ok((await row.innerText()).includes('$525.00'));
 }
 for(const [model,sku]of[[0,1],[1,0],[0,0]]){await page.goto(url+'?view=portal&model='+model+'&sku='+sku);await page.getByText('Ceiling speaker',{exact:true}).waitFor();assert.equal(await page.getByText('Model: Theater alias',{exact:true}).count(),model);assert.equal(await page.getByText('SKU: MFR-X-009',{exact:true}).count(),sku);}
 for(const style of ['residential_signature','commercial_professional']){
  await page.goto(url+'?view=portal&style='+style+'&pricing=investment&scope=0');
  await page.getByText('Ceiling speaker',{exact:true}).waitFor();
  assert.ok(await page.getByText('$487.19',{exact:true}).isVisible());
  assert.equal(await page.getByText('Project Scope of Work',{exact:true}).count(),0);
  assert.ok(!(await page.getByRole('row').filter({hasText:'Ceiling speaker'}).innerText()).includes('$'));
  assert.equal(await page.getByText('Room Subtotal:',{exact:true}).count(),0);
  await page.goto(url+'?view=portal&style='+style);
  await page.getByText('Install and commission the theater',{exact:true}).waitFor();
  assert.ok(await page.getByText('$487.19',{exact:true}).isVisible());
 }
 await page.goto(url+'?view=portal&fail');await page.getByRole('alert').waitFor();assert.equal(await page.getByText('Ceiling speaker',{exact:true}).count(),0,'Template failure cannot reveal fallback pricing');
 for(const role of['sales','manager','admin']){await page.goto(url+'?view=templates&role='+role);await page.getByText('Company locked',{exact:true}).first().waitFor();assert.equal(await page.locator('button[title=Edit]').count(),role==='admin'?1:0,'Company edit is administrator-only');await page.getByRole('button',{name:'New Template',exact:true}).click();assert.equal(await page.locator('input[name=is_personal][value=false]').isDisabled(),role!=='admin');assert.ok(await page.locator('input[name=is_personal][value=true]').isEnabled());}
 await page.goto(url+'?view=templates&role=admin');await page.getByText('Company locked',{exact:true}).first().waitFor();await page.locator('button[title=Edit]').click();
 const styleBefore=await page.locator('#presentation-style').inputValue();
 await page.getByRole('button',{name:/Project investment Hide individual and room prices/}).click();
 assert.equal(await page.getByLabel('Unit Price',{exact:true}).isChecked(),false);
 assert.equal(await page.getByLabel('Show Subtotal for Each Area',{exact:true}).isChecked(),false);
 assert.equal(await page.locator('#presentation-style').inputValue(),styleBefore);
 await page.getByRole('button',{name:/Room totals Hide individual prices/}).click();
 assert.equal(await page.getByLabel('Show Subtotal for Each Area',{exact:true}).isChecked(),true);
 // Print the actual edge generator output, then inspect the resulting PDF separately.
 resetFixture();await loadGenerator();const response=await requestDocument();assert.equal(response.status,200);await page.setContent(await response.text());await page.pdf({path:process.env.PROPOSAL_TEST_PDF||'/tmp/mjv-248-proposal.pdf',format:'Letter',printBackground:true,preferCSSPageSize:true});await page.screenshot({path:'/tmp/mjv-248-proposal-screen.png',fullPage:true});
 // Render both existing-engine designs with representative fixture data.
 const evidence=process.env.PROPOSAL_EVIDENCE_DIR||'/tmp/mjv-proposal-evidence';await mkdir(evidence,{recursive:true});
 for(const style of ['residential_signature','commercial_professional']){
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:1000});await page.goto(url+'?view=portal&style='+style);
   await page.locator('[data-presentation="'+style+'"]').waitFor();
   await page.getByText('Ceiling speaker',{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
   assert.ok((await page.getByRole('row').filter({hasText:'Ceiling speaker'}).innerText()).includes('$525.00'));
   // DOM visibility alone does not guarantee the entrance fade has finished.
   await page.waitForFunction(()=>getComputedStyle(document.querySelector('main')).opacity==='1');
   await page.screenshot({path:join(evidence,style+'-portal-'+width+'.png'),fullPage:true,animations:'disabled'});
  }
  const f=resetFixture();f.template.presentation_style=style;f.template.include_cover_page=true;f.rows.organizations[0].name='Electronic Life';
  // Fictional representative multi-room schedule with coherent amounts.
  const base=f.rows.proposal_line_items[0];
  const count=style==='commercial_professional'?36:12;
  f.rows.proposals[0].title=style==='commercial_professional'?'Office Technology & Conference Systems':'Whole Home Media & Smart Living';
  f.rows.proposal_rooms=Array.from({length:4},(_,i)=>({id:'room-'+i,organization_id:'org',proposal_id:'proposal',name:(style==='commercial_professional'?['Reception','Conference Room','Training Room','Network Closet']:['Living Room','Home Theater','Patio','Primary Suite'])[i],sort_order:i}));
  f.rows.proposal_line_items=Array.from({length:count},(_,i)=>({...base,id:'line-'+i,room_id:'room-'+(i%4),description:'Ceiling speaker — installed and commissioned, including mounting and system verification.',sort_order:i}));
  Object.assign(f.rows.proposals[0],{parts_total:300*count,labor_total:225*count,subtotal:525*count,total:525*count});
  const result=await requestDocument();assert.equal(result.status,200);
  await page.setViewportSize({width:816,height:1056});await page.setContent(await result.text());
  await page.locator('.styled-cover').waitFor();await page.screenshot({path:join(evidence,style+'-document.png'),fullPage:true});
  // Downloads rasterize a 720px screen frame; native print checks alone miss this.
  const checkItemTableLayout=async label=>{
   const layout=await page.locator('.proposal-item-table').evaluateAll(tables=>tables.map(table=>{
    const amounts=Array.from(table.querySelectorAll('td.proposal-money'));
    const split=amounts.filter(cell=>{const range=document.createRange();range.selectNodeContents(cell);return range.getClientRects().length!==1;});
    const brokenHeaders=Array.from(table.querySelectorAll('th')).filter(cell=>{
     const css=getComputedStyle(cell), range=document.createRange();range.selectNodeContents(cell);
     return css.overflowWrap!=='normal'||css.wordBreak!=='normal'||(!/\s/.test(cell.textContent.trim())&&range.getClientRects().length!==1);
    });
    return {amounts:amounts.length,split:split.map(cell=>cell.textContent),brokenHeaders:brokenHeaders.map(cell=>cell.textContent),width:table.getBoundingClientRect().width,available:table.parentElement.clientWidth};
   }));
   assert.equal(layout.length,4,label+' has four item tables');
   for(const table of layout){
    assert.ok(table.amounts>0,label+' renders monetary cells');
    assert.deepEqual(table.split,[],label+' keeps complete monetary values on one line');
    assert.deepEqual(table.brokenHeaders,[],label+' does not break header words');
    assert.ok(table.width<=table.available+1,label+' table fits document width');
   }
  };
  await page.setViewportSize({width:720,height:960});
  const screenStyle=await page.addStyleTag({content:'body{padding:0!important;margin:0!important}.cover-page{height:960px;min-height:0!important}'});
  await checkItemTableLayout(style+' PDF download screen');
  await screenStyle.evaluate(element=>element.remove());
  // Letter page with half-inch margins: 7.5in (720 CSS px) of printable width.
  await page.emulateMedia({media:'print'});
  const headings=await page.locator('.proposal-area-heading').evaluateAll(nodes=>nodes.map(node=>({after:getComputedStyle(node).breakAfter,inside:getComputedStyle(node).breakInside})));
  assert.equal(headings.length,4,style+' has four area headings');
  assert.ok(headings.every(h=>h.after==='avoid'&&h.inside==='avoid'),style+' keeps each area heading with its following content');
  const tableHeaderBreaks=await page.locator('.proposal-item-table thead').evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).breakAfter));
  assert.ok(tableHeaderBreaks.every(value=>value==='avoid'),style+' keeps column headings with the first table row');
  await checkItemTableLayout(style+' native print');
  await page.setViewportSize({width:816,height:1056});
  const bytes=await page.pdf({path:join(evidence,style+'.pdf'),format:'Letter',printBackground:true,preferCSSPageSize:true});
  await page.emulateMedia({media:'screen'});
  assert.ok(bytes.toString('latin1').startsWith('%PDF-'));assert.ok((bytes.toString('latin1').match(/\/Type \/Page\b/g)||[]).length>=2);
 }
 assert.deepEqual(errors,[]);console.log('Template/model/SKU browser tests passed: both product forms, edited-SKU preservation, portal flags and failures at 320/390/768/1440 in both themes, administrator/personal creation controls, actual document print.');
}finally{await browser?.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
