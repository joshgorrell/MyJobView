import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
const dir = await mkdtemp(join(tmpdir(), 'preview-'));
const fixture = `export const useAuth=()=>({profile:{id:'rep',organization_id:'org',role:'sales'},user:{id:'rep'}});window.writes=[];window.opens=[];window.open=(...args)=>window.opens.push(args);
const proposal={id:'p',title:'Customer Preview Test',proposal_number:'P-100',is_portal_visible:!location.search.includes('offline'),is_active_revision:!location.search.includes('superseded'),current_portal_version:1,status:new URLSearchParams(location.search).get('status')||'sent',contacts:{full_name:'Bruce Willis'},total:1500,subtotal:1500,tax:0,deposit_amount_due:500,deposit_invoice_id:'inv',expires_at:'2099-01-01',valid_until:location.search.includes('expired')?'2020-10-07':null};
export const supabase={async rpc(name,args){if(name==='get_customer_proposal_representative')return {data:{name:'Test Rep',email:'rep@example.test',phone:'785-555-0100',phone_kind:'office',office_phone:'785-555-0100',rep_phone:location.search.includes('no-rep-phone')?null:'785-555-0101'},error:null};if(name==='get_proposal_display_template')return {data:{template:null,can_customize:true},error:null};window.writes.push(['rpc',name,args]);return {data:name==='start_proposal_engagement'?'visit-1':true,error:null}},from(table){let single=false;const result=()=>Promise.resolve({error:null,data:table==='proposals'?proposal:table==='proposal_rooms'?Array.from({length:8},(_,i)=>({id:'room'+i,name:'Room '+i,show_scope:true,description:'Installation scope and system details. '.repeat(30)})):table==='invoices'?[{id:'inv',invoice_number:'DEP-100',invoice_type:'deposit',status:'submitted',qbo_invoice_id:'qbo',total:500,amount_due:500,amount_paid:0}]:single?null:[]});const q=new Proxy({},{get(_,key){if(key==='then')return(a,b)=>result().then(a,b);if(key==='single'||key==='maybeSingle')return()=>{single=true;return result()};if(['insert','update','delete','upsert','rpc'].includes(key))return(...args)=>{window.writes.push([table,key,args]);return q};return()=>q}});return q}};`;
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {PortalProposalDetail} from './src/components/Portal/PortalProposalDetail';createRoot(document.getElementById('root')).render(<div id="preview-scroll" style={location.search.includes("overlay")?{height:"calc(100vh - 64px)",overflowY:"auto",marginTop:64}:undefined}><PortalProposalDetail proposalId="p" onBack={()=>{}} previewMode={!location.search.includes("live")} hideExpiration={location.search.includes("order")}/></div>);`;
await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',outfile:join(dir,'app.js'),plugins:[{name:'fixture',setup(b){b.onResolve({filter:/(?:^|\/)supabase(?:\.ts)?$|contexts\/AuthContext$/},()=>({path:'fixture',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:fixture}));}}]});
const css=(await readdir('dist/assets')).find(x=>x.startsWith('index-')&&x.endsWith('.css'));
await writeFile(join(dir,'style.css'),await readFile('dist/assets/'+css));
await writeFile(join(dir,'index.html'),'<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
const server=createServer(async(req,res)=>{const file=req.url.startsWith('/app.js')?'app.js':req.url.startsWith('/style.css')?'style.css':'index.html';res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(await readFile(join(dir,file)));});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
try {
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox']});const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 for(const width of [320,390,768,1024,1440,1920]){await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:'+server.address().port);await page.getByRole('button',{name:'Approve Proposal',exact:true}).waitFor();
 for(const name of ['Approve Proposal','Ask Questions / Comment','Pay Now'])assert.ok(await page.getByRole('button',{name,exact:true}).isDisabled(),name);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 const layout=await page.evaluate(()=>{
  const grid=document.querySelector('main > div');const [scope,sidebar]=grid.children;
  const a=scope.getBoundingClientRect(),b=sidebar.getBoundingClientRect();
  return {position:getComputedStyle(sidebar).position,scopeTop:a.top,scopeBottom:a.bottom,sidebarTop:b.top,scopeLeft:a.left,sidebarLeft:b.left};
 });
 assert.notEqual(layout.position,'sticky');assert.notEqual(layout.position,'fixed');
 if(width<1280){assert.ok(layout.sidebarTop>=layout.scopeBottom);assert.equal(layout.scopeLeft,layout.sidebarLeft);}else{
  assert.equal(layout.scopeTop,layout.sidebarTop);
  const before=layout.sidebarTop;await page.evaluate(()=>window.scrollTo(0,400));
  const after=await page.locator('main > div > div').nth(1).evaluate(el=>el.getBoundingClientRect().top);
  assert.ok(after<before-300,'Sidebar scrolls with proposal instead of remaining pinned');
 }
 const contacts = page.getByRole('region',{name:'Your representative'});
 await contacts.getByRole('link',{name:'Call my Rep'}).waitFor();
 assert.equal(await contacts.getByRole('link',{name:'Call the Office'}).getAttribute('href'),'tel:7855550100');
 assert.equal(await contacts.getByRole('link',{name:'Call my Rep'}).getAttribute('href'),'tel:7855550101');
 assert.equal(await contacts.getByRole('link',{name:'Email my Rep'}).getAttribute('href'),'mailto:rep@example.test');
 const links = await contacts.getByRole('link').evaluateAll(els => els.map(el => el.getBoundingClientRect().top));
 assert.equal(links.length,3,'All contact links fit or wrap');
 assert.deepEqual(await page.evaluate(()=>window.writes),[]);assert.deepEqual(await page.evaluate(()=>window.opens),[]);
 console.log(width+': preview renders; approval, messages, and payments disabled; no writes, payment windows, or horizontal overflow');}
 await page.goto('http://127.0.0.1:'+server.address().port+'?overlay');
 await page.getByRole('button',{name:'Approve Proposal',exact:true}).waitFor();
 const sidebar=page.locator('main > div > div').nth(1);const before=await sidebar.evaluate(el=>el.getBoundingClientRect().top);
 await page.locator('#preview-scroll').evaluate(el=>el.scrollTop=400);
 const after=await sidebar.evaluate(el=>el.getBoundingClientRect().top);assert.ok(after<before-300,'Sidebar scrolls inside customer preview overlay');
 console.log('Customer preview overlay: sidebar follows scrolling');
 await page.goto('http://127.0.0.1:'+server.address().port+'?expired');await page.getByRole('button',{name:'Request Reactivation',exact:true}).waitFor();assert.ok(await page.getByRole('button',{name:'Request Reactivation',exact:true}).isDisabled());await page.getByText('Expired on October 7, 2020').waitFor();
 assert.equal(await page.getByRole('button',{name:'Approve Proposal',exact:true}).count(),0);
 await page.getByRole('link',{name:'Call my Rep'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Pay Now',exact:true}).count(),0);
 assert.deepEqual(await page.evaluate(()=>window.writes),[]);assert.deepEqual(errors,[]);console.log('Expired preview: reactivation blocked; no browser errors');
 for(const query of ['live&offline','live&superseded']){
  await page.goto('http://127.0.0.1:'+server.address().port+'?'+query);
  await page.getByText('Your proposal is currently unavailable.',{exact:false}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Approve Proposal',exact:true}).count(),0);
  assert.ok(!(await page.evaluate(()=>window.writes)).some(row=>row[1]==='start_proposal_engagement'));
 }
 await page.goto('http://127.0.0.1:'+server.address().port+'?live&status=portal');
 await page.bringToFront();
 await page.getByRole('button',{name:'Approve Proposal',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Approve Proposal',exact:true}).isEnabled(),true,'Viewed proposal remains approvable');
 await page.waitForFunction(()=>window.writes.some(row=>row[0]==='rpc'&&row[1]==='start_proposal_engagement'));
 assert.ok(await page.locator('[data-engagement-section="room:room0"]').isVisible());
 assert.ok(await page.getByText('Proposal visits, approximate active viewing time, and selected interactions',{exact:false}).isVisible());
 await page.getByRole('button',{name:'Request Changes',exact:true}).click();
 await page.waitForFunction(()=>window.writes.some(row=>row[1]==='report_proposal_engagement'&&row[2].p_clicks.change_request_clicked===1));
 assert.equal(await page.getByRole('button',{name:'Pay Deposit Now',exact:true}).count(),0);
 await page.goto('http://127.0.0.1:'+server.address().port+'?live&status=approved&expired&no-rep-phone');
 assert.equal(await page.getByRole('button',{name:'Pay Deposit Now',exact:true}).isEnabled(),true,'Approved proposal keeps its deposit payment control');
 assert.equal(await page.getByText('Proposal Expired',{exact:true}).count(),0);
 assert.equal(await page.getByRole('link',{name:'Call my Rep'}).count(),0);
 await page.goto('http://127.0.0.1:'+server.address().port+'?live&order');
 await page.getByRole('button',{name:'Approve Proposal',exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.writes),[],'Sales-order viewer excluded from proposal tracking');
 assert.deepEqual(errors,[]);console.log('Live customer viewer: annotations, analytics notice, viewed-proposal actions, click tracking, and sales-order exclusion pass');

 // Regression: render the actual builder stylesheet and resize its Areas panel without changing the viewport.
 const builderSource = await readFile('src/components/Proposals/ProposalBuilderCompact.tsx', 'utf8');
 const gridCss = [...builderSource.matchAll(/<style>\{\`\s*([\s\S]*?)\`\}<\/style>/g)].map(match => match[1]).find(css => css.includes('.proposal-adaptive-grid'));
 assert.ok(gridCss, 'Builder adaptive grid CSS exists');
 await page.setViewportSize({width: 1366, height: 900});
 const columns = ['sku','description','qty','cost','price','laborPhase','laborHrs','laborRate','laborTotal','lineTotal'];
 const header = columns.map(c => '<th data-column="'+c+'">'+c+'</th>').join('');
 const cells = columns.map(c => '<td data-column="'+c+'" data-label="'+c+'">'+(c==='description'?'<span class="proposal-description-text">Long product description that should stay on one line</span>':'$502.45')+'</td>').join('');
 await page.setContent('<style>body{margin:0}table{width:100%}'+gridCss+'</style><div style="display:flex"><aside id="areas" style="width:256px;flex-shrink:0;display:none"></aside><div id="grid" style="flex:1;min-width:0;container-type:inline-size"><table class="proposal-adaptive-grid"><thead><tr><th style="width:64px">Select</th>'+header+'<th style="width:96px">Actions</th></tr></thead><tbody><tr><td>☐</td>'+cells+'<td>Actions</td></tr></tbody></table></div></div>');
 const rowDisplay = () => page.locator('tbody tr').evaluate(el=>getComputedStyle(el).display);
 assert.equal(await rowDisplay(),'table-row');
 await page.locator('#areas').evaluate(el=>el.style.display='block');
 assert.equal(await rowDisplay(),'table-row','Opening Areas on desktop must preserve table rows');
 assert.equal(await page.locator('thead th[data-column="sku"]').evaluate(el=>getComputedStyle(el).display),'table-cell');
 assert.equal(await page.locator('td[data-column="description"] span').evaluate(el=>getComputedStyle(el).whiteSpace),'nowrap');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.setViewportSize({width: 820,height:1180});
 assert.equal(await rowDisplay(),'grid','Narrow tablet retains responsive item cards');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'Tablet with Areas open stays within the viewport');
 await page.setViewportSize({width:390,height:844});
 assert.equal(await rowDisplay(),'grid','Phone retains responsive item cards');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 // Exercise the phone-specific rules with the same row attributes as the builder.
 await page.locator('#areas').evaluate(el=>el.style.display='none');
 const item = page.locator('tbody tr');
 await item.evaluate(el=>{
   el.querySelector('[data-column="sku"]').textContent='MODEL'+ '0123456789'.repeat(9);
   el.dataset.mobileItem='true';el.dataset.mobileExpanded='false';
   el.lastElementChild.innerHTML='<button class="proposal-mobile-details" aria-expanded="false">Edit / details</button><div class="proposal-item-actions"><button>Remove</button></div>';
   el.querySelector('.proposal-mobile-details').addEventListener('click',e=>{
     const expanded=el.dataset.mobileExpanded==='false';
     el.dataset.mobileExpanded=String(expanded);e.currentTarget.setAttribute('aria-expanded',String(expanded));
   });
 });
 for(const width of [320,375,390,430]){
   await page.setViewportSize({width,height:844});
   assert.equal(await item.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),6);
   assert.equal(await item.locator('[data-column="laborHrs"]').isVisible(),false);
   assert.equal(await item.locator('[data-column="lineTotal"]').isVisible(),true);
   assert.ok(await item.locator('[data-column="sku"]').evaluate(cell=>cell.scrollWidth<=cell.clientWidth),'Long model wraps within its phone card cell');
   const details=item.locator('.proposal-mobile-details');
   assert.ok((await details.boundingBox()).height>=44);
   await details.click();
   assert.equal(await item.locator('[data-column="laborHrs"]').isVisible(),true);
   assert.equal(await item.locator('.proposal-item-actions').isVisible(),true);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   await details.click();
   assert.equal(await item.locator('.proposal-item-actions').isVisible(),false);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 }
 await page.setViewportSize({width:820,height:1180});
 assert.equal(await item.locator('.proposal-mobile-details').isVisible(),false);
 assert.equal(await item.locator('[data-column="laborHrs"]').isVisible(),true);
 await page.setViewportSize({width:1366,height:900});
 assert.equal(await rowDisplay(),'table-row');
 assert.equal(await item.locator('[data-column="laborHrs"]').isVisible(),true);
 console.log('Proposal grid retains desktop rows when Areas opens; narrow tablet and phone retain responsive cards');

 // Use the builder's actual utility classes and the built application stylesheet.
 const builderContainerClass = builderSource.match(/const containerClass = "([^"]+)"/)?.[1];
 const pricingDetailsClass = builderSource.match(/id="proposal-pricing-details"[^>]*className="([^"]+)"/)?.[1];
 const pricingFooterClass = builderSource.split('{/* Footer - Pricing Summary */}')[1]?.match(/className="([^"]+)"/)?.[1];
 assert.ok(builderContainerClass && pricingDetailsClass && pricingFooterClass);
 const appCss = await readFile(join(dir,'style.css'),'utf8');
 for (const [width, height] of [
   [390, 844], [440, 956], [844, 390],
   [744, 1133], [820, 1180], [1180, 820],
   [1024, 768], [1366, 900], [1920, 1080],
 ]) {
   await page.setViewportSize({width,height});
   await page.setContent('<main class="'+builderContainerClass+'"><div style="height:1200px">Items</div><section hidden id="pricing-fixture" class="'+pricingDetailsClass+'"><div style="height:850px">Pricing details</div><p id="last-pricing-detail">Final price</p></section><footer class="'+pricingFooterClass+'"><button aria-expanded="false">Pricing</button></footer></main>');
   await page.addStyleTag({content:appCss});
   const footer = page.locator('footer');
   const toggle = footer.getByRole('button',{name:'Pricing'});
   await toggle.evaluate(button => button.addEventListener('click', () => {
     const details = document.querySelector('#pricing-fixture');
     details.hidden = !details.hidden;
     button.setAttribute('aria-expanded', String(!details.hidden));
   }));
   const details = page.locator('#pricing-fixture');
   assert.equal(await details.isVisible(),false);
   assert.equal(await footer.evaluate(el=>getComputedStyle(el).position),'fixed');
   for (const y of [0, 500]) {
     await page.evaluate(offset=>window.scrollTo(0,offset),y);
     assert.equal(await footer.evaluate(el=>el.getBoundingClientRect().bottom),height);
   }
   await toggle.click();
   assert.equal(await details.isVisible(),true);
   await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
   const geometry = await page.evaluate(()=>({
     scroll:window.scrollY,
     footerTop:document.querySelector('footer').getBoundingClientRect().top,
     footerBottom:document.querySelector('footer').getBoundingClientRect().bottom,
     lastBottom:document.querySelector('#last-pricing-detail').getBoundingClientRect().bottom,
     detailOverflow:getComputedStyle(document.querySelector('#pricing-fixture')).overflowY,
     horizontalOverflow:document.documentElement.scrollWidth>innerWidth,
   }));
   assert.ok(geometry.scroll>0);
   assert.equal(geometry.footerBottom,height);
   assert.ok(geometry.lastBottom<=geometry.footerTop);
   assert.equal(geometry.detailOverflow,'visible');
   assert.equal(geometry.horizontalOverflow,false);
   await toggle.click();
   assert.equal(await details.isVisible(),false);
   assert.equal(await footer.evaluate(el=>el.getBoundingClientRect().bottom),height);
 }
} finally {await browser?.close();server.close();await rm(dir,{recursive:true,force:true});}
