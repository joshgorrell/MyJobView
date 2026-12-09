import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, devices } from 'playwright';

const directory = await mkdtemp(join(tmpdir(), 'mjv-quick-actions-'));
const fixtures = `
const profile = {id:'staff', full_name:'Staff Member', organization_id:'org', role:'admin'};
const contact = {id:'customer', contact_name:'Fixture Customer', full_name:'Fixture Customer', email:'test@example.com', phone:'5550101234'};
const project = {id:'project', project_number:'P100', name:'Fixture Project', status:'active'};
const records = {contacts:[contact], projects:[project], profiles:[profile], labor_phases:[{id:'trim',name:'Trim'}]};
window.writes = [];
export const useAuth = () => ({profile});
export const useDepartments = () => ({hasModuleAccess:()=>true});
export const useEmployeeTimePolicy = () => ({ready:true,canManage:true,basis:'attendance'});
export const getOrganizationTimezone = async () => 'America/Chicago';
export const formatDateInTimezone = () => '2026-12-09';
export const formatTimeInTimezone = () => '12:00';
export const createTimestampInTimezone = (date,time) => date+'T'+time+':00Z';
export const offlineSupabaseInsert = async (table, value) => {
  window.writes.push({table,value});
  return {data:{id:'saved-lead'},error:null};
};
export const offlineSupabaseUpdate = offlineSupabaseInsert;
export const passwordRecoveryLink = () => "";
export const supabase = {
  from(table) {
    const q = new Proxy({}, {get(_, key) {
      if (key === 'then') return (resolve,reject) => Promise.resolve({data:records[table]||[],error:null}).then(resolve,reject);
      if (key === 'single' || key === 'maybeSingle') return async () => ({data:table==='company_settings'?{ai_assistant_enabled:true,photo_upload_points:10}:null,error:null});
      if (key === 'insert') return value => {
        window.writes.push({table,value});
        if (table==='time_entries' && window.rejectTime) {
          return Promise.resolve({error:{message:'Time entry could not be saved. Try again.'}});
        }
        return q;
      };
      return () => q;
    }});
    return q;
  },
  auth:{getSession:async()=>({data:{session:{access_token:'test-token'}}})},
  storage:{from:()=>({
    upload:async(path,file)=>({error:window.rejectMedia && file.name==='retry.png'?new Error('Retry upload'):null}),
    getPublicUrl:()=>({data:{publicUrl:'https://fixture.invalid/photo.png'}}),
  })},
  functions:{invoke:async()=>({data:{},error:null})},
};
`;
const source = `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {LeadForm} from './src/components/Leads/LeadForm';
import {AddProjectTimeModal} from './src/components/Projects/AddProjectTimeModal';
import {JobPhotosGallery} from './src/components/Production/JobPhotosGallery';
import {AIAssistant} from './src/components/AIAssistant/AIAssistant';
function Fixture() {
  const [open,setOpen]=useState(true);
  const chosen=location.search.slice(1);
  const close=()=>setOpen(false);
  const save=()=>{window.saved=true;close();};
  if(chosen==='ai') return <AIAssistant activeTab="feed" />;
  if(!open) return <main>Returned to workspace</main>;
  if(chosen==='lead') return <LeadForm onClose={close} onSuccess={save} />;
  if(chosen==='time') return <AddProjectTimeModal onClose={close} onSave={save} />;
  return <JobPhotosGallery initialShowUpload modalOnly onClose={close} />;
}
createRoot(document.getElementById('root')).render(<Fixture />);
`;
const server = createServer(async (req, res) => {
  if (req.url === '/functions/v1/ai-assistant') {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({message:'Fixture response to the employee.'}));
    return;
  }
  const file = req.url.startsWith('/script.js') ? 'script.js' : req.url.startsWith('/style.css') ? 'style.css' : 'index.html';
  res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html');
  res.end(await readFile(join(directory, file)));
});

