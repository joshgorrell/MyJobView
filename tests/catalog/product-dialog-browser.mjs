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
 try {serverReady=(await fetch('http://127.0.0.1:5173/tests/catalog/product-dialog.html')).ok;} catch { /* Starting */ }
 if(serverReady) break;
 await new Promise(resolve=>setTimeout(resolve,200));
}
assert.ok(serverReady,'Test Vite server started');
const require=createRequire(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES ? process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES + '/' : import.meta.url);
const { chromium }=require('playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH || undefined,args:['--no-sandbox']});
try {
// Catalog modal: long content remains readable at phone, tablet and desktop widths.
const productContext=await browser.newContext();
const productDescription='(2025) 85" QLED 4K TV Supreme UHD Dimming Quantum HDR+\n'+ 'A complete product description with installation details. '.repeat(30)+'DESCRIPTION END';
let shortProduct = false;
await productContext.route('https://security-test.supabase.co/**',async route=>{
 if(route.request().url().includes('/rest/v1/products'))return route.fulfill({json:{id:'product-fixture',name:'QN85Q8F',manufacturer_model_number:'QN85Q8F',manufacturers:{name:'Samsung'},catalog_category:{name:"TV's"},default_vendor:{vendor_name:'Pioneer Music with a longer vendor name'},description:shortProduct ? 'Ceiling speaker with a paintable grille.' : productDescription,inventory_type:'Non-Inventory',cost:1235.28,our_price:1999.81,default_labor_hours:2,labor_phases:{name:'Trim',default_price:135},created_at:'2026-10-01',updated_at:'2026-10-01'}});
 return route.fulfill({json:[]});
});
const productPage=await productContext.newPage();
const overviewHeadings = ['Product information', 'Pricing', 'Inventory', 'Labor', 'Sales description'];
const overviewGeometry = async dialog => {
 const cards = await Promise.all(overviewHeadings.map(name =>
   dialog.getByRole('heading', { name, exact: true }).locator('xpath=ancestor::section[1]').boundingBox()));
 return cards.map(card => [card.x - cards[0].x, card.width]);
};
const overviewByWidth = new Map();
for(const [width,height] of [[320,568],[375,667],[390,844],[440,956],[768,1024],[1024,768],[1366,768],[1920,1080]]) {
 await productPage.setViewportSize({width,height});
 await productPage.goto('http://127.0.0.1:5173/tests/catalog/product-dialog.html?product');
 await productPage.getByRole('heading',{name:'QN85Q8F',exact:true}).waitFor();
 const dialog=productPage.getByRole('dialog',{name:'QN85Q8F'});
 const pricing = dialog.getByLabel('Pricing summary', { exact: true });
 assert.ok((await pricing.innerText()).includes('$2,269.81'), 'Installed price includes two labor hours at $135');
 const pricesBox = await pricing.boundingBox();
 assert.ok(pricesBox && pricesBox.y + pricesBox.height <= height, `Installed pricing stays visible at ${width}px`);
 assert.ok(await pricing.evaluate(el => el.scrollWidth <= el.clientWidth), `Pricing summary fits at ${width}px`);
 const geometry=async()=>Promise.all([dialog.boundingBox(),dialog.getByRole('heading',{name:'QN85Q8F',exact:true}).boundingBox(),dialog.getByRole('button',{name:'Overview',exact:true}).locator('..').boundingBox(),dialog.getByRole('button',{name:'Close',exact:true}).boundingBox(),dialog.locator('[data-product-tab-content]').boundingBox()]);
 const initial=await geometry();
 overviewByWidth.set(width, await overviewGeometry(dialog));
 assert.ok(await dialog.getByRole('button',{name:'Overview',exact:true}).locator('..').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Detail tabs fit without horizontal scrolling');
 for(const tab of ['Details','Instructions & Tasks','Accessories','History','Overview']){
  await dialog.getByRole('button',{name:tab==='Accessories'?/^Accessories/:tab,exact:tab!=='Accessories'}).click();
  const current=await geometry();
  for(let i=0;i<initial.length;i++)for(const k of ['x','y','width','height'])assert.ok(Math.abs(initial[i][k]-current[i][k])<=1,`Stable product geometry at ${width}px on ${tab}: ${i} ${k}`);
 }
 const description=productPage.getByText(productDescription,{exact:true});
 assert.equal(await description.evaluate(el=>getComputedStyle(el).webkitLineClamp),'none','Overview displays the full-width, unclamped description');
 assert.ok((await description.innerText()).endsWith('DESCRIPTION END'),'Overview retains the entire description');
 assert.ok(await productPage.getByRole('heading',{name:'Product information'}).isVisible(),'Product identity is displayed beside the photo');
 assert.ok(await productPage.getByRole('heading',{name:'Pricing',exact:true}).isVisible(),'Pricing card is visible');
 await productPage.getByRole('button',{name:'Details',exact:true}).click();
 await productPage.getByRole('heading',{name:'Sales description',exact:true}).waitFor();
 assert.equal(await description.evaluate(el=>getComputedStyle(el).webkitLineClamp),'none','Details exposes the full description');
 assert.ok((await description.innerText()).endsWith('DESCRIPTION END'));
 assert.ok(await productPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Product modal fits '+width);
 const close=productPage.getByRole('button',{name:'Close',exact:true});
 const rect=await close.boundingBox();assert.ok(rect.y+rect.height<=height,'Close stays inside visible viewport');
 await close.click();assert.equal(await productPage.title(),'Product closed');
}

shortProduct = true;
await productPage.setViewportSize({width: 1366, height: 768});
await productPage.goto('http://127.0.0.1:5173/tests/catalog/product-dialog.html?product');
await productPage.getByText('Ceiling speaker with a paintable grille.').waitFor();
assert.ok(await productPage.locator('[data-product-tab-content]').evaluate(el => el.scrollHeight <= el.clientHeight + 1),
  'Typical desktop Overview fits without a nested scrollbar');
shortProduct = false;

for(const [width,height] of [[320,568],[375,667],[390,844],[440,956],[768,1024],[1024,768],[1366,768],[1920,1080]]) {
 await productPage.setViewportSize({width,height});
 await productPage.goto('http://127.0.0.1:5173/tests/catalog/product-dialog.html?add-product');
 await productPage.getByRole('heading',{name:'New Product',exact:true}).waitFor();
 const editor=productPage.getByRole('dialog',{name:'New Product',exact:true});
 const editorNav=editor.getByRole('navigation',{name:'Product editor sections'});
 const editorGeometry=async()=>Promise.all([editor.boundingBox(),editorNav.boundingBox(),editor.getByRole('button',{name:'Save Product',exact:true}).boundingBox()]);
 const editorInitial=await editorGeometry();
 const editorCards = await overviewGeometry(editor);
 const detailCards = overviewByWidth.get(width);
 for (let card = 0; card < editorCards.length; card++) {
  for (let metric = 0; metric < 2; metric++) {
   assert.ok(Math.abs(editorCards[card][metric] - detailCards[card][metric]) <= 2, `Shared overview card alignment at ${width}px: ${overviewHeadings[card]}`);
  }
 }
 assert.ok(await editorNav.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Editor tabs fit without horizontal scrolling');
 for(const tab of await editorNav.getByRole('button').all()){
  await tab.click();
  const current=await editorGeometry();
  for(let i=0;i<editorInitial.length;i++)for(const k of ['x','y','width','height'])assert.ok(Math.abs(editorInitial[i][k]-current[i][k])<=1,`Stable editor geometry at ${width}px: ${i} ${k}`);
 }
 await productPage.getByRole('navigation',{name:'Product editor sections'}).getByRole('button',{name:'Details',exact:true}).click();
 const controls=productPage.locator('.product-form-controls input:not([type="hidden"]):not([type="file"]):not(:disabled), .product-form-controls select:not(:disabled), .product-form-controls textarea:not(:disabled)');
 assert.ok(await controls.count()>0,'Details tab exposes editable fields');
 // Product forms follow the workspace palette; security agreement fields above stay white.
 for(const [theme,background,text] of [
  ['light','rgb(255, 255, 255)','rgb(17, 24, 39)'],
  ['dark','rgb(17, 24, 39)','rgb(249, 250, 251)'],
 ]) {
  await productPage.evaluate(theme=>{document.documentElement.dataset.theme=theme;document.documentElement.style.colorScheme=theme;},theme);
  for(const control of await controls.all()) {
   assert.deepEqual(await control.evaluate(el=>{const s=getComputedStyle(el);return [s.colorScheme,s.backgroundColor,s.color];}),[theme,background,text],`Product controls follow ${theme} theme at ${width}px`);
  }
 }
 const description=productPage.getByPlaceholder('Description that customers will see on proposals');
 await description.fill('A full product description. '.repeat(20));
 assert.equal(await description.getAttribute('rows'),'5');
 await productPage.getByRole('navigation',{name:'Product editor sections'}).getByRole('button',{name:'Overview',exact:true}).click();
 await productPage.getByRole('button',{name:'New',exact:true}).first().click();
 await productPage.getByPlaceholder('Enter manufacturer name').fill('New manufacturer');
 assert.ok(await productPage.getByRole('dialog',{name:'New Product',exact:true}).evaluate(el=>el.scrollWidth<=el.clientWidth),'Add product dialog fits '+width);
 assert.ok(await productPage.locator('.product-form-controls .overflow-y-auto').first().evaluate(el=>el.scrollWidth<=el.clientWidth),'Add product content fits '+width);
 const saveRect=await productPage.getByRole('button',{name:'Save Product',exact:true}).boundingBox();
 assert.ok(saveRect.y+saveRect.height<=height,'Save stays visible while editing description');
 await productPage.getByRole('button',{name:'Close product form',exact:true}).click();
 assert.equal(await productPage.title(),'Product form closed');
}
// Exercise the real editor against a mocked extraction endpoint using a test session.
await productContext.route('**/rest/v1/profiles?**', route => route.fulfill({
  json: { id: 'fixture-user', organization_id: 'fixture-dealer', role: 'employee', is_active: true },
}));
await productContext.addInitScript(() => {
  localStorage.setItem('sb-security-test-auth-token', JSON.stringify({
    access_token: 'fixture-product-import-token',
    refresh_token: 'fixture-refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'fixture-user', aud: 'authenticated' },
  }));
});
let importResponse = { data: { manufacturer_model_number: 'AI-100', sales_description: 'Imported customer description', purchase_description: 'Imported technical description', cost: 400, list_price: 699 } };
let importStatus = 200;
await productContext.route('**/functions/v1/extract-product-from-url', async route => {
  assert.equal(route.request().postDataJSON().url, 'https://example.com/product');
  assert.equal(route.request().headers().authorization, 'Bearer fixture-product-import-token');
  await route.fulfill({status:importStatus,json:importResponse});
});
for (const [width,height] of [[390,844],[1366,768]]) {
  await productPage.setViewportSize({width,height});
  await productPage.goto('http://127.0.0.1:5173/tests/catalog/product-dialog.html?add-product');
  const assistant = productPage.getByRole('button',{name:'AI product assistant',exact:true});
  const url = productPage.getByRole('textbox',{name:'Product webpage URL'});
  const importButton = productPage.getByRole('button',{name:'Import with AI',exact:true});
  assert.equal(await assistant.getAttribute('aria-expanded'),'false');
  assert.equal(await assistant.innerText(),'','Assistant uses an icon only');
  assert.equal(await url.count(),0,'URL input starts hidden');
  await assistant.click();
  await url.waitFor();
  assert.equal(await assistant.getAttribute('aria-expanded'),'true');
  assert.ok(await importButton.isDisabled());
  await url.fill('https://example.com/product');
  await importButton.click();
  await url.waitFor({state:'hidden'});
  assert.equal(await assistant.getAttribute('aria-expanded'),'false','Assistant collapses after import');
  await productPage.waitForFunction(()=>document.querySelector('input[placeholder="Enter model number"]')?.value==='AI-100');
  const photo = productPage.getByRole('button', { name: /Add photo/, exact: true });
  assert.equal(await photo.getAttribute('aria-expanded'), 'false');
  assert.ok((await photo.getAttribute('class')).includes('ring-amber-400'));
  await photo.click();
  const image = productPage.getByPlaceholder('Or paste image URL here');
  assert.ok((await image.getAttribute('class')).includes('ring-amber-400'));
  await image.fill('https://example.com/photo.jpg');
  assert.ok(!(await image.getAttribute('class')).includes('ring-amber-400'));
  const nav=productPage.getByRole('navigation',{name:'Product editor sections'});
  for (const title of ['Product information', 'Pricing', 'Inventory', 'Labor']) {
    assert.ok(await productPage.getByRole('heading', { name: title, exact: true }).isVisible());
  }
  const prices=await productPage.locator('input[type=number]').evaluateAll(inputs=>inputs.map(input=>Number(input.value)));
  assert.ok(prices.includes(400) && prices.includes(699),'Dealer cost and selling price are populated separately');
  await nav.getByRole('button',{name:/Details/}).click();
  assert.equal(await productPage.getByPlaceholder('Description that customers will see on proposals').inputValue(),'Imported customer description');
  await nav.getByRole('button',{name:/Overview/}).click();
  importStatus=500;
  importResponse={error:'Unauthorized'};
  await assistant.click();
  await url.fill('https://example.com/product');
  await importButton.click();
  await productPage.getByRole('alert').filter({hasText:'could not verify your session'}).waitFor();
  assert.equal(await assistant.getAttribute('aria-expanded'),'true','Assistant stays open on import failure');
  assert.equal(await productPage.getByPlaceholder('Enter model number').inputValue(),'AI-100','Failed import preserves product fields');
  importStatus=422;
  importResponse={code:'page_unavailable'};
  await importButton.click();
  await productPage.getByRole('alert').filter({hasText:'could not read this vendor page'}).waitFor();
  assert.equal(await productPage.getByPlaceholder('Enter model number').inputValue(),'AI-100');
  importStatus=200;
  importResponse={data:{}};
  await importButton.click();
  await productPage.getByRole('alert').filter({hasText:'Unable to read this webpage'}).waitFor();
  assert.equal(await productPage.getByPlaceholder('Enter model number').inputValue(),'AI-100');
  importResponse={data:{manufacturer_model_number:'AI-100',sales_description:'Imported customer description',purchase_description:'Imported technical description',cost:400,list_price:699}};
}
await productContext.close();

const packageContext = await browser.newContext();
const packagePage = await packageContext.newPage();
const packageUrl = 'http://127.0.0.1:5173/tests/catalog/product-dialog.html?edit-package';
const wire = {id:'wire-fixture', manufacturer_model_number:'CAT6 fixture', our_price:0.38, cost:0.18};
const laborPhase = {id:'labor-fixture', name:'Trim', default_price:125};
const originalPackage = {id:'package-fixture', package_name:'Wire run fixture', package_price:63, is_active:true};
const originalLine = {
  product_id:wire.id, quantity:100, include_labor:true, product:wire,
  package_unit_price:0.38, package_labor_phase_id:laborPhase.id,
  package_labor_hours:0.2, package_labor_rate:125, package_labor_per_line:true,
};
let packageHeader;
let packageLine;
let saves;
let directWrites;
let failPackageRead;
await packageContext.route('https://security-test.supabase.co/**', async route => {
  const request = route.request();
  const {pathname} = new URL(request.url());
  if (pathname.endsWith('/rpc/save_product_package')) {
    const args = request.postDataJSON();
    saves.push(args);
    if (saves.length === 1) {
      return route.fulfill({status:409, json:{code:'23503', message:'Rejected package line'}});
    }
    packageHeader = {...packageHeader, ...args.p_package};
    packageLine = {...packageLine, ...args.p_items[0]};
    return route.fulfill({json:packageHeader.id});
  }
  if (pathname.endsWith('/product_packages') || pathname.endsWith('/product_package_items')) {
    if (request.method() !== 'GET') {
      directWrites.push(request.method());
      return route.fulfill({status:405, json:{message:'Package writes must use the RPC'}});
    }
    if (pathname.endsWith('/product_package_items') && failPackageRead) {
      failPackageRead = false;
      return route.fulfill({status:503, json:{message:'Package lines temporarily unavailable'}});
    }
    return route.fulfill({json:pathname.endsWith('/product_packages') ? packageHeader : [packageLine]});
  }
  if (pathname.endsWith('/products')) return route.fulfill({json:[wire]});
  if (pathname.endsWith('/labor_phases')) return route.fulfill({json:[laborPhase]});
  return route.fulfill({json:[]});
});

for (const [width,height] of [[390,844],[1366,768]]) {
  packageHeader = {...originalPackage};
  packageLine = {...originalLine};
  saves = [];
  directWrites = [];
  failPackageRead = true;
  await packagePage.setViewportSize({width,height});
  await packagePage.goto(packageUrl);

  const hours = packagePage.getByRole('textbox',{name:'Labor Hours:'});
  const save = packagePage.getByRole('button',{name:'Save Package',exact:true});
  await packagePage.getByRole('alert').filter({hasText:'Could not load the package'}).waitFor();
  assert.equal(await save.isEnabled(),false,'An incomplete edit cannot be saved');
  assert.equal(await hours.count(),0,'Partial package details are hidden');
  assert.deepEqual(saves,[]);
  await packagePage.getByRole('button',{name:'Retry package load'}).click();
  await hours.waitFor();
  assert.equal(await hours.inputValue(),'0.2','Retry restores the original line');
  assert.equal(await save.isEnabled(),true);
  await hours.fill('.33');
  assert.equal(await packagePage.getByRole('combobox',{name:'Apply labor'}).inputValue(),'line');
  await packagePage.getByText('$79.25',{exact:true}).first().waitFor();
  await save.click();
  await packagePage.getByText('Failed to save package',{exact:true}).waitFor();
  assert.equal(await hours.inputValue(),'0.33','Failed save keeps entered hours');
  assert.equal(saves.length,1);
  assert.equal(packageLine.package_labor_hours,0.2,'Rejected save leaves the stored fixture unchanged');

  await save.click();
  await packagePage.waitForFunction(() => document.title === 'Package saved');
  assert.equal(saves.length,2,'Each save attempt issues one RPC');
  assert.deepEqual(directWrites,[]);
  const [attempt] = saves;
  assert.deepEqual(saves[1],attempt,'Retry preserves the complete save request');
  assert.equal(attempt.p_package_id,'package-fixture');
  assert.equal(attempt.p_package.package_price,79.25);
  assert.deepEqual(attempt.p_items,[{
    product_id:wire.id, quantity:100, include_labor:true, package_unit_price:0.38,
    package_labor_phase_id:laborPhase.id, package_labor_hours:0.33,
    package_labor_per_line:true, package_labor_rate:125,
  }]);

  await packagePage.reload();
  await hours.waitFor();
  assert.equal(await hours.inputValue(),'0.33','Saved fractional hours reload from the package');
  await packagePage.getByText('$79.25',{exact:true}).first().waitFor();
}
await packageContext.close();

} finally { await browser.close(); server.kill(); }
console.log('Product detail and form checks passed at phone, tablet and desktop widths.');
