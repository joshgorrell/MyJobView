import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtemp,readFile,readdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {chromium} from 'playwright';
const directory=await mkdtemp(join(tmpdir(),'mjv-flow-request-'));
const first='00000000-0000-0000-0000-000000000001';const second='00000000-0000-0000-0000-000000000002';const closed='00000000-0000-0000-0000-000000000003';const missing='00000000-0000-0000-0000-000000000099';
const fixture=`
import {useState} from 'react';
import {useFlow as useLiveFlow} from './src/lib/flow/useFlow.ts';
window.historyCalls=[];
window.failOlder=false;
window.queries=[];window.writes=[];window.failReads=new URLSearchParams(location.search).has('error');
const profile={id:'staff',organization_id:'org',role:'service_manager',full_name:'Staff Member'};
export const useAuth=()=>({profile,loading:false});export const useDepartments=()=>({hasModuleAccess:module=>module!=='service_requests'||!new URLSearchParams(location.search).has('denied')});
const requests=[{id:'${first}',customer_name:'First Customer',status:'open',job_description:'Repair first customer audio',contact_id:'customer',created_at:'2026-10-18T10:00:00Z',created_by:'staff',profiles:{full_name:'Staff Member'},priority:'normal',source_type:'staff_form',billable_type:'billable',requested_tech_ids:[],attachments:[],job_location_address:'',estimated_duration:'1hr',customer_email:'customer@example.com',contacts:{full_name:'First Customer'}}, {id:'${second}',customer_name:'Second Customer',status:'needs_more_info',kickback_reason:'Confirm access details',job_description:'Second request full details',created_at:'2026-10-18T09:00:00Z',priority:'normal',source_type:'staff_form',billable_type:'billable',requested_tech_ids:[],attachments:[],job_location_address:'456 Main St'}, {id:'${closed}',customer_name:'Closed Customer',status:'closed',job_description:'Completed service request history',created_at:'2026-10-17T10:00:00Z',priority:'normal',source_type:'staff_form',billable_type:'billable',requested_tech_ids:[],attachments:[],job_location_address:'789 Main St'}];
const events=requests.slice(0,2).map((r,i)=>({id:i+1,organization_id:'org',source_table:'service_requests',source_id:r.id,required_module:'service_requests',summary:'Service request created',category:'service',customer_name:r.customer_name,actor_name:'Staff Member',created_at:r.created_at,viewed:false}));
const refresh=async()=>{};
const useFixtureFlow=(filters)=>{
  const [viewed,setViewed]=useState([]);
  window.activityFilters=filters;
  const selected=events.filter(event=>
    (!filters.source_id||filters.source_id===event.source_id)
    && (!filters.category||filters.category===event.category)
    && (!filters.mentions_only)
    && (!filters.viewed_only||viewed.includes(event.id))
    // The live hook updates the viewed flag without removing the loaded row.
  ).map(event=>({...event,viewed:viewed.includes(event.id)}));
  return {events:selected,loading:false,loadingMore:false,hasMore:false,error:'',pending:0,connected:true,
    markViewed:async(ids)=>setViewed(previous=>[...previous,...ids]),refresh};
};
const useHistory = location.pathname === '/flow-history';
export const useFlow = useHistory ? useLiveFlow : useFixtureFlow;
const readIds=new Set();
window.addHistoryEvent=()=>{historyEvents.unshift({...historyEvents[0],id:126,source_id:'history-126',summary:'History event 126'});window.dispatchEvent(new Event('flow-views-changed'));};
const historyEvents = Array.from({length:125},(_,index)=>({
  id:125-index,source_table:'flow_updates',source_id:'history-'+(125-index),
  category:'update',summary:'History event '+(125-index),created_at:'2026-10-18T09:00:00Z',viewed:false,
}));
export const supabase={async rpc(name,args){
  if(name!=='get_flow_events')return {data:[],error:null};
  if (!args.p_filters?.new_only) window.historyCalls.push(args.p_before ?? null);
  if(!args.p_filters?.new_only && args.p_before != null && window.failOlder){
    window.failOlder=false;
    return {data:null,error:{message:'History unavailable'}};
  }
  return {data:historyEvents.filter(event=>(args.p_before==null||event.id<args.p_before)&&(!args.p_filters?.new_only||!readIds.has(event.id))&&(!args.p_filters?.viewed_only||readIds.has(event.id))).slice(0,args.p_limit).map(event=>({...event,viewed:readIds.has(event.id)})),error:null};
},removeChannel(){},channel:name=>({on(type,filter,callback){if(name==='service-requests-queue')window.refreshQueue=callback;return this},subscribe(){return this},unsubscribe(){}}),from(table){const filters=[];let exclude=false;const result=()=>{window.queries.push({table,filters});let data=table==='service_requests'?requests:table==='flow_event_views'?[...readIds].map(event_id=>({event_id,user_id:profile.id})):[];for(const [key,value]of filters)data=data.filter(r=>r[key]===value);if(exclude)data=data.filter(r=>!['closed','cancelled'].includes(r.status));if(table==='service_requests'&&filters.some(([key,value])=>key==='priority'&&value==='emergency')){
  return new Promise(resolve=>{window.releaseStaleQueueLoad=()=>resolve({data:null,error:{message:'Stale emergency load failed'}});});
}return Promise.resolve({data,error:table==='service_requests'&&window.failReads?{message:'Unavailable'}:null});};const q=new Proxy({},{get(_,key){if(key==='then')return(a,b)=>result().then(a,b);if(key==='maybeSingle')return()=>result().then(({data,error})=>({data:data[0]||null,error}));if(key==='eq')return(k,v)=>{filters.push([k,v]);return q};if(key==='not')return()=>{exclude=true;return q};if(key==='upsert'&&table==='flow_event_views')return values=>{for(const value of values){if(value.user_id===profile.id)readIds.add(value.event_id);}return q};if(['insert','update','delete'].includes(key))return value=>{window.writes.push({table,value});return q};return()=>q}});return q}};`;
const entry=`import React from'react';import{createRoot}from'react-dom/client';import Flow from'./src/components/Flow/Flow';import{ServiceRequestConsole}from'./src/components/Dispatch/ServiceRequestConsole';const params=new URLSearchParams(location.search);document.documentElement.dataset.theme=params.get('theme')||sessionStorage.getItem('fixtureTheme')||'dark';sessionStorage.setItem('fixtureTheme',document.documentElement.dataset.theme);createRoot(document.getElementById('root')).render(<main className="p-3">{location.pathname==='/service-requests'||params.get('tab')==='service_requests'?<ServiceRequestConsole/>:<Flow/>}</main>);`;
let browser;
const server=createServer(async(req,res)=>{const name=req.url.startsWith('/app.js')?'app.js':req.url.startsWith('/style.css')?'style.css':'index.html';res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html');res.end(await readFile(join(directory,name)));});
try{
 await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',define:{'import.meta.env':'{}'},outfile:join(directory,'app.js'),plugins:[{name:'fixtures',setup(b){b.onResolve({filter:/supabase(?:\.ts)?$|contexts\/AuthContext$|contexts\/DepartmentContext$|lib\/flow\/useFlow$/},()=>({path:'fixture',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:fixture,loader:'js',resolveDir:process.cwd()}));}}]});
 const css=(await readdir('dist/assets')).find(f=>/^index-.*\.css$/.test(f));await writeFile(join(directory,'style.css'),Buffer.concat([await readFile('dist/assets/'+css),await readFile(join(directory,'app.css'))]));await writeFile(join(directory,'index.html'),'<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
 await new Promise(r=>server.listen(0,'127.0.0.1',r));browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--single-process','--no-zygote']});const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));const url='http://127.0.0.1:'+server.address().port;
 for(const width of [390,1280])for(const theme of ['dark','light']){
  await page.setViewportSize({width,height:900});await page.goto(url+'/flow?theme='+theme);await page.locator('.flow-row-main').first().click();const link=page.getByRole('link',{name:/^Open service request/});if(!(await link.count())) console.log('FLOW DEBUG',JSON.stringify({expanded:await page.locator('.flow-detail').count(),links:await page.locator('.flow-detail a').allTextContents(),body:(await page.locator('body').innerText()).slice(0,900),errors}));assert.equal(await link.getAttribute('href'),`/service-requests?serviceRequestId=${first}`);await link.click();await page.getByTestId(`service-request-${first}`).getByRole('button',{name:'Collapse request',exact:true}).waitFor();assert.equal(await page.getByTestId(`service-request-${second}`).count(),0);assert.equal(await page.getByText('Repair first customer audio',{exact:true}).count(),1);assert.ok((await page.evaluate(()=>window.queries)).some(q=>q.table==='service_requests'&&q.filters.some(([k,v])=>k==='id'&&v===`${first}`)));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  const card=page.getByTestId(`service-request-${first}`);
  assert.equal(await card.getByText('Address',{exact:true}).count(),0);
  assert.equal(await card.getByText('1hr',{exact:true}).count(),1);
  await card.getByText('Dispatch should contact customer',{exact:true}).click();
  await card.getByRole('button',{name:'Collapse request',exact:true}).waitFor();
  assert.ok((await card.boundingBox()).height < (width > 640 ? 330 : 500),'Simple expanded card stays compact');
  if(width===1280 && theme==='dark')await card.screenshot({path:'/tmp/mjv-compact-service-card.png'});

  await page.reload();await page.getByTestId(`service-request-${first}`).getByRole('button',{name:'Collapse request',exact:true}).waitFor();
  await page.evaluate(id=>{history.pushState({},'','/service-requests?serviceRequestId='+id);window.dispatchEvent(new PopStateEvent('popstate'));},second);await page.getByTestId(`service-request-${second}`).getByRole('button',{name:'Collapse request',exact:true}).waitFor();assert.equal(await page.getByTestId(`service-request-${first}`).count(),0);await page.goBack();await page.getByTestId(`service-request-${first}`).getByRole('button',{name:'Collapse request',exact:true}).waitFor();
  await page.getByRole('link',{name:'Back to service request queue',exact:true}).click();await page.getByTestId(`service-request-${first}`).waitFor();await page.getByRole('button',{name:/Needs (More )?Info/}).click();await page.getByTestId(`service-request-${second}`).waitFor();assert.equal(await page.getByTestId(`service-request-${closed}`).count(),0);console.log(width+'px '+theme+': Flow link, exact request, expanded details, refresh, history and queue return passed');
 }
 for (const width of [390,1280]) {
  await page.setViewportSize({width,height:900});
  await page.goto(url+'/flow?flowUpdateId='+second+'&theme=dark');
  await page.getByRole('button',{name:/^Filters/}).click();
  const filters=page.locator('.flow-filters');
  const viewedStatus=page.getByRole('group',{name:'Viewed status'});
  await viewedStatus.getByRole('button',{name:'Viewed',exact:true}).click();
  const activity=filters.getByRole('combobox',{name:'Activity',exact:true});
  await activity.selectOption('service');
  const mentions=page.getByRole('button',{name:'@ Mentions',exact:true});
  await mentions.click();
  assert.equal(await page.locator('.flow-row-main').count(),0);

  await page.evaluate(id=>window.dispatchEvent(new CustomEvent('mjv-service-request-created',{detail:id})),first);
  const request=page.locator('.flow-row-main').filter({hasText:'First Customer'});
  await request.waitFor();
  assert.equal(await viewedStatus.getByRole('button',{name:'Unviewed',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await activity.inputValue(),'');
  assert.equal(await mentions.getAttribute('aria-pressed'),'false');
  assert.equal(new URL(page.url()).searchParams.has('flowUpdateId'),false);
  assert.equal(new URL(page.url()).searchParams.get('theme'),'dark');
  assert.equal(await page.evaluate(()=>window.activityFilters.source_id),undefined);

  await viewedStatus.getByRole('button',{name:'Unviewed',exact:true}).click();
  await request.click();
  const openedLink=page.getByRole('link',{name:/^Open service request/});
  await openedLink.waitFor();
  await page.locator('.flow-row').filter({hasText:'First Customer'})
    .getByRole('button',{name:'Mark as unviewed'}).waitFor();
  assert.equal(await request.getAttribute('aria-expanded'),'true','Marking viewed keeps the details open');

  await request.click();
  await request.waitFor({state:'hidden'});
  assert.equal(await openedLink.count(),0);
  await viewedStatus.getByRole('button',{name:'Viewed',exact:true}).click();
  await request.waitFor();
  assert.equal(await request.getAttribute('aria-expanded'),'false','Viewed history retains the collapsed request');
 }
 await page.goto(url+'/service-requests?serviceRequestId='+first);
 const linkedCard=page.getByTestId(`service-request-${first}`);
 await linkedCard.getByRole('button',{name:'Collapse request',exact:true}).click();
 await linkedCard.getByRole('button',{name:'Expand request',exact:true}).waitFor();
 await page.evaluate(async()=>{
  window.refreshQueue();
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
 });
 assert.equal(await linkedCard.getByRole('button',{name:'Expand request',exact:true}).count(),1,
   'Realtime refresh respects a manually collapsed request');
 await page.goto(url+'/service-requests');
 await page.getByTestId(`service-request-${first}`).waitFor();
 await page.locator('button[aria-controls="service-request-filters"]').click();
 const priority=page.locator('#service-request-filters').getByRole('combobox').first();
 await priority.selectOption('emergency');
 await page.waitForFunction(()=>typeof window.releaseStaleQueueLoad==='function');
 await priority.selectOption('normal');
 await page.waitForFunction(()=>window.queries.some(query=>query.table==='service_requests'
  &&query.filters.some(([key,value])=>key==='priority'&&value==='normal')));
 await page.getByTestId(`service-request-${first}`).waitFor();
 await page.evaluate(async()=>{
  window.releaseStaleQueueLoad();
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
 });
 assert.equal(await page.getByTestId(`service-request-${first}`).count(),1,'Late filter response leaves the latest results intact');
 assert.equal(await page.getByRole('alert').filter({hasText:'Unable to load the service request'}).count(),0);
 await page.goto(url+'/flow-history');
 await page.getByRole('group',{name:'Viewed status'}).getByRole('button',{name:'All activity',exact:true}).click();
 const rows=page.locator('.flow-row-main');
 const older=page.getByRole('button',{name:'Load older activity',exact:true});
 await older.click();
 await rows.nth(99).waitFor({state:'attached'});
 assert.equal(await rows.count(),100,'The second history page is retained');
 await page.evaluate(()=>window.failOlder=true);
 await older.click();
 await page.getByRole('alert').filter({hasText:'Older activity could not load'}).waitFor();
 assert.equal(await rows.count(),100,'A paging error leaves loaded activity in place');
 await page.getByRole('button',{name:'Retry loading older activity',exact:true}).click();
 await rows.nth(124).waitFor({state:'attached'});
 assert.equal(await rows.count(),125,'Retry appends the final history page');
 assert.equal(await page.getByRole('alert').filter({hasText:'Older activity could not load'}).count(),0);
 assert.deepEqual(await page.evaluate(()=>window.historyCalls),[null,76,26,26]);
 await page.getByRole('button',{name:'Mark all Flow activity viewed',exact:true}).click();
 await page.getByText('You’re all caught up!',{exact:true}).waitFor();
 assert.equal(await rows.count(),0);
 await page.getByRole('group',{name:'Viewed status'}).getByRole('button',{name:'Viewed',exact:true}).click();
 await rows.first().waitFor();
 await page.getByRole('group',{name:'Viewed status'}).getByRole('button',{name:'Unviewed',exact:true}).click();
 await page.getByText('You’re all caught up!',{exact:true}).waitFor();
 await page.evaluate(()=>window.addHistoryEvent());
 await rows.filter({hasText:'History event 126'}).waitFor();
 assert.equal(await rows.count(),1,'New activity automatically appears after clearing the inbox');
 await page.goto(url+'/?tab=service_requests&serviceRequestId='+second);await page.getByTestId(`service-request-${second}`).getByRole('button',{name:'Collapse request',exact:true}).waitFor();
 await page.goto(url+'/service-requests?serviceRequestId='+closed);await page.getByTestId(`service-request-${closed}`).getByRole('button',{name:'Collapse request',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Schedule Work Order',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Mark Contacted',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Cancel',exact:true}).count(),0);assert.deepEqual(await page.evaluate(()=>window.writes),[]);
 await page.goto(url+'/service-requests?serviceRequestId='+missing);await page.getByRole('alert').filter({hasText:'Service request not found or you do not have access.'}).waitFor();assert.equal(await page.locator('[data-testid^=service-request-]').count(),0);
 await page.goto(url+'/service-requests?serviceRequestId='+first+'&error');await page.getByRole('button',{name:'Retry',exact:true}).waitFor();await page.evaluate(()=>window.failReads=false);await page.getByRole('button',{name:'Retry',exact:true}).click();await page.getByTestId(`service-request-${first}`).getByRole('button',{name:'Collapse request',exact:true}).waitFor();
 await page.goto(url+'/flow?denied');await page.locator('.flow-row-main').first().click();assert.equal(await page.getByRole('link',{name:/^Open service request/}).count(),0);assert.deepEqual(errors,[]);console.log('Legacy route, needs-info request, read-only closed request, missing/access-denied state, retry and permission-gated link passed; no browser errors');
}finally{await browser?.close();server.close();await rm(directory,{recursive:true,force:true});}