let browser;
try {
  await build({
    stdin:{contents:source,resolveDir:process.cwd(),loader:'tsx'},
    bundle:true,format:'iife',jsx:'automatic',outfile:join(directory,'script.js'),
    define:{'import.meta.env.VITE_SUPABASE_URL':'""'},
    plugins:[{name:'fixtures',setup(bundle) {
      bundle.onResolve({filter:/\/(supabase|offlineSupport|timezoneUtils|DepartmentContext|AuthContext|useEmployeeTimePolicy)$/},
        () => ({path:'fixture',namespace:'test'}));
      bundle.onLoad({filter:/.*/,namespace:'test'}, () => ({contents:fixtures,loader:'js',resolveDir:process.cwd()}));
    }}],
  });
  const css = (await readdir('dist/assets')).find(name => /^index-.*\.css$/.test(name));
  await writeFile(join(directory,'style.css'), await readFile(join('dist/assets',css)));
  await writeFile(join(directory,'index.html'), '<!doctype html><html data-theme="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="style.css"></head><body><div id="root"></div><script src="script.js"></script></body></html>');
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
  const context = await browser.newContext(devices['iPhone 13']);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); console.error(error); });
  page.setDefaultTimeout(8000);
  const url = 'http://127.0.0.1:'+server.address().port;
  const dialog = page.getByRole('dialog');
  const close = () => page.getByRole('button',{name:'Close dialog'}).click();
  const assertFits = async () => {
    await dialog.waitFor();
    await page.waitForFunction(() => {
      const sheet = document.querySelector('[role="dialog"]');
      const viewport = sheet.parentElement;
      const bounds = (getComputedStyle(viewport).overflowY === 'auto' ? viewport : sheet).getBoundingClientRect();
      return bounds.top >= -1 && bounds.bottom <= innerHeight+1 && bounds.left >= -1 && bounds.right <= innerWidth+1;
    });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),false);
  };

  await page.setViewportSize({width:320,height:640});
  await page.goto(url+'?lead');
  await assertFits();
  const createLead = page.getByRole('button',{name:'Create Lead',exact:true});
  assert.equal(await createLead.isEnabled(),false);
  await page.getByPlaceholder('Search by name, company, email, or phone...').fill('Fixture');
  await page.getByRole('button',{name:/Fixture Customer/}).click();
  await createLead.click();
  await page.waitForFunction(() => window.saved);
  const leads = await page.evaluate(() => window.writes.filter(write => write.table==='leads'));
  assert.equal(leads.length,1);
  assert.equal(leads[0].value.contact_id,'customer');

  await page.goto(url+'?time');
  await assertFits();
  const saveTime = page.getByRole('button',{name:'Save Time Entry'});
  await saveTime.click();
  await page.getByText('Please select a project.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Select a project...'}).click();
  await page.getByPlaceholder('Search projects...').fill('Fixture');
  await page.getByRole('button',{name:/Fixture Project/}).click();
  await page.locator('select').filter({has:page.locator('option[value="trim"]')}).selectOption('trim');
  await page.locator('select').filter({has:page.locator('option[value="training"]')}).selectOption('training');
  await page.evaluate(() => {window.rejectTime=true;});
  await page.setViewportSize({width:320,height:400});
  await assertFits();
  await saveTime.click();
  await page.getByText('Time entry could not be saved. Try again.',{exact:true}).waitFor();
  await page.evaluate(() => {window.rejectTime=false;});
  await saveTime.click();
  await page.waitForFunction(() => window.saved);
  const time = await page.evaluate(() => window.writes.filter(write => write.table==='time_entries'));
  assert.equal(time.length,2);
  assert.equal(time.at(-1).value.project_id,'project');

  await page.goto(url+'?media');
  await assertFits();
  const choose = page.locator('#photo-upload');
  assert.equal(await choose.isEnabled(),false);
  await page.getByPlaceholder("Describe what's in the photo...").fill('Equipment rack');
  const png = await readFile('public/MJV_icon.PNG');
  await choose.setInputFiles([{name:'first.png',mimeType:'image/png',buffer:png},{name:'retry.png',mimeType:'image/png',buffer:png}]);
  await page.evaluate(() => {window.rejectMedia=true;});
  await page.getByRole('button',{name:'Upload (2)',exact:true}).click();
  await page.getByRole('button',{name:'Upload (1)',exact:true}).waitFor();
  await page.evaluate(() => {window.rejectMedia=false;});
  await page.getByRole('button',{name:'Upload (1)',exact:true}).click();
  await page.getByText('Returned to workspace').waitFor();
  const media = await page.evaluate(() => window.writes.filter(write => write.table==='job_photos'));
  assert.equal(media.length,2);
  assert.ok(media.every(write => write.value.caption==='Equipment rack'));

  await page.goto(url+'?ai');
  await page.getByRole('button',{name:/AI Assistant/}).click();
  await assertFits();
  const message = page.getByPlaceholder('Describe what you need...');
  await message.fill('Summarize this job.');
  await page.getByRole('button',{name:'Send message'}).click();
  await page.getByText('Fixture response to the employee.',{exact:true}).waitFor();
  await close();
  assert.equal(await dialog.count(),0);

  await page.goto(url+'?lead');
  await assertFits();
  await close();
  await page.getByText('Returned to workspace').waitFor();
  assert.deepEqual(await page.evaluate(() => window.writes),[]);
  assert.deepEqual(errors,[]);
  console.log('Lead validation and submission, time retry, partial media upload retry, AI reply, and cancellation passed on emulated iPhone.');
} finally {
  await browser?.close();
  server.close();
  await rm(directory,{recursive:true,force:true});
}
