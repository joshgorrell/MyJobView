import { build } from 'esbuild';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.USER_SETUP_PLAYWRIGHT_MODULE || 'playwright');
const directory = await mkdtemp(join(tmpdir(), 'mjv-user-browser-'));
const root = process.cwd();
const fixture = `
window.calls=[];
const profile={id:'employee',organization_id:'org',role:'sales',role_id:'role',employment_classification:'employee',full_name:'Test Employee',email:'employee@example.com',username:'testemployee',is_active:true};
const config={id:'config',effective_from:'2026-01-01',effective_to:null,compensation_type:'hourly',requires_daily_clock:true,requires_time_allocation:true,payroll_time_basis:'daily_clock',expected_weekly_hours:40,standard_start_time:'08:00:00',standard_end_time:'17:00:00',work_days:['monday','tuesday','wednesday','thursday','friday'],overtime_eligible:true,pto_eligible:true,pay_schedule_id:'schedule',reviewed_at:'2026-01-01'};
const departments=Array.from({length:5},(_,i)=>({id:'dept'+i,display_name:['Pipeline','Production','Dispatch','Finance','Admin'][i],name:'dept'+i,color:'#0088cc',is_active:true}));
const modules=departments.flatMap(d=>Array.from({length:8},(_,i)=>({id:d.id+'module'+i,department_id:d.id,display_name:d.display_name+' Module '+(i+1),module_key:(d.id==='dept0'?'':d.id+'_')+'module'+i,is_active:true})));
const records={
business_cards:[{id:'employee-card',user_id:'employee',organization_id:'org',full_name:'Test Employee',title:'Technician',phone:'7855550100',email:'employee@example.com',slug:'testemployee',banner_url:'https://example.com/personal-banner.webp',is_active:true}],
company_settings:[{organization_id:'org',company_name:'Electronic Life',business_card_use_shared_banner:true,business_card_banner_url:'https://example.com/team-banner.webp'}],
organizations:[{id:'org',subdomain:'elife'}],
roles:[{id:'role',role_key:'sales',display_name:'Sales',description:'Sales role'},{id:'adminrole',role_key:'admin',display_name:'Administrator',description:'Admin role'},{id:'pm',role_key:'project_manager',display_name:'Project Manager'},{id:'tech',role_key:'tech',display_name:'Technician'}],company_offices:[{id:'office',office_name:'Topeka'}],departments,role_department_access:departments.map(d=>({department_id:d.id,has_access:true})),department_modules:modules,role_module_access:modules.flatMap((m,i)=>(
  [{role_id:'role',module_id:m.id,has_access:true},{role_id:'pm',module_id:m.id,has_access:i%8===0},{role_id:'tech',module_id:m.id,has_access:i%8<=1}]
)),pay_schedules:[{id:'schedule',name:'Weekly',frequency:'weekly',is_active:true}],profiles:[profile],employees:[{id:'emp',user_id:'employee',hire_date:'2026-01-01',employment_status:'active',termination_date:null,employee_number:'100'}],employee_payroll_configs:[config],user_account_email_status:[{user_id:'employee',welcome_sent_at:'2026-01-01',activated_at:'2026-01-02'}],user_offices:[{user_id:'employee',office_id:'office'}],user_setup_reviews:[{user_id:'employee',reviewed_sections:['profile','access','permissions','notifications','pay','sales']}]};
if(location.search.includes('unreviewed')){profile.employment_classification='unreviewed';records.employees=[];records.employee_payroll_configs=[];}
export function provision(input) {
  records.profiles.push({...input,id:'newuser',is_active:true,organization_id:'org',employment_classification:'unreviewed'});
  return {ok:true,json:async()=>({user:{id:'newuser'}})};
}
export const supabase={functions:{async invoke(name,{body}) {
  window.calls.push({function:name,body});
  if(name==='create-user') {
    await provision(body);
    return {data:{success:true,password_setup_by_email:body.password_setup_by_email,user:{id:'newuser'}}};
  }
  if(window.calls.filter(call=>call.function===name).length===1)return {data:{success:false,error:'Fixture mail transport failure'}};
  return {data:{success:true}};
}},channel(){return {on(){return this},subscribe(){return this}}},removeChannel(){},from(table){let one=false;let operation='select';let input;let columns='*';const filters=[];const result=()=>{let data=records[table]||[];if(table==='profiles'){
  const id=filters.find(f=>f[0]==='id')?.[1];
  if(id) data=id==='admin'?[{id:'admin',role:'admin'}]:data.filter(row=>row.id===id);
}if(table==='role_module_access') { const roles=filters.find(f=>f[0]==='role_id')?.[1]; if(roles) data=data.filter(row=>[].concat(roles).includes(row.role_id)); }
if(operation!=='select')window.calls.push({table,operation,input});if(operation==='update'&&table==='profiles'&&window.fixtureUpdateError)return Promise.resolve({data:null,error:{message:'Fixture update rejected',code:'TEST'}});if(window.fixtureFail===table)return Promise.resolve({data:null,error:{message:'Fixture failure'}});if(operation==='upsert'&&table==='user_setup_reviews')records[table]=[input];return Promise.resolve({data:one?(data[0]||null):data,error:null});};const q=new Proxy({},{get(_,k){if(k==='then')return (done,fail)=>result().then(done,fail);if(k==='single'||k==='maybeSingle')return ()=>{one=true;return result()};if(k==='select')return c=>{columns=c;return q};if(k==='eq'||k==='in')return (k,v)=>{filters.push([k,v]);return q};if(['update','insert','delete','upsert'].includes(k))return v=>{operation=k;input=v;return q};return()=>q}});return q},auth:{getUser:async()=>({data:{user:{id:'admin'}}}),getSession:async()=>({data:{session:{access_token:'fixture'}}})},rpc:async(name,input)=>{window.calls.push({rpc:name,input});return {error:window.fixtureRpcError===name?{message:'Fixture setup rejected'}:null}}};
export const useAuth=()=>({profile:{id:'admin',organization_id:'org'},user:{id:'admin'}});
export {profile};`;
const source = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AddUserForm } from './src/components/Admin/AddUserForm';
import { EditUserForm } from './src/components/Admin/EditUserForm';
import { UserManagement } from './src/components/Admin/UserManagement';
import { ToastProvider } from './src/components/Shared/Toast';
import { FeedbackHost } from './src/components/Shared/FeedbackHost';
import { profile, provision } from 'fixture';
window.fetch=async(url,options)=>{
  const input=JSON.parse(options.body);
  window.calls.push({create:true,input});
  return provision(input);
};
function App() {
  const [section, setSection] = useState('profile');
  if (location.search.includes('directory')) return <ToastProvider><UserManagement /><FeedbackHost /></ToastProvider>;
  if (location.search.includes('edit')) return <EditUserForm user={profile} section={section} onSectionChange={setSection} onClose={()=>{window.formClosed=true}} onSuccess={()=>{window.saved=true}}/>;
  return <AddUserForm onClose={()=>{}} onSuccess={data=>{window.created=data}}/>;
}
createRoot(document.getElementById('root')).render(<App />);
`;
let browser;
const server = createServer(async (req, res) => {
  try {
    const filename = req.url?.startsWith('/app.js')
      ? 'app.js'
      : req.url?.startsWith('/style.css')
        ? 'style.css'
        : 'index.html';
    res.setHeader(
      'Content-Type',
      filename.endsWith('.js') ? 'text/javascript' : filename.endsWith('.css') ? 'text/css' : 'text/html',
    );
    res.end(await readFile(join(directory, filename)));
  } catch {
    res.writeHead(404);
    res.end();
  }
});
try {
  await build({
    stdin: { contents: source, resolveDir: root, loader: 'tsx' },
    bundle: true,
    format: 'iife',
    jsx: 'automatic',
    outfile: join(directory, 'app.js'),
    define: { 'import.meta.env.VITE_SUPABASE_URL': '"https://fixture.example"' },
    plugins: [
      {
        name: 'fixture',
        setup(b) {
          b.onResolve({ filter: /lib\/supabase$|contexts\/AuthContext$|^fixture$/ }, () => ({ path: 'fixture', namespace: 'fixture' }));
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: fixture }));
        },
      },
    ],
  });
  const css = (await readdir('dist/assets')).find((p) => p.startsWith('index-') && p.endsWith('.css'));
  const { writeFile } = await import('node:fs/promises');
  await writeFile(join(directory, 'style.css'), (await readFile('dist/assets/' + css, 'utf8')) + (await readFile(join(directory, 'app.css'), 'utf8')));
  await writeFile(
    join(directory, 'index.html'),
    '<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="style.css"></head><body><div id="root"></div><script src="app.js"></script></body></html>',
  );
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  const screenshotDir = process.env.USER_SETUP_SCREENSHOT_DIR;
  if (screenshotDir) {
    const { mkdir } = await import('node:fs/promises');
    await mkdir(screenshotDir, { recursive: true });
  }
  const capture = async name => {
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, name + '.png') });
  };
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('Browser console', m.text());
  });
  async function selectEditorSection(label, key) {
    const picker = page.getByLabel('User section', { exact: true });
    if (await picker.isVisible()) await picker.selectOption(key);
    else await page.getByRole('button', { name: label, exact: true }).click();
  }
  for (const width of [360, 390, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(url + '/?directory');
    await page.getByRole('searchbox', { name: 'Search users' }).fill('testemployee');
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await page.getByLabel('Role', { exact: true }).selectOption('role');
    await page.getByRole('button', { name: 'Test Employee', exact: true }).waitFor();
    if (width >= 768) {
      const toolbarCenters = await page.locator('.mjv-user-directory header').locator('input, button').evaluateAll(
        controls => controls.map(control => {
          const { top, height } = control.closest('label, button').getBoundingClientRect();
          return top + height / 2;
        }),
      );
      assert.ok(Math.max(...toolbarCenters) - Math.min(...toolbarCenters) < 2, 'Directory controls share one row');
    }
    await capture('directory-' + width);
    await page.getByRole('button', { name: 'Test Employee', exact: true }).click();
    await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor();
    assert.equal(await page.locator('.user-data-card').count(), 0);
    await capture('profile-' + width);
    await selectEditorSection('Business Card', 'business-card');
    await page.getByRole('link', { name: 'View public card' }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'View public card' }).getAttribute('href'), 'https://elife.myjobview.com/testemployee');
    assert.ok(await page.locator('img[src="https://example.com/team-banner.webp"]').isVisible());
    if (width === 390 || width === 1280) {
      await page.getByRole('button', { name: 'Edit card', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Edit Business Card' });
      assert.equal(await dialog.getByText('Assign to User').count(), 0);
      await dialog.getByRole('button', { name: 'Update Card' }).click();
      await page.getByRole('link', { name: 'View public card' }).waitFor();
      assert.ok(await page.evaluate(() => window.calls.some(call => call.table === 'business_cards'
        && call.operation === 'update' && call.input.user_id === 'employee')));
    }
    await selectEditorSection('Access', 'access');
    await page.getByText('Work order and sales pickers', { exact: true }).waitFor();
    await capture('access-' + width);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.getByRole('button', { name: 'Close Edit User', exact: true }).click();
    await page.getByText('Sign-in enabled', { exact: true }).waitFor();
    await page.getByLabel('Actions for Test Employee').click();
    await page.getByRole('button', { name: 'Edit profile', exact: true }).click();
    assert.equal(new URL(page.url()).searchParams.get('userSection'), 'profile');
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Search users' }).waitFor();
    assert.equal(await page.getByRole('searchbox', { name: 'Search users' }).inputValue(), 'testemployee');
    assert.equal(await page.getByLabel('Role', { exact: true }).inputValue(), 'role');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
  await page.setViewportSize({ width: 390, height: 540 });
  await page.goto(url + '/?directory&managedUser=employee&userSection=access');
  await page.getByRole('heading', { name: 'Access', exact: true }).waitFor();
  await page.getByLabel('Primary role', { exact: true }).locator('option[value=role]').waitFor({ state: 'attached' });
  for (const theme of ['classic', 'dark', 'light', 'mjv', 'newspaper']) {
    await page.evaluate(value => {
      document.documentElement.dataset.theme = value;
      document.documentElement.style.zoom = '1.25';
    }, theme);
    const record = page.locator('.mjv-user-record');
    assert.equal(await record.evaluate(el => el.scrollWidth > el.clientWidth), false, `Access layout overflows in ${theme}`);
    await capture('access-short-' + theme);
  }
  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(url);
    await page.getByRole('heading', { name: 'Add User', exact: true }).waitFor();
    await capture('add-user-' + width);
    assert.equal(await page.locator('.mjv-user-workspace').evaluate(el => el.scrollWidth > el.clientWidth), false);
  }
  await page.getByRole('button', { name: 'Review & create', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Create User', exact: true }).isEnabled(), false);
  await page.getByRole('button', { name: 'Identity', exact: true }).click();
  await page.getByPlaceholder('John Doe').fill('New Employee');
  await page.getByPlaceholder('john@example.com').fill('new@example.com');
  await page.getByPlaceholder('MM/DD/YYYY').fill('01/01/1990');
  await page.getByPlaceholder('Minimum 6 characters').fill('NeverPrintThis');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Can be assigned as a technician', { exact: true }).check();
  await page.getByLabel('Can be assigned as a sales representative', { exact: true }).check();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: /^Employee.*Enable/ }).click();
  await page.locator('select').last().selectOption('schedule');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Mentions', { exact: true }).uncheck();

  assert.equal(await page.evaluate(() => window.calls.filter((c) => c.create).length), 0);
  assert.equal(await page.getByRole('button', { name: 'Create User', exact: true }).isEnabled(), true);
  assert.equal((await page.locator('.user-data-card').innerText()).includes('NeverPrintThis'), false);
  await page.getByRole('button', { name: 'Create User', exact: true }).click();
  await page.waitForFunction(() => window.created);
  assert.equal(await page.evaluate(() => window.calls.filter((c) => c.create).length), 1);
  assert.ok(
    await page.evaluate(() =>
      window.calls.some((c) => c.rpc === 'classify_as_employee' && c.input.p_pay_schedule_id === 'schedule'),
    ),
  );
  assert.ok(
    await page.evaluate(() => window.calls.some((c) => c.table === 'profiles' && c.input?.notify_on_mention === false)),
  );
  assert.ok(await page.evaluate(() => window.calls.some(c => c.create && c.input.is_technician === true && c.input.is_sales_rep === true)));
  for (const action of ['Send Invite', 'Create Without Invite']) {
    await page.goto(url + '/?directory');
    await page.getByRole('button', { name: 'Add User', exact: true }).click();
    const invite = page.getByRole('dialog', { name: 'Add User', exact: true });
    await invite.getByLabel('Full name', { exact: true }).fill('New Teammate');
    await invite.getByLabel('Email', { exact: true }).fill('teammate@example.com');
    assert.equal(await invite.getByRole('button', { name: action, exact: true }).isEnabled(), false);
    await invite.getByLabel('Primary role', { exact: true }).selectOption('pm');
    await invite.getByLabel('Add role', { exact: true }).selectOption('tech');
    await invite.getByLabel('Office', { exact: true }).selectOption('office');
    await invite.getByRole('button', { name: action, exact: true }).click();
    const created = page.getByRole('dialog', { name: 'User created' });
    await created.waitFor();
    assert.ok(await page.evaluate(() => window.calls.some(c => c.function === 'create-user' &&
      c.body.password_setup_by_email && c.body.role_id === 'pm' && c.body.additional_role_ids.includes('tech') &&
      c.body.office_ids.includes('office') && !Object.hasOwn(c.body, 'password'))));
    if (action === 'Send Invite') {
      await created.getByText('Fixture mail transport failure').waitFor();
      await created.getByRole('button', { name: 'Retry welcome email', exact: true }).click();
      await page.getByRole('dialog', { name: 'Invitation sent' }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.calls.filter(c => c.function).map(c => c.function)),
        ['create-user', 'send-welcome-email', 'send-welcome-email']);
    } else {
      assert.deepEqual(await page.evaluate(() => window.calls.filter(c => c.function).map(c => c.function)), ['create-user']);
    }
  }
  await page.goto(url + '/?directory');
  await page.getByRole('button', { name: 'Add User', exact: true }).click();
  await page.getByRole('button', { name: 'Full setup', exact: true }).click();
  await page.getByPlaceholder('John Doe').fill('New Contractor');
  await page.getByPlaceholder('john@example.com').fill('contractor@example.com');
  await page.getByPlaceholder('Minimum 6 characters').fill('NeverPrintThis');
  await page.getByRole('button', { name: 'Access', exact: true }).click();
  await page.getByLabel('Primary role', { exact: true }).selectOption('pm');
  await page.getByLabel('Add role', { exact: true }).selectOption('tech');
  await page.getByRole('button', { name: /^Pipeline · / }).click();
  await page.getByText(/Inherited · Project Manager, Technician/).first().waitFor();
  await page.getByLabel('Access Pipeline Module 1', { exact: true }).click();
  await page.getByRole('button', { name: 'Employment & Pay', exact: true }).click();
  await page.getByRole('button', { name: /^Non-Employee.*No payroll/ }).click();
  await page.getByRole('button', { name: 'Review & create', exact: true }).click();
  await page.evaluate(() => { window.fixtureRpcError = 'set_user_page_permissions'; });
  await page.getByRole('button', { name: 'Create User', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'User created' });
  await confirmation.getByText(/The account exists/).waitFor();
  assert.ok(await page.evaluate(() => window.calls.some(c => c.rpc === 'classify_as_non_employee')));
  await confirmation.getByRole('button', { name: 'Send welcome email', exact: true }).click();
  await confirmation.getByText('Fixture mail transport failure').waitFor();
  await confirmation.getByRole('button', { name: 'Retry welcome email', exact: true }).click();
  await confirmation.getByText(/provider accepted/).waitFor();
  await confirmation.getByRole('button', { name: 'Open user', exact: true }).click();
  await page.getByRole('heading', { name: 'New Contractor', exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('managedUser'), 'newuser');
  assert.equal(new URL(page.url()).searchParams.get('userSection'), 'access');
  await page.getByRole('button', { name: /^Pipeline · / }).click();
  assert.equal(await page.getByLabel('Access Pipeline Module 1', { exact: true }).getAttribute('aria-checked'), 'false');
  await page.evaluate(() => { window.fixtureRpcError = undefined; });
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search users' }).waitFor();
  assert.equal(await page.evaluate(() => window.calls.filter(c => c.create).length), 1);
  assert.ok(await page.evaluate(() => window.calls.some(c => c.create && c.input.role_id === 'pm' && c.input.additional_role_ids.includes('tech'))));
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByLabel('Role', { exact: true }).selectOption('tech');
  await page.getByRole('button', { name: 'New Contractor', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Test Employee', exact: true }).count(), 0);
  await page.goto(url + '/?directory&managedUser=employee&userSection=access');
  await page.getByRole('button', { name: /^Pipeline · / }).click();
  await page.getByLabel('Access Pipeline Module 1', { exact: true }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('dialog', { name: 'Discard user changes?' }).getByRole('button', { name: 'Discard changes', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search users' }).waitFor();
  assert.equal(await page.evaluate(() => window.calls.some(c => c.rpc === 'set_user_page_permissions')), false);
  await page.goto(url + '/?edit');
  await selectEditorSection('Access', 'access');
  await page.getByLabel('Can be assigned as a technician', { exact: true }).check();
  await page.getByLabel('Can be assigned as a sales representative', { exact: true }).check();
  await page.getByRole('button', { name: /^Pipeline · / }).click();
  await page.getByLabel('Primary role', { exact: true }).selectOption('pm');
  const rolePreview = page.getByRole('region', { name: 'Role change preview' });
  await rolePreview.getByText('Pipeline Module 2', { exact: true }).waitFor();
  await page.getByLabel('Add role', { exact: true }).selectOption('tech');
  await rolePreview.getByText('Pipeline Module 3', { exact: true }).waitFor();
  assert.equal(await rolePreview.getByText('Pipeline Module 2', { exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Remove Technician', exact: true }).click();
  await page.getByLabel('Primary role', { exact: true }).selectOption('role');
  await rolePreview.waitFor({ state: 'hidden' });
  await page.getByRole('button', {name:'Expand all', exact:true}).click();
  const deptAccess = page.getByRole('checkbox', {name:'Access to Pipeline department'});
  assert.equal(await deptAccess.getAttribute('aria-checked'), 'true');
  await deptAccess.click();
  assert.equal(await deptAccess.getAttribute('aria-checked'), 'false');
  await page.getByRole('button', {name:'Grant All', exact:true}).click();
  await page.getByRole('button', {name:'Confirm Grant All', exact:true}).click();
  assert.equal(await deptAccess.getAttribute('aria-checked'), 'true');
  await page.getByRole('button', {name:'Revoke All', exact:true}).click();
  await page.getByRole('button', {name:'Confirm Revoke All', exact:true}).click();
  assert.equal(await deptAccess.getAttribute('aria-checked'), 'false');
  await page.getByRole('button', {name:'Grant Role', exact:true}).click();
  await page.getByRole('button', {name:'Apply Role Permissions', exact:true}).click();
  assert.equal(await deptAccess.getAttribute('aria-checked'), 'true');
  await page.getByLabel('Primary role', {exact:true}).selectOption('');
  await page.getByRole('region', {name:'Role change preview'}).waitFor();
  assert.equal(await deptAccess.getAttribute('aria-checked'), 'false');
  await page.getByLabel('Primary role', {exact:true}).selectOption('role');
  await page.getByRole('region', {name:'Role change preview'}).waitFor({state:'hidden'});
  await page.goto(url + '/?edit');
  await selectEditorSection('Access', 'access');
  await page.getByLabel('Can be assigned as a technician', {exact:true}).check();
  await page.getByLabel('Can be assigned as a sales representative', {exact:true}).check();
  await page.getByLabel('Search page permissions').fill('Pipeline Module 1');
  assert.equal(await page.getByLabel('Access Pipeline Module 2', { exact: true }).count(), 0);
  await page.getByLabel('Overrides only').check();
  await page.getByText('No matching page permissions.').waitFor();
  await page.getByLabel('Overrides only').uncheck();
  const pagePermission = page.getByLabel('Access Pipeline Module 1', { exact: true });
  const permissionRow = pagePermission.locator('xpath=..');
  await permissionRow.getByText(/Inherited/).waitFor({ state: 'attached' });
  assert.equal(await pagePermission.getAttribute('aria-checked'), 'true');
  await pagePermission.click();
  assert.equal(await pagePermission.getAttribute('aria-checked'), 'false');
  await page.getByLabel('Overrides only').check();
  await pagePermission.waitFor();
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await page.getByRole('button', {name:'Expand all', exact:true}).click();
  await page.getByRole('button', {name:'Use role default for Pipeline Module 1'}).click();
  assert.equal(await pagePermission.getAttribute('aria-checked'), 'true');
  await pagePermission.click();
  assert.equal(await page.evaluate(() => window.calls.some(c => c.rpc === 'set_user_page_permissions')), false);
  await selectEditorSection('Employment & Pay', 'pay');
  const hours = page.locator('input[type="number"]').last();
  await hours.fill('35');
  const effective = page.getByLabel('Payroll effective date');
  await effective.fill('2026-11-01');
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await page.waitForFunction(() => window.saved && window.formClosed);
  assert.ok(await page.evaluate(() => window.calls.some(c => c.rpc === 'set_user_page_permissions' && c.input.p_module_keys.includes('module0') && c.input.p_has_access === false)));
  assert.ok(await page.evaluate(() => window.calls.some(c => c.table === 'profiles' && c.operation === 'update' && c.input.is_technician === true && c.input.is_sales_rep === true)));
  assert.ok(
    await page.evaluate(() =>
      window.calls.some(
        (c) =>
          c.rpc === 'update_employee_and_config' &&
          c.input.p_effective_date === '2026-11-01' &&
          c.input.p_expected_weekly_hours === 35,
      ),
    ),
  );
  await page.goto(url + '/?edit');
  for (const [label, section] of [['Profile', 'profile'], ['Access', 'access'], ['Notifications', 'notifications'], ['Employment & Pay', 'pay'], ['User Report', 'report']]) {
    await selectEditorSection(label, section);
  }
  await page.locator('.user-data-card summary').filter({ hasText: /^Admin ·/ }).click();
  assert.ok((await page.locator('.user-data-card').innerText()).includes('Admin Module 8: Enabled'));
  if (process.env.USER_SETUP_SCREENSHOT_DIR) {
    const dir = resolve(process.env.USER_SETUP_SCREENSHOT_DIR);
    const { mkdir } = await import('node:fs/promises');
    await mkdir(dir, { recursive: true });
    await page.screenshot({ path: join(dir, 'desktop.png') });
  }
  await page.evaluate(() => {
    const append = Node.prototype.appendChild;
    Node.prototype.appendChild = function (node) {
      const result = append.call(this, node);
      if (node instanceof HTMLIFrameElement)
        node.contentWindow.print = () => {
          window.printRequested = true;
        };
      return result;
    };
  });
  await page.getByRole('button', { name: 'Print / Save as PDF' }).click();
  await page.waitForTimeout(100);
  const printFrame = page.frames()[1];
  assert.ok(printFrame);
  const geometry = await printFrame
    .locator('body')
    .evaluate((el) => ({ scroll: el.scrollHeight, height: el.clientHeight, width: el.scrollWidth }));
  assert.ok(geometry.width<=750);
  assert.equal((await printFrame.locator('body').innerText()).includes('NeverPrintThis'), false);
  const printPage = await browser.newPage({ viewport: { width: 749, height: 955 } });
  await printPage.setContent(await printFrame.content());
  const extents = await printPage
    .locator('dt,dd,p,h2,h3')
    .evaluateAll((nodes) =>
      nodes.map((el) => ({ bottom: el.getBoundingClientRect().bottom, right: el.getBoundingClientRect().right })),
    );
  assert.ok(
    extents.every((r) => r.bottom <= 956 && r.right <= 750),
    'Printed content clipped',
  );
  const pdf=await printPage.pdf({preferCSSPageSize:true});
  assert.equal((pdf.toString('latin1').match(/\/Type \/Page\b/g)||[]).length,1,'User card must fit one PDF page');
  if (process.env.USER_SETUP_SCREENSHOT_DIR) {
    await printPage.screenshot({ path: join(resolve(process.env.USER_SETUP_SCREENSHOT_DIR), 'print.png') });
    await printPage.pdf({
      path: join(resolve(process.env.USER_SETUP_SCREENSHOT_DIR), 'user-card.pdf'),
      preferCSSPageSize: true,
    });
  }
  await printPage.close();
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [label, section] of [['Profile', 'profile'], ['Employment & Pay', 'pay'], ['Access', 'access']]) {
    await selectEditorSection(label, section);
    const box = await page.getByLabel('User section', { exact: true }).boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390, 'Section picker fits mobile');
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  if (process.env.USER_SETUP_SCREENSHOT_DIR)
    await page.screenshot({ path: join(resolve(process.env.USER_SETUP_SCREENSHOT_DIR), 'mobile.png') });
  // The legacy restriction must be absent in both forms; selection must be visible
  // and save through the classification RPC without enabling employee payroll.
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 960 });
    await page.goto(url + '/?edit&unreviewed');
    await selectEditorSection('Access', 'access');
    assert.equal(await page.getByText('Team Pulse (Discussion) Visibility').count(), 0);
    assert.equal(await page.getByText('Flow Message Visibility', { exact: true }).count(), 1);
    await selectEditorSection('Employment & Pay', 'pay');
    await page.getByRole('button', { name: 'Confirm as Non-Employee User', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'Non-Employee Selected', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.ok((await page.getByRole('status').innerText()).includes('Save the user'));
    assert.equal(await page.getByText('This legacy user has not been classified yet.', { exact: false }).count(), 0);
    // Switching to Employee cancels the pending non-employee action.
    await page.getByRole('button', { name: 'Make this person an Employee', exact: true }).click();
    assert.equal(await page.getByRole('status').count(), 0);
    await page.getByRole('button', { name: 'Select Non-Employee Instead', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'Non-Employee Selected', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await page.waitForFunction(() => window.saved && window.formClosed);
    assert.ok(await page.evaluate(() => window.calls.some(c => c.rpc === 'classify_as_non_employee' && c.input.p_user_id === 'employee' && c.input.p_reviewed_by === 'admin')));
    assert.equal(await page.evaluate(() => window.calls.some(c => c.rpc === 'classify_as_employee' || c.rpc === 'update_employee_and_config')), false);
    assert.equal(await page.evaluate(() => window.calls.some(c => c.table === 'profiles' && Object.hasOwn(c.input || {}, 'discussion_visibility_scope'))), false);
  }
  await page.goto(url + '/?edit&unreviewed');
  await selectEditorSection('Profile', 'profile');
  await page.locator('input[type="text"]').first().fill('');
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  assert.ok((await page.getByRole('alert').innerText()).includes('Enter a full name and valid email'));
  assert.equal(await page.evaluate(() => window.calls.some(c => c.table === 'profiles' && c.operation === 'update')), false);
  await page.locator('input[type="text"]').first().fill('Test Employee Updated');
  await page.evaluate(() => {window.fixtureUpdateError=true;});
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await page.getByRole('alert').filter({hasText:'Fixture update rejected'}).waitFor();
  assert.equal(await page.evaluate(() => !!window.formClosed), false);
  await page.goto(url + '/?edit');
  await selectEditorSection('Employment & Pay', 'pay');
  await page.locator('input[type="number"]').last().fill('36');
  await page.evaluate(() => {window.fixtureRpcError='update_employee_and_config';});
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await page.getByRole('alert').filter({hasText:'Employee update failed'}).waitFor();
  assert.equal(await page.evaluate(() => !!window.formClosed), false);
  await page.goto(url);
  await page.getByRole('button', { name: 'Access', exact: true }).click();
  assert.equal(await page.getByText('Team Pulse (Discussion) Visibility').count(), 0);
  assert.equal(await page.getByText('Flow Message Visibility', { exact: true }).count(), 1);
  assert.deepEqual(errors, []);
  console.log('Browser setup, save payloads, future effective date, print content, desktop/mobile navigation passed.');
} finally {
  await browser?.close();
  await new Promise((r) => server.close(r));
  await rm(directory, { recursive: true, force: true });
}

