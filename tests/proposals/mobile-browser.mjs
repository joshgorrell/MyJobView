import './builder-mobile-contract.mjs';
import { build } from 'esbuild';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const directory = await mkdtemp(join(tmpdir(), 'mjv-proposals-mobile-'));
const fixture = `
export const profile={id:'rep',organization_id:'org',role:location.search.includes('admin')?'admin':'sales',proposal_visibility_scope:'own'};
export const useAuth=()=>({profile,loading:false});
export const checkProposalReadiness=async()=>({isReady:false,overallProgress:75,sections:[]});
export const markSectionReviewed=async()=>{};
export const markAllSectionsReviewed=async()=>{};
window.actions=[];
const records=Array.from({length:8},(_,i)=>({id:'p'+i,proposal_number:'PRO-01-'+i,title:'Project '+i+' with a long title to verify truncation',status:i===1?'expired':i===2?'designing':'sent',total:23371.93,created_at:'2026-09-08T12:00:00Z',sent_at:'2026-09-08T12:00:00Z',expires_at:'2026-10-08T12:00:00Z',contacts:{id:'c'+i,full_name:'Customer '+i+' Long Lastname'},profiles:{full_name:'Josh Gorrell'},revision_count:1,is_portal_visible:true}));
const pending={...records[0],id:location.search.includes('overlap')?'p0':'deposit',status:'approved',title:'Pending deposit project',contacts:{id:'cd',full_name:'Julio Eglesias'},require_deposit:true,deposit_paid:false,deposit_amount_due:1000,sales_order_id:'so'};
const settings={id:'settings',proposal_id:'p0',contract_id:null,scope_of_work:'Install the equipment.',selected_areas:[],deposit_type:'percentage',deposit_percent:40,acceptance_methods:[],payment_schedule:[]};
const settingsData={proposal_settings:settings,proposals:{
  ...records[0], organization_id:'org', is_locked:location.search.includes('locked'),
},organizations:{proposal_approval_days:30}};
function readRooms() {
  return JSON.parse(localStorage.getItem('proposal-rooms') || 'null') || [
    {id:'kitchen',name:'Kitchen',sort_order:0},
    {id:'garage',name:'Garage',sort_order:3},
  ];
}
function writeRooms(rooms) {
  localStorage.setItem('proposal-rooms', JSON.stringify(rooms));
}

export const supabase = {
  async rpc(name, args) {
    if (name !== 'reorder_proposal_areas' || args.p_proposal_id !== 'p0') throw new Error('Unexpected RPC');
    const rooms = readRooms();
    if (args.p_current_order.join() !== rooms.map(room => room.id).join()) throw new Error('Unexpected current order');
    writeRooms(args.p_new_order.map((id, sort_order) => ({...rooms.find(room => room.id === id),sort_order})));
    return {error:null};
  },
  auth: {getUser: async () => ({data:{user:{id:'rep'}}})},
  from(table) {
    let single = false;
    let search = '';
    let areaId, insertAreas, areaUpdate;
    function result() {
      if (location.search.includes('settings')) {
        if (table === 'proposal_rooms') {
          const rooms = readRooms();
          if (insertAreas) {
            const added = insertAreas.map(room => {
              if (room.proposal_id !== 'p0' || room.organization_id !== 'org') throw new Error('Room was inserted outside the proposal');
              if (room.sort_order <= Math.max(...rooms.map(room => room.sort_order))) throw new Error('Room must append');
              return {...room,id:room.name.toLowerCase()};
            });
            writeRooms([...rooms,...added]);
            return Promise.resolve({error:null,data:added});
          }
          if (areaUpdate) {
            const updated = rooms.map(room => room.id === areaId ? {...room,...areaUpdate} : room);
            writeRooms(updated);
            return Promise.resolve({error:null,data:updated.find(room => room.id === areaId)});
          }
          return Promise.resolve({error:null,data:rooms});
        }
        return Promise.resolve({error:null, data:settingsData[table] ?? (single ? null : [])});
      }
      const listData = {
        proposals_with_revision_count: search ? [] : records,
        proposals: [pending],
        sales_orders: [{id:'so', proposal_id:pending.id}],
        profiles: single ? [{proposals_hide_approved:true}] : [{id:'rep', full_name:'Sales Rep One'}],
      };
      const data = listData[table] ?? [];
      return Promise.resolve({data:single ? data[0] : data, error:null, count:data.length});
    }
    const query = new Proxy({}, {
      get(_, key) {
        if (key === 'then') return (resolve, reject) => result().then(resolve, reject);
        if (key === 'single' || key === 'maybeSingle') return () => { single = true; return result(); };
        if (key === 'eq') return (field, value) => { if (field === 'id') areaId = value; return query; };
        if (key === 'insert') return value => { insertAreas = value; return query; };
        if (key === 'update') return value => { areaUpdate = value; return query; };
        if (key === 'or') return value => { if (value.includes('ilike')) search = value; return query; };
        return () => query;
      }
    });
    return query;
  }
};
`;
const source = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import ProposalsList from './src/components/Proposals/ProposalsList';
import ProposalSettings from './src/components/Proposals/ProposalSettings';

