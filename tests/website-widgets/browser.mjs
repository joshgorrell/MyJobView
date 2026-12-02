import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium,webkit} from 'playwright';
const engine=process.env.WIDGET_BROWSER??'chromium';
assert.ok(['chromium','webkit'].includes(engine));
const browser=await ({chromium,webkit})[engine].launch({headless:true});
const kinds=['sales-lead','service','feedback','chat','portal','analytics'];
const ids=Object.fromEntries(kinds.map((k,i)=>[k,'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0')]));
try{
 for(const [width,height] of [[320,568],[375,667],[390,844],[430,932],[768,1024],[834,1194],[1194,834],[1280,900],[1920,1080]]){
 const page=await browser.newPage({viewport:{width,height}});
 const submissions=[];let failService=true,disabled=false;
 await page.addInitScript(()=>{window.turnstile={render(_container,options){queueMicrotask(()=>options.callback('synthetic-proof'));return 'test-widget';},remove(){}};});
 let views=0;const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://assets.example/website-widgets/**',async route=>{
 const file=new URL(route.request().url()).pathname.split('/').pop();
 return route.fulfill({contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:await readFile(new URL('../../public/website-widgets/'+file,import.meta.url),'utf8')});
 });
 await page.route('https://dealer.example/**',async route=>{
 const u=new URL(route.request().url());
 if(u.pathname.startsWith('/website-widgets/')){
 const file=u.pathname.split('/').pop();
 return route.fulfill({contentType:'application/javascript',body:await readFile(new URL('../../public/website-widgets/'+file,import.meta.url),'utf8')});
 }
 const selected=u.pathname==='/combined'?kinds:[u.pathname.slice(1)];
 return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><main>'+selected.map(k=>'<script async src="https://assets.example/website-widgets/'+k+'.js" data-widget="'+ids[k]+'" data-config="https://api.example/functions/v1/website-widget-config"></script>').join('')+'</main>'});
 });
 await page.route('https://api.example/**',async route=>{
 const u=new URL(route.request().url());const kind=u.searchParams.get('kind');
 if(u.pathname.includes('/submit-website-')){const headers={'Access-Control-Allow-Origin':'https://dealer.example','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type'};if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});submissions.push(route.request().postDataJSON());if(u.pathname.endsWith('-service')&&failService){failService=false;return route.fulfill({status:503,headers,body:'{}'});}return route.fulfill({status:200,headers,body:'{}'});}
 if(u.pathname.endsWith('/website-analytics')){views++;return route.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'https://dealer.example'},body:'{}'});}
 if(disabled)return route.fulfill({status:404,headers:{'Access-Control-Allow-Origin':'https://dealer.example'},body:'{}'});
 return route.fulfill({json:{kind,branding:{name:'Test Dealer',color:'#2563eb'},turnstileSiteKey:'test',portalUrl:'https://portal.example/login',interests:['Audio'],businessHours:true},headers:{'Access-Control-Allow-Origin':'https://dealer.example'}});
 });
 for(const kind of [...kinds,'combined']){
 await page.goto('https://dealer.example/'+kind);
 if(kind==='analytics'){await page.waitForFunction(()=>document.readyState==='complete');await page.waitForTimeout(300);continue;}
 const expected=kind==='combined'?5:1;
 await page.waitForFunction(n=>Array.from(document.querySelectorAll('main>div')).filter(x=>x.shadowRoot).length===n,expected);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`horizontal overflow ${kind} at ${width}x${height}`);
 const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll('main>div')).flatMap(host=>Array.from(host.shadowRoot?.querySelectorAll('form,input:not([type=checkbox]),select,textarea,button,a')??[]).filter(el=>{const rect=el.getBoundingClientRect(),bounds=host.getBoundingClientRect();return rect.width>0&&(rect.left<bounds.left-1||rect.right>bounds.right+1);}).map(el=>el.tagName)));
 assert.deepEqual(overflow,[],`widget control overflow ${kind} at ${width}x${height}`);
 }
 await page.goto('https://dealer.example/service');
 const form=page.locator('main>div').locator('form');
 for(const [name,value] of Object.entries({name:'Test Visitor',email:'test@example.com',phone:'7855550100',address:'123 Test',city:'Topeka',state:'KS',zip:'66601',description:'Synthetic request'}))await form.locator('[name="'+name+'"]').fill(value);
 await form.locator('[name=consent]').check();
 await form.getByRole('button',{name:'Submit service request'}).click();
 await form.getByRole('status').filter({hasText:'Please try again'}).waitFor();
 await form.getByRole('button',{name:'Submit service request'}).click();
 await form.getByRole('status').filter({hasText:'Request received'}).waitFor();
 assert.equal(submissions[0].requestId,submissions[1].requestId);
 assert.equal(submissions[1].consent,true);assert.equal(submissions[1].botToken,'synthetic-proof');
 await page.goto('https://dealer.example/feedback');
 await form.locator('[name=rating]').selectOption('needs_attention');
 await form.locator('[name=comment]').fill('Synthetic feedback');
 await form.getByRole('button',{name:'Send feedback'}).click();
 await form.getByRole('status').filter({hasText:'Thank you'}).waitFor();
 assert.equal(submissions[2].rating,'needs_attention');
 await page.goto('https://dealer.example/sales-lead');
 for(const [name,value] of Object.entries({name:'Test Prospect',email:'prospect@example.com',phone:'7855550101',zip:'66601',timeline:'Next month',budget:'5000',description:'Synthetic consultation'}))await form.locator('[name="'+name+'"]').fill(value);
 await form.locator('[name=projectType]').selectOption('commercial');
 await form.locator('[name=consent]').check();
 await form.getByRole('button',{name:'Request consultation'}).click();
 await form.getByRole('status').filter({hasText:'Please select between 1 and 12 services'}).waitFor();
 assert.equal(submissions.length,3);
 await form.locator('[name=interestChoice][value=Audio]').check();
 await form.getByRole('button',{name:'Request consultation'}).click();
 await form.getByRole('status').filter({hasText:'Your inquiry has been received'}).waitFor();
 assert.equal(submissions.length,4);
 assert.deepEqual(submissions[3].interests,['Audio']);
 assert.equal(submissions[3].projectType,'commercial');
 assert.equal(submissions[3].consent,true);
 assert.equal(submissions[3].botToken,'synthetic-proof');
 assert.equal(await form.getByRole('button',{name:'Request consultation'}).isDisabled(),true);
 assert.equal(views,2);
 await page.goto('https://dealer.example/portal');
 const portal=page.getByRole('link',{name:'Customer portal'});
 await portal.waitFor();assert.equal(await portal.getAttribute('href'),'https://portal.example/login');
 disabled=true;
 const response=page.waitForResponse(r=>r.url().includes('website-widget-config')&&r.status()===404);
 await page.goto('https://dealer.example/sales-lead');await response;
 await page.waitForTimeout(300);
 assert.equal(await page.locator('main>div').count(),0);
 assert.deepEqual(errors,[]);
 await page.close();
 }
}finally{await browser.close();}
console.log(`Standalone and combined widget browser smoke tests passed (${engine})`);
