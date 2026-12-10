import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5173','--strictPort'],{
 cwd:new URL('../../',import.meta.url),stdio:'ignore',env:{...process.env,VITE_SUPABASE_URL:'https://security-test.supabase.co',VITE_SUPABASE_ANON_KEY:'test-key'},
});
process.on('exit',()=>server.kill());
let serverReady=false;
for(let attempt=0;attempt<50;attempt++) {
 try {serverReady=(await fetch('http://127.0.0.1:5173/tests/security-onboarding/browser.html')).ok;} catch { /* Starting */ }
 if(serverReady) break;
 await new Promise(resolve=>setTimeout(resolve,200));
}
assert.ok(serverReady,'Test Vite server started');
const require=createRequire(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES ? process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES + '/' : import.meta.url);
const { chromium, devices, webkit }=require('playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH || undefined,args:['--no-sandbox']});
const context=await browser.newContext({viewport:{width:390,height:844}});
let saves=[]; let failNext=false; let added=false; let tokenized=false;
const existingMethod={id:'00000000-0000-0000-0000-000000000013',payment_type:'ach',display_brand:'Existing Bank',display_last4:'1234',exp_month:null,exp_year:null};
const newMethod={...existingMethod,id:'00000000-0000-0000-0000-000000000014',display_brand:'New Bank',display_last4:'6789'};
const contact={full_name:'Test Customer',email:'customer@example.com',phone:'5551231234',address_line1:'1 Main Street',city:'Topeka',state:'KS',zip_code:'66604'};
const document={contract_number:'SC-1',monthly_price:35,term_months:36,renewal_term_months:1,cancellation_notice_days:30,billing_mode:'autopay',mail_invoice_fee:0,autopay_authorization:'I authorize recurring automatic payments for security monitoring.',services:[{name:'Monitoring',monthly_price:35}],template:{name:'Monitoring agreement',contract_terms:'First clause\n\n' + 'Long readable terms. '.repeat(700)+'\n\nFINAL CLAUSE INCLUDED'},dealer:{company_name:'Electronic Life',company_email:'support@example.com',annual_billing_enabled:false,default_billing_preference:'monthly'}};
let agreement={id:'00000000-0000-0000-0000-000000000005',status:'pending_customer',support_contact:{name:'Sales Rep',email:'rep@example.com'},contact,document,document_version:'v1',signed_snapshot_available:false,customer_signature:null,customer_signature_date:null,customer_completed_at:null,draft:{revision:0,current_step:1,form_data:null,saved_at:null}};
await context.route('https://security-test.supabase.co/**',async route=>{
 const body=route.request().postDataJSON();
 if(route.request().url().includes('/functions/v1/security-payment-methods')) {
  if(body.action==='list') return route.fulfill({json:{methods:added?[existingMethod,newMethod]:[existingMethod],environment:'sandbox'}});
  if(body.action==='add') {assert.equal(body.tokenValue,'qb-token');assert.equal(body.accountNumber,undefined);added=true;return route.fulfill({json:{method:newMethod}});}
  if(body.action==='verify') {assert.equal(body.methodId,newMethod.id);return route.fulfill({json:{method:newMethod}});}
 }
 if(body?.p_action==='get')return route.fulfill({json:agreement});
 if(body?.p_action==='save'){
  if(failNext){failNext=false;return route.fulfill({status:500,json:{message:'Simulated connection failure'}});}
  saves.push(body.p_payload);
  const p=body.p_payload;
  if(p.revision!==agreement.draft.revision)return route.fulfill({status:409,json:{message:'Updated in another window'}});
  agreement.draft={...p,revision:p.revision+1,saved_at:new Date().toISOString()};
  return route.fulfill({json:{revision:agreement.draft.revision,saved_at:agreement.draft.saved_at}});
 }
 if(body?.p_action==='submit'){
  const p=body.p_payload;
  agreement={...agreement,status:'pending_approval',customer_signature:p.signature,customer_signature_date:new Date().toISOString(),customer_completed_at:new Date().toISOString(),signed_snapshot_available:true,draft:null,document:{...document,...p.form_data,accepted_at:new Date().toISOString()}};
  return route.fulfill({json:{success:true}});
 }
 return route.fulfill({json:[]});
});
await context.route('https://sandbox.api.intuit.com/**',async route=>{
 const body=route.request().postDataJSON();assert.equal(body.bankAccount.accountNumber,'110000006789');tokenized=true;
 return route.fulfill({json:{value:'qb-token'}});
});
const page=await context.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const url='http://127.0.0.1:5173/tests/security-onboarding/browser.html?token=00000000-0000-0000-0000-000000000007';
await page.goto(url);
await page.evaluate(() => { document.documentElement.style.colorScheme = 'dark'; });
await page.getByPlaceholder('Enter your full legal name').waitFor();
assert.deepEqual(await page.getByPlaceholder('Enter your full legal name').evaluate(el => { const s = getComputedStyle(el); return [s.colorScheme, s.backgroundColor, s.color]; }), ['light', 'rgb(255, 255, 255)', 'rgb(0, 0, 0)'], 'White controls with black text inside a dark workspace');
await page.getByRole('status').getByText('Saved',{exact:true}).waitFor();
assert.equal(await page.getByRole('link',{name:'Sales Rep · rep@example.com',exact:true}).getAttribute('href'),'mailto:rep@example.com');
await page.getByRole('button',{name:'Agreement document tools',exact:true}).click();
for(const name of ['Print / Save PDF','Download agreement']) assert.equal(await page.getByRole('button',{name,exact:true}).evaluate(el=>getComputedStyle(el).color),'rgb(17, 24, 39)');
await page.keyboard.press('Escape');
await page.getByPlaceholder('Enter your full legal name').fill('Josh Test');
await page.getByRole('status').getByText('Saved',{exact:true}).waitFor();
await page.getByRole('button',{name:'Continue',exact:true}).click();
await page.getByRole('heading',{name:'Property Details'}).waitFor();
await page.reload();
await page.getByRole('heading',{name:'Property Details'}).waitFor();
assert.equal(agreement.draft.current_step,2,'Current step restored after reload');
await page.getByRole('button',{name:'Back',exact:true}).click();
assert.equal(await page.getByPlaceholder('Enter your full legal name').inputValue(),'Josh Test');
failNext=true;
await page.getByPlaceholder('Enter your full legal name').fill('New Draft Name');
await page.getByText('Simulated connection failure').waitFor();
await page.getByRole('button',{name:'Retry save'}).click();
await page.getByRole('status').getByText('Saved',{exact:true}).waitFor();
await page.getByRole('button',{name:'Continue',exact:true}).click();
await page.getByRole('button',{name:'Continue',exact:true}).click();
await page.getByRole('button',{name:'Add Emergency Contact'}).click();
await page.getByRole('button',{name:'Add Emergency Contact'}).click();
for(let i=0;i<2;i++){
 await page.getByPlaceholder('Full name',{exact:true}).nth(i).fill('Contact '+i);
 await page.getByPlaceholder('(123) 456-7890',{exact:true}).nth(i).fill('555111111'+i);
 await page.getByPlaceholder('Unique codeword',{exact:true}).nth(i).fill('secret-'+i);
}
await page.getByRole('button',{name:'Continue',exact:true}).click();
await page.getByRole('button',{name:/Existing Bank ending 1234/}).click();
await page.getByRole('button',{name:'Add payment method',exact:true}).click();
await page.getByRole('combobox',{name:'Payment method type'}).selectOption('ach');
await page.getByLabel('Account holder name',{exact:true}).fill('Josh Test');
await page.getByLabel('Routing number',{exact:true}).fill('322079353');
await page.getByLabel('Account number',{exact:true}).fill('110000006789');
await page.getByLabel('Account holder phone',{exact:true}).fill('5551231234');
await page.getByRole('button',{name:'Save payment method',exact:true}).click();
await page.getByRole('button',{name:/New Bank ending 6789/}).waitFor();
assert.ok(tokenized && added,'Payment numbers tokenize directly with Intuit and token is stored server-side');
await page.getByRole('button',{name:'Continue',exact:true}).click();
await page.getByRole('button',{name:'Continue',exact:true}).click();
await page.getByRole('heading',{name:'Sign Agreement'}).waitFor();
await page.getByRole('button',{name:'Save & exit'}).click();
await page.getByRole('heading',{name:'Your progress is saved',exact:true}).waitFor();
await page.reload();
await page.getByRole('heading',{name:'Sign Agreement'}).waitFor();
assert.equal(await page.getByRole('button',{name:'Tap to Sign'}).count(),1,'Signature is not restored');
await page.getByRole('button',{name:'Agreement document tools',exact:true}).click();
const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download agreement',exact:true}).click()]);
assert.equal(download.suggestedFilename(),'SC-1-agreement.html');
await download.saveAs('/tmp/mjv-security-agreement.html');
const html=await readFile('/tmp/mjv-security-agreement.html','utf8');
assert.ok(html.includes('FINAL CLAUSE INCLUDED'));
assert.ok(!html.includes('secret-0'),'Downloaded agreement excludes monitoring codewords');
assert.equal(await page.getByText('Review terms and conditions',{exact:true}).count(),0,'Terms are presented in the final signing step');
assert.ok(await page.getByText('FINAL CLAUSE INCLUDED',{exact:false}).count());
await page.screenshot({path:'/tmp/mjv-security-mobile.png',fullPage:true});
assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Mobile page has no horizontal overflow');
await page.getByRole('button',{name:'Tap to Sign'}).click();
const box=await page.locator('canvas').boundingBox();
await page.mouse.move(box.x+30,box.y+30);await page.mouse.down();await page.mouse.move(box.x+180,box.y+100,{steps:10});await page.mouse.up();
await page.getByRole('button',{name:'Save Signature'}).click();
const complete=page.getByRole('button',{name:'Submit Agreement',exact:true});
assert.ok(await complete.isDisabled(),'Agreement and AutoPay consent required');
assert.equal(await page.getByRole('checkbox').nth(0).evaluate(el => getComputedStyle(el).colorScheme), 'light', 'Native checkboxes stay light');
await page.getByRole('checkbox').nth(0).check();await page.getByRole('checkbox').nth(1).check();
await complete.click();
await page.getByRole('heading',{name:'Agreement submitted',exact:true}).waitFor();
agreement.summary={monthly_price:35,amount_due:35,pending_payment_amount:0,start_date:'2026-09-30',initial_term_end:'2029-09-30',term_months:36,months_remaining:36,initial_term_complete:false,renewal_term_months:1,next_debit_at:null,billing_frequency:'monthly',billing_mode:'autopay',mail_invoice_fee:0,autopay_paused:false,autopay_revoked_at:null,latest_billing_status:'notice',invoices:[{number:'INV-1',status:'submitted',total:35,amount_due:35,due_date:'2026-10-10',payment_status:'notice'}]};
await page.reload();
await page.getByRole('region',{name:'Contract details'}).waitFor();
assert.equal(await page.getByText('Months left in initial term',{exact:true}).count(),1);
assert.equal(await page.getByRole('cell',{name:'INV-1',exact:true}).count(),1);
assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Contract summary fits mobile width');

const [signedDownload]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download signed agreement',exact:true}).click()]);
await signedDownload.saveAs('/tmp/mjv-security-signed-agreement.html');
assert.ok((await readFile('/tmp/mjv-security-signed-agreement.html','utf8')).includes('Customer signature'));
await page.goto('file:///tmp/mjv-security-agreement.html');
await page.emulateMedia({media:'print'});
await page.pdf({path:'/tmp/mjv-security-agreement.pdf',format:'Letter'});
assert.ok(await page.getByText('FINAL CLAUSE INCLUDED',{exact:false}).count());
assert.ok(saves.every(s=>s.form_data.paymentDetails===undefined && s.form_data.signature===undefined && !JSON.stringify(s).includes('110000006789')),'All browser draft requests omit payment data and signatures');
assert.deepEqual(errors,[],'No runtime errors');
const staffContext=await browser.newContext({viewport:{width:390,height:844}});
let insertedContract;
const staffRoute = async route => {
  const u = new URL(route.request().url());
  if (u.pathname.endsWith('/auth/v1/user')) return route.fulfill({json:{id:'staff-user'}});
  if (u.pathname.endsWith('/security_contract_templates')) return route.fulfill({json:[{id:'template-1',name:'Monitoring',description:'Initial term [term]'}]});
  if (u.pathname.endsWith('/monitoring_services')) return route.fulfill({json:[{id:'service-1',name:'Monitoring',monthly_price:35,category:'Monitoring'}]});
  if (u.pathname.endsWith('/contacts')) {
    const staffContact={id:'00000000-0000-0000-0000-000000000004',first_name:'Test',last_name:'Customer',full_name:'Test Customer',email:'customer@example.com',phone:'5551231234',street_address:'1 Main Street',city:'Topeka',state:'KS',zip_code:'66604',company_name:''};
    return route.fulfill({json:route.request().headers().accept?.includes('vnd.pgrst.object') ? staffContact : [staffContact]});
  }
  if (u.pathname.endsWith('/profiles')) return route.fulfill({json:{role:'admin',organization_id:'org-1'}});
  if (u.pathname.endsWith('/rpc/staff_security_onboarding') && route.request().method()==='POST') {
    insertedContract={...route.request().postDataJSON().p_payload,renewal_term_months:1};
    return route.fulfill({json:{id:'new-contract',...insertedContract}});
  }
  return route.fulfill({json:[]});
};
await staffContext.route('https://security-test.supabase.co/**', staffRoute);
const staffPage=await staffContext.newPage();
// Supply a synthetic authenticated session. No real credentials are used.
await staffPage.addInitScript(() => {
  localStorage.setItem('sb-security-test-auth-token',JSON.stringify({access_token:'fixture-token',refresh_token:'fixture-refresh',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'staff-user'}}));
  document.documentElement.style.colorScheme='dark';
});
await staffPage.goto('http://127.0.0.1:5173/tests/security-onboarding/browser.html?staff');
await staffPage.getByRole('button',{name:'36 months',exact:true}).waitFor();
assert.equal(await staffPage.getByRole('button',{name:'36 months',exact:true}).getAttribute('aria-pressed'),'true','36 is the default');
for (const months of [12,24,36,48,60]) {
  const term=staffPage.getByRole('button',{name:`${months} months`,exact:true});
  await term.click();
  assert.equal(await term.getAttribute('aria-pressed'),'true');
  insertedContract=undefined;
  await staffPage.getByRole('button',{name:'Create Agreement',exact:true}).click();
  for (let attempt=0;attempt<50 && !insertedContract;attempt++) await new Promise(resolve=>setTimeout(resolve,100));
  await staffPage.getByRole('button',{name:'Create Agreement',exact:true}).waitFor();
  assert.equal(insertedContract?.term_months,months,'Selected initial term is saved');
  assert.equal(insertedContract?.renewal_term_months,1,'Renewal remains month-to-month');
}
for (const selector of ['input[type="text"]','select','textarea','input[type="checkbox"]']) {
  assert.deepEqual(await staffPage.locator(selector).first().evaluate(el=>{const s=getComputedStyle(el);return [s.colorScheme,s.backgroundColor,s.color];}),['light','rgb(255, 255, 255)','rgb(0, 0, 0)']);
}
assert.ok(await staffPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Staff creation fits mobile');
for(const label of ['Company Name','Sales Order (Optional)']) {
 assert.equal(await staffPage.locator('label').filter({hasText:label}).first().locator('svg[role="img"][aria-label^="Internal only"]').count(),1);
}
for(const label of ['First Name','Agreement Term','Price Override (Optional)']) {
 assert.equal(await staffPage.locator('label').filter({hasText:label}).first().locator('svg[role="img"][aria-label^="Customer-visible"]').count(),1);
}
assert.ok((await staffPage.locator('body').innerText()).includes('Customers see the selected service names and monthly total. Item prices and descriptions are staff-only.'));
// Use the signed-in workspace theme, including its control and surface overrides.
await staffPage.evaluate(() => {
  document.documentElement.dataset.theme = 'dark';
  document.documentElement.style.colorScheme = 'dark';
  document.getElementById('root').classList.add('theme-workspace');
});
const createDialog = staffPage.getByRole('dialog', { name: 'Create Security Agreement' });
const customerDetails = createDialog.getByRole('heading', { name: 'Customer Details' });
const termLabel = createDialog.getByText('Agreement Term', { exact: false }).first();
const createButton = createDialog.getByRole('button', { name: 'Create Agreement' });
const accountClassification = createDialog.getByRole('heading', { name: /^Account Classification/ });
const staffDetails = createDialog.locator('summary').filter({ hasText: 'Staff Details' });
assert.equal(await staffDetails.locator('svg[aria-label^="Internal only"]').count(), 1);
assert.equal(await createDialog.getByLabel('Installation Date').isVisible(), false);
await staffDetails.click();
const monthlyTotal = createDialog.getByLabel('Monthly Total', { exact: true });
const emailOverride = createDialog.getByPlaceholder('Send invitation to a different email address...');
for (const viewport of [{ width: 1366, height: 768 }, { width: 1206, height: 784 }, { width: 1024, height: 600 }, { width: 320, height: 640 }]) {
  await staffPage.setViewportSize(viewport);
  await customerDetails.scrollIntoViewIfNeeded();
  const customerBox = await customerDetails.boundingBox();
  const termBox = await termLabel.boundingBox();
  assert.equal(termBox.x > customerBox.x, viewport.width >= 768, 'Agreement fields sit beside customer details on tablet and desktop');
  const accountBox = await accountClassification.boundingBox();
  assert.ok(accountBox.x < customerBox.x, 'Account classification stays in the customer column');
  assert.equal(await createDialog.locator('input[type=date]').evaluate(el => el.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().right), true, 'Installation date fits its section');
  const before = await createButton.boundingBox();
  const totalBefore = await monthlyTotal.boundingBox();
  await emailOverride.scrollIntoViewIfNeeded();
  assert.deepEqual(await createButton.boundingBox(), before, 'Create stays in place as fields scroll');
  assert.deepEqual(await monthlyTotal.boundingBox(), totalBefore, 'Monthly total stays in view as fields scroll');
  assert.ok(totalBefore.y >= 0 && totalBefore.y + totalBefore.height <= viewport.height, 'Monthly total fits inside the viewport');
  const emailBox = await emailOverride.boundingBox();
  assert.ok(emailBox.y + emailBox.height <= before.y, 'Last field stays above the action bar');
  assert.ok(before.y + before.height <= viewport.height, 'Create stays inside the viewport');
  assert.ok(await createDialog.evaluate(el => el.scrollWidth <= el.clientWidth), 'Dialog fits the viewport width');
}
assert.equal((await monthlyTotal.textContent()).trim(), '$35.00/mo', 'Total includes selected services');
const priceOverride = createDialog.getByPlaceholder('Leave blank to use calculated price');
await priceOverride.fill('42.50');
assert.equal((await monthlyTotal.textContent()).trim(), '$42.50/mo', 'Total reflects the override');
await priceOverride.clear();
assert.equal((await monthlyTotal.textContent()).trim(), '$35.00/mo', 'Clearing the override restores the calculated price');
const customerPalette = await customerDetails.evaluate(el => ({
  background: getComputedStyle(el.parentElement).backgroundColor,
  text: getComputedStyle(el).color,
  inputScheme: getComputedStyle(el.parentElement.querySelector('input')).colorScheme,
}));
assert.deepEqual(customerPalette, {
  background: 'rgb(31, 41, 55)',
  text: 'rgb(249, 250, 251)',
  inputScheme: 'dark',
}, 'Customer details follow the dark workspace palette');
if (process.env.SECURITY_ONBOARDING_WEBKIT === '1') {
  const safari = await webkit.launch();
  try {
    for (const deviceName of ['iPhone SE (3rd gen)', 'iPhone 13', 'iPad (gen 7)', 'iPad (gen 7) landscape']) {
      const device = devices[deviceName];
      const deviceContext = await safari.newContext({ ...device });
      try {
        await deviceContext.route('https://security-test.supabase.co/**', staffRoute);
        const devicePage = await deviceContext.newPage();
        await devicePage.goto('http://127.0.0.1:5173/tests/security-onboarding/browser.html?staff');
        await devicePage.evaluate(() => {
          document.documentElement.dataset.theme = 'dark';
          document.documentElement.style.colorScheme = 'dark';
          document.getElementById('root').classList.add('theme-workspace');
        });
        const dialog = devicePage.getByRole('dialog', { name: 'Create Security Agreement' });
        const customer = dialog.getByRole('heading', { name: 'Customer Details' });
        await customer.waitFor();
        assert.ok(await devicePage.evaluate(() => matchMedia('(pointer: coarse)').matches), deviceName);
        const term = dialog.getByRole('button', { name: '24 months', exact: true });
        const issue = dialog.getByRole('button', { name: 'Create Agreement', exact: true });
        const search = dialog.getByPlaceholder('Type a name or email to search...');
        await dialog.locator('summary').filter({ hasText: 'Staff Details' }).tap();
        const email = dialog.getByPlaceholder('Send invitation to a different email address...');
        for (const control of [search, email, term, issue, dialog.getByRole('button', { name: 'Close', exact: true })]) {
          assert.ok((await control.boundingBox()).height >= 44, `${deviceName} has 44px touch controls`);
        }
        for (const field of [search, email, dialog.locator('input[inputmode="numeric"]').first()]) {
          assert.ok(await field.evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 16), `${deviceName} has 16px input text`);
        }
        const termBox = await dialog.getByText('Agreement Term', { exact: false }).first().boundingBox();
        const customerBox = await customer.boundingBox();
        assert.equal(termBox.x > customerBox.x, deviceName.startsWith('iPad'), `${deviceName} uses the expected columns`);
        assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), `${deviceName} fits the dialog`);
        await term.tap();
        assert.equal(await term.getAttribute('aria-pressed'), 'true');
        await email.fill('test@example.com');

        if (deviceName.startsWith('iPhone')) {
          // Playwright devices emulate Safari touch and viewport geometry without a native keyboard.
          await devicePage.evaluate(() => {
            const viewport = window.visualViewport;
            Object.defineProperties(viewport, { height: { configurable: true, value: 340 }, offsetTop: { configurable: true, value: 12 } });
            viewport.dispatchEvent(new Event('resize'));
          });
          await devicePage.waitForFunction(() => {
            const field = document.activeElement;
            const submit = document.querySelector('button[type=submit]');
            if (!(field instanceof HTMLInputElement) || !submit) return false;
            const fieldBox = field.getBoundingClientRect();
            const submitBox = submit.getBoundingClientRect();
            return fieldBox.bottom <= submitBox.top && submitBox.bottom <= 352;
          });
          await devicePage.evaluate(() => {
            const viewport = window.visualViewport;
            delete viewport.height;
            delete viewport.offsetTop;
            viewport.dispatchEvent(new Event('resize'));
          });
        }
        insertedContract = undefined;
        await Promise.all([
          devicePage.waitForResponse(response => response.url().endsWith('/rpc/staff_security_onboarding') && response.ok()),
          issue.tap(),
        ]);
        assert.equal(insertedContract?.term_months, 24, `${deviceName} saves the selected term`);
        assert.equal(insertedContract?.email_override, 'test@example.com', `${deviceName} saves the delivery email`);
      } finally {
        await deviceContext.close();
      }
    }
  } finally {
    await safari.close();
  }
}
await staffPage.setViewportSize({ width: 390, height: 844 });
await staffPage.goto('http://127.0.0.1:5173/tests/security-onboarding/browser.html?edit');
await staffPage.getByRole('heading',{name:'Edit Security Contract',exact:true}).waitFor();
assert.equal(await staffPage.locator('label').filter({hasText:'Monthly Price Override'}).locator('svg[role="img"][aria-label^="Customer-visible"]').count(),1);
assert.equal(await staffPage.locator('label').filter({hasText:'Internal Notes'}).locator('svg[role="img"][aria-label^="Internal only"]').count(),1);
assert.ok(await staffPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Staff edit visibility labels fit mobile');

// Creation immediately offers sending; declining keeps the pending agreement.
let invitationCount=0;
await staffContext.route('https://security-test.supabase.co/rest/v1/security_contracts*',async route=>{
 const record={id:'new-contract',contract_number:'SC-NEW',status:'draft',created_at:'2026-10-05T12:00:00Z',monthly_price:35,email_override:insertedContract?.email_override,contact:{full_name:'Test Customer',email:'customer@example.com'},template:{name:'Monitoring'}};
 return route.fulfill({json:insertedContract?[record]:[]});
});
await staffContext.route('https://security-test.supabase.co/functions/v1/send-contract-invitation',async route=>{
 assert.equal(route.request().postDataJSON().contractId,'new-contract');invitationCount++;
 return route.fulfill({json:{success:true}});
});
insertedContract=undefined;
await staffPage.goto('http://127.0.0.1:5173/tests/security-onboarding/browser.html?onboarding-list');
await staffPage.getByRole('heading',{name:'Security Onboarding',exact:true}).waitFor();
assert.equal(await staffPage.getByRole('button',{name:'Enter completed paper form',exact:true}).count(),0);
assert.equal(await staffPage.getByRole('button',{name:'Print blank onboarding form',exact:true}).count(),1);
assert.equal(await staffPage.getByRole('button',{name:'View all agreements',exact:true}).innerText(),'Agreements');
for(const sendNow of [false,true]) {
 await staffPage.getByRole('button',{name:'New agreement',exact:true}).click();
 await staffPage.getByRole('heading',{name:'Create Security Agreement',exact:true}).waitFor();
 await staffPage.getByRole('combobox').first().selectOption('template-1');
 await staffPage.getByPlaceholder('Type a name or email to search...').fill('Test');
 await staffPage.getByRole('button',{name:/Test Customer.*customer@example.com/}).click();
 await staffPage.getByRole('checkbox',{name:/Monitoring.*35/}).check();
 await staffPage.locator('summary').filter({ hasText: 'Staff Details' }).click();
 await staffPage.getByPlaceholder('Send invitation to a different email address...').fill('recipient@example.com');
 await staffPage.getByRole('button',{name:'Create Agreement',exact:true}).click();
 await staffPage.getByRole('heading',{name:'Agreement Created',exact:true}).waitFor();
 assert.equal(invitationCount,0,'Creating or declining never sends automatically');
 assert.ok((await staffPage.getByRole('dialog',{name:'Agreement action'}).innerText()).includes('recipient@example.com'));
 assert.ok(await staffPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Create/send flow fits mobile');
 if(sendNow){
  await staffPage.getByRole('button',{name:'Send Agreement',exact:true}).click();
  await staffPage.getByRole('heading',{name:'Agreement Sent!',exact:true}).waitFor();
  assert.equal(invitationCount,1);
  await staffPage.getByRole('button',{name:'Done',exact:true}).click();
 }else await staffPage.getByRole('button',{name:'Not now',exact:true}).click();
 assert.equal(await staffPage.getByRole('button',{name:'Print blank onboarding form',exact:true}).count(),1,'Pending cards do not repeat blank printing');
}
await staffPage.getByRole('button',{name:'View all agreements',exact:true}).click();
assert.equal(await staffPage.title(),'Contract Management');

let printPayload;
await staffContext.route('https://security-test.supabase.co/functions/v1/generate-blank-contract-form',async route=>{printPayload=route.request().postDataJSON();await route.fulfill({contentType:'text/html',body:'<h1>Handwritten onboarding form</h1>'});});
await staffPage.goto('http://127.0.0.1:5173/tests/security-onboarding/browser.html?print');
await staffPage.getByRole('combobox',{name:'Agreement template'}).selectOption('template-1');
await staffPage.getByRole('combobox',{name:'Initial term'}).selectOption('24');
await staffPage.getByRole('checkbox').check();
insertedContract=undefined;
const [paperPopup]=await Promise.all([staffPage.waitForEvent('popup'),staffPage.getByRole('button',{name:'Print Blank Form',exact:true}).click()]);
await paperPopup.getByRole('heading',{name:'Handwritten onboarding form'}).waitFor();
assert.equal(printPayload.term_months,24);assert.deepEqual(printPayload.service_ids,['service-1']);assert.equal(insertedContract,undefined,'Blank printing never calls contract creation');
assert.ok(await staffPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Blank print options fit mobile');
await paperPopup.close();
await staffPage.goto('file:///tmp/mjv-security-blank-form.html');await staffPage.emulateMedia({media:'print'});
await staffPage.pdf({path:'/tmp/mjv-security-blank-form.pdf',format:'Letter'});
assert.ok(await staffPage.getByText('FINAL CLAUSE INCLUDED',{exact:false}).count());
await staffContext.close();
const reviewContext=await browser.newContext({viewport:{width:390,height:844}});
const reviewRecord={id:'review-contract',organization_id:'org-1',status:'pending_approval',customer_completed_at:'2026-10-01T12:00:00Z',onboarding_revision:0,
  contract_number:'SC-REVIEW',monthly_price:35,term_months:36,renewal_term_months:1,cancellation_notice_days:30,account_type:'residential',security_billing_mode:'autopay',service_account_numbers:{alarm_com:'Original account'},
  contact,emergency_contacts:[{contact_name:'First',phone_number:'5551111111',password_codeword:'one',can_authorize_entry:true},{contact_name:'Second',phone_number:'5552222222',password_codeword:'two',can_authorize_entry:false}],onboarding_agreement_snapshot:{...document,personalInfo:contact,propertyInfo:{address_line1:'1 Main',city:'Topeka',state:'KS',zip_code:'66604'}},services:[]};
let correctionCount=0;
await reviewContext.addInitScript(record=>{window.__reviewRecord=record;document.documentElement.style.colorScheme='dark';},reviewRecord);
await reviewContext.route('https://security-test.supabase.co/**',async route=>{
 if(route.request().url().includes('/rpc/security_correct_onboarding')) {
  const body=route.request().postDataJSON();assert.equal(body.p_revision,correctionCount);assert.ok(body.p_reason);
  correctionCount++;
  await reviewPage.evaluate(patch=>{window.__reviewRecord={...window.__reviewRecord,...patch,onboarding_revision:window.__reviewRecord.onboarding_revision+1};},body.p_patch);
  return route.fulfill({json:{revision:correctionCount}});
 }
 return route.fulfill({json:[]});
});
const reviewPage=await reviewContext.newPage();
await reviewPage.goto('http://127.0.0.1:5173/tests/security-onboarding/browser.html?review');
await reviewPage.getByRole('heading',{name:'Review completed contract'}).waitFor();
assert.equal(await reviewPage.locator('input,textarea,select').count(),0,'All review fields are locked by default');
assert.equal(await reviewPage.getByRole('button',{name:/Edit Monthly price/}).count(),0);
assert.equal(await reviewPage.getByRole('button',{name:'Edit Alarm.com account number',exact:true}).count(),0,'Station numbers are entered in Step 3');
await reviewPage.getByRole('button',{name:'Edit Invitation email override',exact:true}).click();
await reviewPage.getByRole('textbox',{name:'Invitation email override',exact:true}).fill('cancel@example.com');
await reviewPage.getByRole('button',{name:'Cancel',exact:true}).click();
assert.equal(correctionCount,0,'Cancel does not persist changes');
await reviewPage.getByRole('button',{name:'Edit Invitation email override',exact:true}).click();
await reviewPage.getByRole('textbox',{name:'Invitation email override',exact:true}).fill('billing@example.com');
await reviewPage.getByRole('textbox',{name:'Reason for correction'}).fill('Customer requested a new contact email');
await reviewPage.getByRole('button',{name:'Save correction',exact:true}).click();
await reviewPage.getByText('billing@example.com',{exact:true}).waitFor();
assert.equal(correctionCount,1);assert.equal(await reviewPage.locator('input,textarea,select').count(),0,'Fields relock after saving');
await reviewPage.getByRole('button',{name:'Edit Phone',exact:true}).click();
assert.deepEqual(await reviewPage.getByRole('textbox',{name:'Phone',exact:true}).evaluate(el=>{const s=getComputedStyle(el);return [s.backgroundColor,s.color];}),['rgb(255, 255, 255)','rgb(0, 0, 0)']);
await reviewPage.getByRole('button',{name:'Cancel',exact:true}).click();
assert.ok(await reviewPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Review fits mobile');
await reviewPage.goto('http://127.0.0.1:5173/tests/security-onboarding/browser.html?review&readonly');
await reviewPage.getByRole('heading',{name:'Review completed contract'}).waitFor();assert.equal(await reviewPage.getByRole('button',{name:/^Edit /}).count(),0,'Read-only staff do not receive edit controls');
await reviewContext.close();
const activation=await context.newPage();
await activation.goto('http://127.0.0.1:5173/tests/security-onboarding/browser.html?activation');
const startInput=activation.getByLabel('Monitoring starts',{exact:true}),firstInput=activation.getByLabel('First payment scheduled',{exact:true});
assert.equal(await startInput.isDisabled(),true);assert.equal(await firstInput.isDisabled(),true);assert.equal(await activation.getByRole('button',{name:'Complete and Activate'}).isDisabled(),true);
await activation.getByRole('button',{name:'Edit activation dates'}).click();await startInput.fill('2026-11-10');await firstInput.fill('2026-11-25');
await activation.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await startInput.inputValue(),'');
await activation.getByRole('button',{name:'Edit activation dates'}).click();await startInput.fill('2026-11-10');await firstInput.fill('2026-11-25');
assert.deepEqual(await firstInput.evaluate(el=>{const s=getComputedStyle(el);return [s.backgroundColor,s.color];}),['rgb(255, 255, 255)','rgb(0, 0, 0)']);
await activation.getByRole('button',{name:'Save activation dates'}).click();assert.equal(await firstInput.isDisabled(),true);assert.equal(await activation.getByRole('button',{name:'Complete and Activate'}).isDisabled(),false);
assert.ok(await activation.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Activation dates fit mobile');
await activation.route('**/rest/v1/rpc/security_monitoring_provider_options',route=>route.fulfill({json:[{id:'cms',name:'CMS'},{id:'alarm',name:'Alarm.com'}]}));
await activation.route('**/rest/v1/security_monitoring_accounts?*',route=>route.fulfill({json:[]}));
await activation.goto('http://127.0.0.1:5173/tests/security-onboarding/browser.html?activation&step-three');
await activation.getByRole('button',{name:'Record system activation'}).click();
await activation.getByLabel('Monitoring starts',{exact:true}).fill('2026-11-10');
await activation.getByRole('combobox',{name:'Provider',exact:true}).first().waitFor();
assert.equal(await activation.getByRole('combobox',{name:'Provider',exact:true}).count(),1);
await activation.getByRole('combobox',{name:'Provider',exact:true}).selectOption('cms');
await activation.getByRole('textbox',{name:'Account Number',exact:true}).fill('00123');
await activation.getByText('Services on This Account',{exact:true}).click();
await activation.getByRole('checkbox',{name:'Monitoring / Dial-Up',exact:true}).check();
await activation.getByRole('button',{name:'Add Account',exact:true}).click();
await activation.getByRole('combobox',{name:'Provider',exact:true}).nth(1).selectOption('alarm');
await activation.getByRole('textbox',{name:'Account Number',exact:true}).nth(1).fill('00987');
await activation.getByRole('button',{name:'Mark Activated and Draft Invoice',exact:true}).click();
assert.deepEqual(JSON.parse(await activation.title()),[
 {provider_id:'cms',account_number:'00123',services:['dial_up']},
 {provider_id:'alarm',account_number:'00987',services:[]},
]);
await activation.close();
await context.addInitScript(()=>{window.__summary={monthly_price:35,amount_due:0,pending_payment_amount:0,start_date:'2026-11-10',first_payment_date:'2026-11-25',first_payment_made_at:null,initial_term_end:'2027-11-10',term_months:12,months_remaining:12,initial_term_complete:false,renewal_term_months:1,next_debit_at:null,billing_frequency:'monthly',billing_mode:'autopay',mail_invoice_fee:0,autopay_paused:false,autopay_revoked_at:null,latest_billing_status:null,invoices:[]};});
const summaryPage=await context.newPage();await summaryPage.goto('http://127.0.0.1:5173/tests/security-onboarding/browser.html?summary');
await summaryPage.getByText('First payment scheduled:',{exact:false}).waitFor();assert.ok((await summaryPage.locator('body').innerText()).includes('Not yet confirmed'));
await summaryPage.close();
// Staff entry: loading failures cannot expose a partial form; retry restores
// contractual billing choice and address, with two required contacts ready.
const manualContext=await browser.newContext({viewport:{width:390,height:844}});
let manualFail=true,manualSubmitted=false,manualUploads=0;
await manualContext.route('https://security-test.supabase.co/**',async route=>{
 const req=route.request();
 if(req.url().includes('/storage/v1/object/security-signed-agreements/')) {manualUploads++;return route.fulfill({json:{Key:'org-1/manual-contract/test.pdf'}});}
 const body=req.postData()?req.postDataJSON():null;
 if(req.url().includes('/rest/v1/security_contracts')) return route.fulfill({json:{id:'manual-contract',organization_id:'org-1',contact:{full_name:'Paper Customer',email:'paper@example.com',phone:'5551112222',street_address:'10 Paper Lane',city:'Anytown',state:'IL',zip_code:'60001'},account_type:'residential',emergency_contacts:[]}});
 if(body?.p_action==='get') {
  if(manualFail)return route.fulfill({status:500,json:{message:'Unable to load agreement terms'}});
  return route.fulfill({json:{status:'draft',document_version:'paper-version',document:{billing_mode:'mail',billingPreference:'annual',dealer:{annual_billing_enabled:true}}}});
 }
 if(body?.p_action==='paper'){manualSubmitted=true;assert.equal(body.p_payload.form_data.billingPreference,'annual');assert.equal(body.p_payload.paper_signed,true);assert.equal(body.p_payload.paper_signature_date,'2026-11-16');assert.equal(body.p_payload.paper_original_retained,true);assert.equal(body.p_payload.signed_agreement_path,null);return route.fulfill({json:{success:true}});}
 return route.fulfill({json:[]});
});
const manualPage=await manualContext.newPage();await manualPage.goto('http://127.0.0.1:5173/tests/security-onboarding/browser.html?manual');
await manualPage.getByRole('heading',{name:'Unable to open manual entry'}).waitFor();
assert.equal(await manualPage.getByRole('button',{name:'Save Contract Information'}).count(),0);
manualFail=false;await manualPage.getByRole('button',{name:'Retry',exact:true}).click();
await manualPage.getByRole('heading',{name:'Manual Contract Entry'}).waitFor();
assert.equal(await manualPage.getByRole('combobox',{name:'Billing preference'}).inputValue(),'annual');
assert.equal(await manualPage.getByPlaceholder('Full name',{exact:true}).count(),2);
await manualPage.getByText('Admin-approved manual invoice billing requires mailed statements.',{exact:true}).waitFor();
manualPage.once('dialog',dialog=>dialog.dismiss());await manualPage.getByPlaceholder('Full name',{exact:true}).first().fill('First Contact');
await manualPage.getByRole('button',{name:'Cancel',exact:true}).click();assert.notEqual(await manualPage.title(),'Manual entry closed');
for(let n=0;n<2;n++){
 await manualPage.getByPlaceholder('Full name',{exact:true}).nth(n).fill('Contact '+n);
 await manualPage.getByPlaceholder('Phone number',{exact:true}).nth(n).fill('555111222'+n);
 await manualPage.getByPlaceholder('Unique password',{exact:true}).nth(n).fill('word-'+n);
}
await manualPage.getByLabel('Customer paper signature date').fill('2026-11-16');
await manualPage.getByRole('checkbox',{name:/the paper original is on file/}).check();
manualPage.once('dialog',dialog=>dialog.accept());await manualPage.getByRole('button',{name:'Save Contract Information'}).click();
await manualPage.waitForFunction(()=>document.title==='Manual entry submitted');assert.equal(manualSubmitted,true);assert.equal(manualUploads,0);
await manualContext.close();
// A submitted copy awaiting staff corrections is visible, with no new signing form.
agreement={...agreement,status:'rejected'};
const returnedPage=await context.newPage();await returnedPage.goto(url);
await returnedPage.getByRole('heading',{name:'Agreement submitted'}).waitFor();
assert.equal(await returnedPage.getByPlaceholder('Enter your full legal name').count(),0);
await returnedPage.close();

await context.close();
const qbContext=await browser.newContext({viewport:{width:390,height:844}});
let paymentsConnected=true;
await qbContext.route('https://security-test.supabase.co/**',async route=>{
 const path=new URL(route.request().url()).pathname;
 const one=route.request().headers().accept?.includes('vnd.pgrst.object');
 let data=[];
 if(path.endsWith('/auth/v1/user')) data={id:'qb-admin'};
 else if(path.endsWith('/profiles')) data={id:'qb-admin',organization_id:'org-1',role:'admin',is_active:true};
 else if(path.endsWith('/security-qbo-billing-setup')) { const body=route.request().postDataJSON(); data=body.action==='list'?{items:[{id:'12',name:'Monitoring',income_account:'Monitoring income'}]}:{success:true,item:{id:'12',name:'Monitoring',income_account:'Monitoring income'}}; }
 else if(path.endsWith('/quickbooks_settings')) data={id:'settings',is_connected:true,payments_enabled:paymentsConnected,environment:'sandbox'};
 else if(one) data={};
 await route.fulfill({json:data});
});
const qbPage=await qbContext.newPage();const qbErrors=[];qbPage.on('pageerror',e=>qbErrors.push(e.message));
await qbPage.addInitScript(()=>localStorage.setItem('sb-security-test-auth-token',JSON.stringify({access_token:'fixture',refresh_token:'fixture',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'qb-admin'}})));
await qbPage.goto('http://127.0.0.1:5173/tests/security-onboarding/browser.html?qb-status&integration=quickbooks&qbo=success');
await qbPage.getByRole('heading',{name:'QuickBooks Payments: Connected',exact:true}).waitFor();
assert.ok(await qbPage.getByRole('status').getByText('QuickBooks authorization saved.',{exact:false}).count());
assert.ok(await qbPage.getByRole('button',{name:'Reconnect QuickBooks Payments',exact:true}).count());
assert.ok(await qbPage.getByText('This connection uses the QuickBooks sandbox.',{exact:false}).count());
await qbPage.getByRole('button',{name:'Load QuickBooks items',exact:true}).click();
await qbPage.getByLabel('QuickBooks reference item for monitoring/service income').selectOption('12');
await qbPage.getByRole('button',{name:'Save monitoring item',exact:true}).click();
await qbPage.getByText('Saved: Monitoring · Monitoring income',{exact:true}).waitFor();
assert.ok(await qbPage.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Billing setup fits mobile');
paymentsConnected=false;
await qbPage.getByRole('button',{name:'Refresh connection status',exact:true}).click();
await qbPage.getByRole('heading',{name:'QuickBooks Payments: Not connected',exact:true}).waitFor();
assert.ok(await qbPage.getByRole('button',{name:'Connect QuickBooks Payments',exact:true}).count());
assert.deepEqual(qbErrors,[]);
await qbContext.close();
await browser.close();
server.kill();
console.log('Browser tests passed: all five initial terms saved with monthly renewal, light controls in dark theme, mobile resume, failure/retry, save for later, signature reset, existing/new payment selection, AutoPay consent, signed download and print layout.');
