import {build} from 'esbuild';
import {mkdtemp,readFile,readdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const directory=await mkdtemp(join(tmpdir(),'punchlist-dashboard-'));
const fixture=`import React from 'react';
window.calls=[];window.deleteCalls=[];window.toastErrors=[];window.blockGrantRemoval=false;
window.grantStatus='active';window.grantChecks=0;window.fullGrantLoads=0;window.removeGrant=false;
const initial=[{id:'p1',contact_id:'c1',customer:'Alpha',name:'Living room',number:'P1',can_submit:true,end_date:'2026-12-01',tasks:['a','b','c','d','e'].map(id=>({id,title:id,customer_description:'Adjustment '+id,visibility:'customer_visible',status:'open',request_id:null}))},{id:'p2',contact_id:'c1',customer:'Alpha',name:'Other project',can_submit:true,tasks:[{id:'other',title:'Other project',visibility:'internal',status:'open',request_id:null}]},{id:'p3',contact_id:'c2',customer:'Expired',name:'Old project',can_submit:false,tasks:[{id:'expired',title:'Expired adjustment',status:'open',request_id:null}]}];
const projects=JSON.parse(localStorage.getItem('test-projects')||JSON.stringify(initial));
export const useAuth=()=>({profile:{id:'admin',organization_id:'org'}});
export const useToast=()=>({error(message){window.toastErrors.push(message)}});
export const useDepartments=()=>({hasModuleAccess:()=>true});
export const markPunchlistSeen=()=>{};
export const PunchlistInviteManager=()=>null;\nexport const SupportPhotos=()=>null;
export const supabase={from(table){
 let selection='';
 let deleting=false;
 const filters={};
 const q={select(columns){selection=columns;return q},eq(key,value){filters[key]=value;return q},order(){return q},
  delete(){deleting=true;return q},
  maybeSingle(){
   if(!deleting)return Promise.resolve({data:{contact_id:'c1'},error:null});
   window.deleteCalls.push({table,filters:{...filters}});
   if(table!=='punchlist_access_grants'||window.blockGrantRemoval||filters.id!=='grant1'||filters.organization_id!=='org'){
    return Promise.resolve({data:null,error:null});
   }
   window.removeGrant=true;
   return Promise.resolve({data:{id:'grant1'},error:null});
  },
  then(resolve,reject){
   if(deleting)window.deleteCalls.push({table,filters:{...filters}});
   let data=[];
   if(table==='punchlist_access_grants'){
    if(selection.startsWith('id,status'))window.grantChecks++;
    else window.fullGrantLoads++;
    if(filters.organization_id==='org'&&!window.removeGrant)data=[{id:'grant1',organization_id:'org',contact_id:'c1',project_id:'p1',
      access_type:'test_and_tune',status:window.grantStatus,expiration_date:'2027-01-01',granted_date:'2026-12-01',
      contact:{full_name:'Active Fixture Customer',email:'fixture@example.test'},project:{name:'Living room'}}];
   }
   return Promise.resolve({data,error:null}).then(resolve,reject);
  }};return q;
},rpc:async(name,args)=>{if(name==='set_punchlist_access_suspension'){
 window.calls.push([name,args]);
 const expected=args.p_status==='active'?'suspended':'active';
 if(window.grantStatus!==expected)return {data:null,error:{code:'P0001',message:'Access could not be updated'}};
 window.grantStatus=args.p_status;
 return {data:args.p_status,error:null};
 }if(name==='get_all_punchlist_customers')return {data:[{contact_id:'vip1',contact_name:'VIP Fixture Customer',contact_email:'vip@example.test',access_type:'vip_membership',status:'active',grant_id:null},
 ...(!window.removeGrant?[{contact_id:'c1',contact_name:'Active Fixture Customer',access_type:'test_and_tune',status:'expired',grant_id:'grant1',days_remaining:0}]:[])],error:null};if(name==='get_test_tune_workspace')return {data:JSON.parse(JSON.stringify(projects)),error:null};window.calls.push([name,args]);if(name==='request_project_punchlist_visit'){for(const p of projects)for(const t of p.tasks)if(args.p_task_ids.includes(t.id))t.request_id='req1';localStorage.setItem('test-projects',JSON.stringify(projects));return {data:'req1',error:null};}return {data:null,error:null};},channel:()=>({on(){return this;},subscribe(){return this;}}),removeChannel(){}};`;
const source=`import React from 'react';import{createRoot}from'react-dom/client';import{PunchlistAdminDashboard}from'./src/components/Production/PunchlistAdminDashboard';import{PunchlistInviteManager as Customers}from'./src/components/Production/PunchlistInviteManager.tsx';createRoot(document.getElementById('root')).render(<main className="p-2">{location.pathname==='/customers'?<Customers/>:<PunchlistAdminDashboard/>}</main>);`;
let browser;
const server=createServer(async(req,res)=>{const name=req.url.includes('app.js')?'app.js':req.url.includes('style.css')?'style.css':'index.html';res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html');res.end(await readFile(join(directory,name)));});
try{
await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',outfile:join(directory,'app.js'),plugins:[{name:'fixtures',setup(b){b.onResolve({filter:/lib\/supabase$|contexts\/AuthContext$|contexts\/DepartmentContext$|Shared\/Toast$|usePunchlistUnseenCount$|ProjectPunchlistWorkspace$|PunchlistInviteManager$|Shared\/SupportPhotos$|PunchlistTaskDetailModal$|ContactQuickViewModal$|CreateWorkOrderModal$/},()=>({path:'fixture',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:fixture,loader:'tsx',resolveDir:process.cwd()}));}}]});
const css=(await readdir('dist/assets')).find(p=>p.startsWith('index-')&&p.endsWith('.css'));await writeFile(join(directory,'style.css'),await readFile('dist/assets/'+css));
await writeFile(join(directory,'index.html'),'<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="style.css"><div id="root"></div><script src="app.js"></script>');
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
for(const width of [320,375,390,768,834,1024,1194,1280,1440,1920]){
 await page.setViewportSize({width,height:800});await page.goto('http://127.0.0.1:'+server.address().port);await page.evaluate(()=>localStorage.clear());await page.reload();
 await page.getByRole('checkbox',{name:'Select Adjustment a',exact:true}).waitFor();
 await page.getByRole('button',{name:'Filter Test and Tune tasks'}).click();
 await page.getByRole('dialog',{name:'Test and Tune filters'}).waitFor();
 await page.getByRole('combobox',{name:'Filter punchlist customer'}).selectOption('c1');
 await page.getByText('6 tasks shown').waitFor();
 await page.getByRole('combobox',{name:'Filter punchlist project'}).selectOption('p1');
 await page.getByText('5 tasks shown').waitFor();
 await page.getByRole('combobox',{name:'Filter punchlist source'}).selectOption('customer');
 assert.equal(await page.getByRole('checkbox',{name:'Select Adjustment a'}).count(),0);
 await page.getByRole('combobox',{name:'Filter punchlist source'}).selectOption('all');
 await page.getByRole('combobox',{name:'Filter punchlist project'}).selectOption('all');
 await page.getByRole('combobox',{name:'Filter punchlist customer'}).selectOption('all');
 await page.getByRole('button',{name:'Close filters'}).click();
 await page.getByRole('button',{name:'Filter Test and Tune tasks'}).click();
 await page.getByRole('combobox',{name:'Filter punchlist status'}).selectOption('unsubmitted');
 assert.equal(await page.getByRole('combobox',{name:'Filter punchlist status'}).inputValue(),'unsubmitted');
 await page.getByRole('combobox',{name:'Filter punchlist status'}).selectOption('all');
 await page.getByRole('button',{name:'Close filters'}).click();

 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 assert.equal(await page.getByRole('checkbox',{name:'Select Expired adjustment',exact:true}).isDisabled(),true);
 await page.getByRole('button',{name: await page.getByLabel('Mobile Test and Tune tasks').isVisible() ? 'Open task Adjustment a' : 'Preview Adjustment a'}).first().dispatchEvent('click');
 const preview=page.getByRole('dialog',{name:'Test and Tune task: a'});
 await preview.waitFor();
 const bounds=await preview.boundingBox();
 assert.ok(bounds && bounds.x>=0 && bounds.x+bounds.width<=width+1,'Preview fits viewport even inside horizontally scrolling table');
 await page.getByRole('button',{name:'Close task detail'}).click();

 for(const id of ['a','b','c'])await page.getByRole('checkbox',{name:'Select Adjustment '+id,exact:true}).check();
 assert.equal(await page.getByRole('checkbox',{name:'Select Other project',exact:true}).isDisabled(),true);
 await page.getByRole('button',{name:'Request service',exact:true}).click();await page.getByRole('status').filter({hasText:'ready for scheduling'}).waitFor();
 assert.equal(await page.getByRole('checkbox',{name:'Select Adjustment a',exact:true}).count(),0);
 assert.equal(await page.getByRole('checkbox',{name:'Select Adjustment d',exact:true}).count(),1);
 const calls=await page.evaluate(()=>window.calls);assert.deepEqual(calls.find(c=>c[0]==='request_project_punchlist_visit')[1].p_task_ids,['a','b','c']);
 await page.reload();assert.equal(await page.getByRole('checkbox',{name:'Select Adjustment a',exact:true}).count(),0);await page.getByRole('checkbox',{name:'Select Adjustment d',exact:true}).waitFor();
 await page.getByRole('button',{name:'Filter Test and Tune tasks'}).click();await page.getByRole('combobox',{name:'Filter punchlist status'}).selectOption('requested');await page.getByRole('button',{name:'Close filters'}).click();assert.equal(await page.getByRole('checkbox',{name:'Select Adjustment a'}).count(),0);
 await page.goto('http://127.0.0.1:'+server.address().port+'/?projectId=missing&contactId=c1');await page.getByRole('alert').filter({hasText:'unavailable or you no longer have access'}).waitFor();
 await page.getByRole('button',{name:'Show all tasks'}).click();
 assert.equal(new URL(page.url()).searchParams.has('projectId'),false);
 await page.getByRole('checkbox',{name:'Select Adjustment d',exact:true}).waitFor();
 await page.goBack();await page.getByRole('button',{name: await page.getByLabel('Mobile Test and Tune tasks').isVisible() ? 'Open task Adjustment d' : 'Preview Adjustment d'}).first().waitFor();
}
await page.goto('http://127.0.0.1:'+server.address().port+'/customers');
const accessStatus=page.getByRole('combobox',{name:'Customer access status'});
const accessType=page.getByRole('combobox',{name:'Customer access type'});
await accessStatus.selectOption('active');
await page.getByRole('heading',{name:'Active Fixture Customer',exact:true}).waitFor();
await page.getByText('VIP Fixture Customer',{exact:true}).waitFor();
assert.equal(await accessStatus.locator('option[value="active"]').textContent(),'Active Access (2)');
await accessType.selectOption('test_and_tune');
assert.equal(await accessStatus.inputValue(),'active','Changing type keeps the status filter selected');
assert.equal(await page.getByText('VIP Fixture Customer',{exact:true}).count(),0);
assert.equal(await accessStatus.locator('option[value="active"]').textContent(),'Active Access (1)');
await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
await page.waitForFunction(()=>window.grantChecks===1);
assert.equal(await page.evaluate(()=>window.fullGrantLoads),1,'An unchanged background check does not reload customer details');
await page.evaluate(()=>{
 window.grantStatus='suspended';
 window.dispatchEvent(new Event('focus'));
});
await page.getByText('No active access grants',{exact:true}).waitFor();
assert.equal(await accessStatus.inputValue(),'active','The current filter is preserved');
assert.equal(await accessStatus.locator('option[value="active"]').textContent(),'Active Access (0)');
assert.equal(await accessStatus.locator('option[value="suspended"]').textContent(),'Suspended (1)');
await accessStatus.selectOption('suspended');
await page.getByRole('heading',{name:'Active Fixture Customer',exact:true}).waitFor();
await page.getByText('Suspended',{exact:true}).waitFor();
await accessType.selectOption('vip_membership');
await page.getByText('No suspended access grants',{exact:true}).waitFor();
await accessStatus.selectOption('active');
await page.getByText('VIP Fixture Customer',{exact:true}).waitFor();
assert.equal(await accessStatus.locator('option[value="active"]').textContent(),'Active Access (1)');
assert.equal(await page.evaluate(()=>window.fullGrantLoads),2,'A changed grant refreshes the list without navigating');
await page.clock.setFixedTime(new Date('2027-01-01T23:59:00Z'));
await page.goto('http://127.0.0.1:'+server.address().port+'/customers');
await accessType.selectOption('test_and_tune');
const summaryCard=page.getByRole('button',{name:/Active Fixture Customer/});
await summaryCard.waitFor();
assert.equal(await summaryCard.locator('span').filter({hasText:/^Expired$/}).count(),0,'Expiry day remains active in the summary');
await accessStatus.selectOption('active');
await page.getByRole('heading',{name:'Active Fixture Customer',exact:true}).waitFor();
assert.equal(await accessStatus.locator('option[value="active"]').textContent(),'Active Access (1)');
await accessStatus.selectOption('all');
await summaryCard.click();
const details=page.getByRole('dialog',{name:'Customer access: Active Fixture Customer'});
await details.getByRole('button',{name:'Suspend Access'}).waitFor();
await page.clock.setFixedTime(new Date('2027-01-02T00:01:00Z'));
await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
await details.getByText('Access has expired',{exact:true}).waitFor();
assert.equal(await details.getByRole('button',{name:'Suspend Access'}).count(),0,'Expired grants lose their suspend action');
await details.getByRole('button',{name:'Close customer access'}).click();
await accessStatus.selectOption('active');
await page.getByText('No active access grants',{exact:true}).waitFor();
assert.equal(await accessStatus.locator('option[value="expired"]').textContent(),'Expired (1)');
await accessStatus.selectOption('expired');
await page.getByRole('heading',{name:'Active Fixture Customer',exact:true}).waitFor();
assert.equal(await page.evaluate(()=>window.fullGrantLoads),1,'Crossing midnight does not require a grant write or full reload');
await accessStatus.selectOption('all');
await summaryCard.click();
await details.waitFor();
await page.evaluate(()=>{
 window.removeGrant=true;
 window.dispatchEvent(new Event('focus'));
});
await details.waitFor({state:'hidden'});
assert.equal(await summaryCard.count(),0,'A removed grant cannot leave a stale detail panel open');
await page.goto('http://127.0.0.1:'+server.address().port+'/customers');
await accessType.selectOption('test_and_tune');
await summaryCard.click();
await details.getByRole('button',{name:'Remove Access',exact:true}).click();
const removeDialog=page.getByRole('dialog',{name:'Remove Access Grant'});
await removeDialog.getByText('Punchlist tasks and project history will be kept.',{exact:true}).waitFor();
await page.evaluate(()=>window.blockGrantRemoval=true);
await removeDialog.getByRole('button',{name:'Remove Access',exact:true}).click();
await page.waitForFunction(()=>window.toastErrors.some(message=>message.includes('could not be removed')));
assert.equal(await removeDialog.isVisible(),true,'A blocked deletion can be retried');
assert.equal(await summaryCard.count(),1,'A blocked deletion does not clear the customer');
await page.evaluate(()=>window.blockGrantRemoval=false);
await removeDialog.getByRole('button',{name:'Remove Access',exact:true}).click();
await removeDialog.waitFor({state:'hidden'});
await summaryCard.waitFor({state:'hidden'});
assert.deepEqual(await page.evaluate(()=>window.deleteCalls),[
  {table:'punchlist_access_grants',filters:{organization_id:'org',id:'grant1'}},
  {table:'punchlist_access_grants',filters:{organization_id:'org',id:'grant1'}},
],'Only the confirmed dealer grant was targeted; no task deletion was attempted');
await page.clock.setFixedTime(new Date('2027-01-01T23:59:00Z'));
await page.goto('http://127.0.0.1:'+server.address().port+'/customers');
await summaryCard.click();
await details.getByRole('button',{name:'Suspend Access'}).click();
const suspend=page.getByRole('dialog',{name:'Suspend Access',exact:true});
await page.evaluate(()=>{window.grantStatus='suspended';});
await suspend.getByRole('button',{name:'Suspend Access',exact:true}).click();
await suspend.waitFor({state:'hidden'});
await page.waitForFunction(()=>window.toastErrors.some(message=>message.includes('could not be updated')));
assert.equal(await page.evaluate(()=>window.grantStatus),'suspended','A stale suspend cannot restore access');
await summaryCard.click();
await details.getByRole('button',{name:'Resume Access'}).click();
const restore=page.getByRole('dialog',{name:'Restore Access',exact:true});
await restore.getByRole('button',{name:'Restore Access',exact:true}).click();
await restore.waitFor({state:'hidden'});
assert.equal(await page.evaluate(()=>window.grantStatus),'active');
assert.deepEqual(await page.evaluate(()=>window.calls.filter(([name])=>name==='set_punchlist_access_suspension')),[
 ['set_punchlist_access_suspension',{p_access_grant_id:'grant1',p_status:'suspended'}],
 ['set_punchlist_access_suspension',{p_access_grant_id:'grant1',p_status:'active'}],
]);
assert.deepEqual(errors,[]);
console.log('PASS: phone/desktop layout, exact grouped handoff, expired/project guards, persisted reload, history, missing context and browser back.');
}finally{await browser?.close();server.close();await rm(directory,{recursive:true,force:true});}