const query = new URLSearchParams(location.search);
createRoot(document.getElementById('root')).render(query.has('settings') ? (
  <div className="fixed inset-0 overflow-hidden">
    <ProposalSettings proposalId="p0" onBack={()=>{}} cableLines={[]}
      historyActions={[{label:'View revision history',onOpen:()=>{}}]} />
  </div>
) : (
  <>
    <header style={{height:56}}>Electronic Life</header>
    <nav style={{height:40}}>Pipeline · Production · Dispatch</nav>
    <main className="px-3 py-3" style={query.has('clipped') ? {height:innerHeight - 146, overflowY:'auto'} : undefined}>
      <ProposalsList
        onSelectProposal={id=>window.actions.push(['proposal',id])}
        onCreateNew={()=>window.actions.push(['new'])}
        onSelectSalesOrder={id=>window.actions.push(['order',id])}
        onNavigateToSalesOrders={()=>window.actions.push(['orders'])}
      />
    </main>
  </>
));
`;
let browser;
const server=createServer(async(req,res)=>{try{const file=req.url.startsWith('/app.js')?'app.js':req.url.startsWith('/style.css')?'style.css':'index.html';res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(await readFile(join(directory,file)));}catch{res.writeHead(404);res.end();}});
try {
  await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',define:{'import.meta.env':'{}'},jsx:'automatic',outfile:join(directory,'app.js'),plugins:[{name:'fixtures',setup(b){b.onResolve({filter:/^\.\/supabase$|lib\/supabase$|contexts\/AuthContext$|lib\/proposalValidation$/},()=>({path:'fixture',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:fixture}));}}]});
  const css=(await readdir('dist/assets')).find(p=>p.startsWith('index-')&&p.endsWith('.css'));
  await writeFile(join(directory,'style.css'),await readFile('dist/assets/'+css));
  await writeFile(join(directory,'index.html'),'<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="style.css"></head><body><div id="root"></div><script src="app.js"></script></body></html>');
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH || undefined,args:['--no-sandbox']});
  const page=await browser.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  for(const size of [{width:390,height:760,min:5},{width:430,height:840,min:6},{width:375,height:667,min:4}]){
    await page.setViewportSize(size);await page.goto('http://127.0.0.1:'+server.address().port);
    const first=page.locator('#proposal-row-p0 > .sm\\:hidden > button');await first.waitFor();
    const visible=await page.locator('[id^="proposal-row-"]').evaluateAll(rows=>rows.filter(r=>{const b=r.getBoundingClientRect();return b.height>0&&b.bottom<=innerHeight}).length);
    assert.ok(visible>=size.min,JSON.stringify({size,visible}));
    if(process.env.PROPOSALS_SCREENSHOT_DIR)await page.screenshot({path:join(process.env.PROPOSALS_SCREENSHOT_DIR,`proposals-${size.width}.png`)});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.equal(await page.getByRole('button',{name:'New',exact:true}).count(),1);
    assert.equal(await page.locator('select').filter({visible:true}).count(),0);
    await first.click();assert.equal(await first.getAttribute('aria-expanded'),'true');
    assert.equal(await page.evaluate(()=>window.actions.length),0);
    assert.ok((await page.locator('#proposal-details-p0').innerText()).includes('$23,371.93'));
    await page.getByRole('button',{name:'Proposal actions',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'Duplicate',exact:true}).isVisible(),true);
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('group', {name:'Proposal actions'}).count(), 0);
    assert.equal(await page.getByRole('button', {name:'Proposal actions',exact:true}).evaluate(button => button === document.activeElement), true);
    const second=page.locator('#proposal-row-p1 > .sm\\:hidden > button');await second.click();
    assert.equal(await first.getAttribute('aria-expanded'),'false');assert.equal(await second.getAttribute('aria-expanded'),'true');
    await second.click();assert.equal(await second.getAttribute('aria-expanded'),'false');
    await second.focus();await page.keyboard.press('Enter');assert.equal(await second.getAttribute('aria-expanded'),'true');
    await page.getByRole('button',{name:'Open Proposal',exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>window.actions.at(-1)),['proposal','p1']);
    await page.getByRole('button',{name:'1 Awaiting Deposit',exact:true}).click();
    await page.getByRole('button',{name:'Open Sales Order',exact:true}).click();assert.deepEqual(await page.evaluate(()=>window.actions.at(-1)),['order','so']);
    assert.equal(await page.locator('#proposal-row-deposit').count(),1);
    await page.getByRole('button',{name:'Sales Orders',exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>window.actions.at(-1)),['orders']);
    await page.getByRole('button',{name:'Filter proposals',exact:true}).click();assert.equal(await page.getByRole('heading',{name:'Filter Proposals',exact:true}).isVisible(),true);
    await page.getByRole('button',{name:'Filter proposals',exact:true}).click();
    await page.getByRole('button',{name:'New',exact:true}).click();assert.deepEqual(await page.evaluate(()=>window.actions.at(-1)),['new']);
    console.log(size.width+'x'+size.height+': '+visible+' collapsed rows visible; expansion and actions pass');
  }
  await page.goto('http://127.0.0.1:'+server.address().port+'?overlap');
  await page.locator('#proposal-row-p0').waitFor();
  assert.equal(await page.locator('#proposal-row-p0').count(),1);
  await page.getByRole('button',{name:'1 Awaiting Deposit',exact:true}).click();
  assert.equal(await page.locator('#proposal-details-p0').isVisible(),true);
  await page.getByRole('textbox',{name:'Search proposals',exact:true}).fill('no matches');
  await page.waitForFunction(()=>document.querySelectorAll('[id^="proposal-row-"]').length===1);
  assert.equal(await page.locator('#proposal-row-p0').count(),1);
  assert.equal(await page.locator('#proposal-details-p0').count(),0);
  console.log('Pending deposits deduplicated and accessible with empty search results');
  for (const width of [768, 820, 1024, 1194]) {
    await page.setViewportSize({width,height:900});
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.locator('#proposal-row-p0').waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false, 'Proposal list fits at '+width+'px');
    assert.equal(await page.getByRole('button',{name:width<1024?'New':'New Proposal',exact:true}).isVisible(),true);
  }
  await page.setViewportSize({width:1280,height:900});await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('#proposal-row-p0').waitFor();
  assert.equal(await page.locator('#proposal-row-deposit').isVisible(),false);
  assert.equal(await page.getByRole('button',{name:'New Proposal',exact:true}).isVisible(),true);
  assert.equal(await page.locator('select').filter({visible:true}).count(),1);
  assert.equal(await page.locator('#proposal-row-p0 > .sm\\:hidden > button').isVisible(),false);
  for (const [id, action] of [['p1', 'Reopen for Customer'], ['p2', 'Mark as Active']]) {
    const trigger = page.locator('#proposal-row-' + id).getByRole('button', {name:'Proposal actions',exact:true});
    await trigger.click();
    const menu = page.getByRole('group', {name:'Proposal actions'});
    assert.equal(await menu.getByRole('button', {name:action,exact:true}).isVisible(), true);
    assert.equal(await menu.getByRole('button', {name:'Manual Approve',exact:true}).count(), 0);
    await page.keyboard.press('Escape');
  }
  for (const size of [{width:390,height:440}, {width:1024,height:440}]) {
    await page.setViewportSize(size);
    await page.goto('http://127.0.0.1:'+server.address().port+'?clipped');
    const row = page.locator('#proposal-row-p0');
    await row.waitFor();
    if (size.width < 640) await row.locator('.sm\\:hidden > button').click();
    const trigger = row.getByRole('button', {name:'Proposal actions',exact:true});
    await trigger.evaluate(button => button.scrollIntoView({block:'center'}));
    await trigger.click();
    const menu = page.getByRole('group', {name:'Proposal actions'});
    const bounds = await menu.boundingBox();
    assert.ok(bounds && bounds.y >= 7 && bounds.y + bounds.height <= size.height - 7);
    assert.equal(await menu.evaluate(element => element.closest('main')), null);
    assert.ok(await menu.evaluate(element => element.scrollHeight > element.clientHeight));
    assert.equal(await menu.getByRole('button', {name:'Manual Approve',exact:true}).count(), 1);

    await menu.hover();
    await page.mouse.wheel(0, 1000);
    const lastAction = menu.getByRole('button', {name:'Delete',exact:true});
    await page.waitForFunction(() => {
      const menu = document.getElementById('proposal-actions-menu');
      const last = menu?.lastElementChild;
      if (!last) return false;
      const {x, y, width, height} = last.getBoundingClientRect();
      return last.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
    await lastAction.click({trial:true});
    await menu.getByRole('button', {name:'Duplicate',exact:true}).click();
    assert.equal(await menu.count(), 0);
    assert.equal(await page.getByRole('heading', {name:'Duplicate Proposal',exact:true}).isVisible(), true);
  }
  for (const size of [{width:390,height:440}, {width:1024,height:440}, {width:1440,height:900}]) {
    await page.setViewportSize(size);
    await page.goto('http://127.0.0.1:'+server.address().port+'?clipped&admin');
    await page.locator('#proposal-row-p0').waitFor();
    const trigger = page.getByRole('button', {name:size.width < 1024 ? 'Filter proposals' : /^Filters(?: \d+)?$/});
    await trigger.click();
    const panel = page.getByRole('group', {name:'Filter Proposals', exact:true});
    const bounds = await panel.boundingBox();
    assert.ok(bounds && bounds.x >= 7 && bounds.x + bounds.width <= size.width - 7);
    assert.ok(bounds.y >= 7 && bounds.y + bounds.height <= size.height - 7);
    assert.equal(await panel.evaluate(element => element.closest('main')), null);
    assert.equal(await panel.evaluate(element => element.scrollHeight > element.clientHeight), size.height === 440);
    const status = panel.getByRole('combobox', {name:'Status', exact:true});
    assert.equal(await status.evaluate(element => element === document.activeElement), true);
    assert.equal(await status.locator('option').count(), 9);
    await status.selectOption('sent');
    await panel.getByRole('combobox', {name:'Expiration'}).selectOption('expired');
    await panel.getByRole('combobox', {name:'Sort By'}).selectOption('total-desc');
    await panel.getByRole('checkbox', {name:'Hide Archived Proposals'}).check();
    await panel.getByRole('combobox', {name:'Sales Rep'}).selectOption('rep');
    await panel.getByRole('button', {name:'Done', exact:true}).click();
    assert.equal(await panel.count(), 0);
    assert.equal(await trigger.evaluate(element => element === document.activeElement), true);

    await trigger.click();
    assert.equal(await panel.getByRole('combobox', {name:'Sales Rep'}).inputValue(), 'rep');
    await page.keyboard.press('Escape');
    assert.equal(await panel.count(), 0);
    assert.equal(await trigger.evaluate(element => element === document.activeElement), true);
    await trigger.click();
    await page.mouse.click(2, 2);
    assert.equal(await panel.count(), 0);
  }
  await page.route('https://images.pexels.com/**', route => route.abort());
  for (const size of [{width:390,height:510}, {width:1280,height:620}]) {
    await page.setViewportSize(size);
    await page.goto('http://127.0.0.1:'+server.address().port+'?settings');
    const scroller = page.getByRole('region', {name:'Proposal settings content'});
    const readiness = scroller.locator('summary').filter({hasText:'Proposal Readiness'});
    await readiness.waitFor();
    assert.match(await readiness.innerText(), /75%/);
    assert.equal(await scroller.getByRole('progressbar').count(), 0);
    await readiness.press('Enter');
    assert.equal(await scroller.getByRole('progressbar').getAttribute('aria-valuenow'), '75');
    await readiness.click();
    assert.equal(await scroller.getByRole('progressbar').count(), 0);
    const save = page.getByRole('button', {name:size.width<640?'Save':'Save Settings', exact:true});
    const headerTop = (await save.boundingBox()).y;

    for (const name of [/^Details$/, /^Scope(?: of Work)?$/, /^Contract$/, /^Billing$/, /^Tax$/,
      /^Fees(?: & Modifiers)?$/, /^Columns$/, /^Areas$/, /^Class Grouping$/, /^Cable Tracker$/, /^Videos$/, /^Template$/, /^Reports$/]) {
      await scroller.evaluate(element => { element.scrollTop = 0; });
      const tab = scroller.getByRole('button', {name});
      await tab.click();
      assert.match(await tab.getAttribute('class'), /border-b-2/);
      if (await scroller.evaluate(element => element.scrollHeight <= element.clientHeight)) continue;
      await scroller.hover({position:{x:3,y:80}});
      await page.mouse.wheel(0, 10000);
      const handle = await scroller.elementHandle();
      await page.waitForFunction(element => element.scrollTop > 0 &&
        element.scrollTop + element.clientHeight >= element.scrollHeight - 1, handle, {timeout:5000}).catch(async () => {
        const bounds = await scroller.evaluate(element => [element.scrollTop, element.clientHeight, element.scrollHeight]);
        assert.fail(`Settings tab ${name} did not scroll to the bottom at ${size.width}px: ${bounds.join(', ')}`);
      });
      assert.equal((await save.boundingBox()).y, headerTop);
      assert.equal(await page.evaluate(() => window.scrollY), 0);
    }
  }
  await page.setViewportSize({width:375,height:667});
  const settingsUrl = 'http://127.0.0.1:'+server.address().port+'?settings';
  await page.goto(settingsUrl);
  const settingsPanel = page.getByRole('region',{name:'Proposal settings content'});
  const openTab = name => settingsPanel.getByRole('button',{name,exact:true}).click();
  const areas = settingsPanel.getByRole('region',{name:'Proposal areas'});
  const areaNames = () => areas.getByRole('listitem').locator('span').allTextContents();
  await openTab('Areas');
  assert.deepEqual(await areaNames(), ['Kitchen', 'Garage']);
  assert.equal(await settingsPanel.getByRole('heading',{name:'Class Grouping'}).count(), 0);
  await areas.getByRole('textbox',{name:'New area name'}).fill('Patio');
  await areas.getByRole('button',{name:'Add Area'}).click();
  await areas.getByRole('button',{name:'Rename Patio'}).click();
  await areas.getByRole('textbox',{name:'Area name',exact:true}).fill('Covered Patio');
  await areas.getByRole('button',{name:'Save Name'}).click();
  await areas.getByRole('button',{name:'Move Covered Patio up'}).click();
  await areas.getByRole('button',{name:'Move Covered Patio up'}).click();
  assert.deepEqual(await areaNames(), ['Covered Patio', 'Kitchen', 'Garage']);
  assert.equal(await areas.getByRole('button',{name:'Move Covered Patio up'}).isDisabled(), true);
  assert.equal(await areas.evaluate(node => node.scrollWidth > node.clientWidth), false);
  await openTab('Class Grouping');
  await settingsPanel.getByRole('checkbox',{name:'Show classes in proposal builder'}).waitFor();
  await openTab('Cable Tracker');
  await settingsPanel.getByText('No tracked cables in this proposal.').waitFor();
  await openTab('Template');
  await settingsPanel.getByRole('heading',{name:'Cover Page',exact:true}).waitFor();
  assert.equal(await settingsPanel.getByRole('button',{name:'Cover Page',exact:true}).count(), 0);
  await openTab('Revisions');
  await settingsPanel.getByRole('button',{name:'View revision history'}).waitFor();
  await page.goto(settingsUrl+'&locked');
  await openTab('Areas');
  assert.deepEqual(await areaNames(), ['Covered Patio', 'Kitchen', 'Garage']);
  assert.equal(await areas.getByRole('button',{name:'Add Area'}).count(), 0);
  assert.equal(await areas.getByRole('button',{name:'Rename Kitchen'}).count(), 0);
  console.log('Proposal areas persist after add, rename, and reorder; settings tabs and locked proposal verified');
  assert.deepEqual(errors,[]);console.log('Desktop presentation, proposal actions, filters and settings scrolling passed; no browser errors');
} finally {await browser?.close();server.close();await rm(directory,{recursive:true,force:true});}
