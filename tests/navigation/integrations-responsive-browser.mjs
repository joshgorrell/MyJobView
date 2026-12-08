import { build } from 'esbuild';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const directory=await mkdtemp(join(tmpdir(),'mjv-integrations-'));
const fixture=`export const useAuth=()=>({profile:{organization_id:'org',role:'admin',is_active:true}});export const supabase={from(table){const q=new Proxy({},{get(_,key){if(key==='then')return(a,b)=>Promise.resolve({data:table==='company_settings'?{has_openai_api_key:true,from_email:'support@example.com',google_maps_api_key:'configured',has_twilio_auth_token:true,twilio_account_sid:'configured',twilio_phone_number:'configured'}:table==='organizations'?{id:'org',payment_processor:'quickbooks'}:{is_connected:true,payments_enabled:true},error:null}).then(a,b);return()=>q;}});return q;},functions:{invoke:async name=>{
  if(!name.startsWith('mjv-pay-connect-status?'))return {data:{connections:[{status:'connected'}]},error:null};
  const action=new URLSearchParams(name.split('?')[1]).get('action');
  if(action==='pricing')return {data:{pricing:{card_basis_points:290,card_fixed_cents:30,ach_basis_points:80,ach_fixed_cents:0,ach_cap_cents:500,effective_at:'2026-01-01T00:00:00Z'},applied:false},error:null};
  if(action==='health')return {data:{active_authorizations:0,payment_attempts_needing_review:0,expiration:{},failures:{},card_updates:{}},error:null};
  if(action==='dispute_activity')return {data:{affected_payments:0},error:null};
  window.mjvPayActions??=[];
  window.mjvPayActions.push(action);
  if(action==='start_onboarding'||action==='refresh')return {data:{url:'https://connect.stripe.com/setup/'+action},error:null};
  if(action==='activate')sessionStorage.setItem('fixture-activated','true');
  if(action==='deactivate')sessionStorage.removeItem('fixture-activated');
  const verification=sessionStorage.getItem('fixture-verification');
  if(verification)return {data:{connected:true,details_submitted:true,
    verification_pending:true,requirements_due:verification==='action'},error:null};
  const ready=sessionStorage.getItem('fixture-ready')==='true';
  return {data:ready
    ?{connected:true,ready:true,details_submitted:true,payouts_enabled:true,card_active:true,ach_active:true,charges_enabled:true,activated:sessionStorage.getItem('fixture-activated')==='true'}
    :{connected:false},error:null};
}},rpc:async name=>({data:name==='get_assist_setup'?{windows_download_ready:true,enabled:false}:{activeConnections:1},error:null})};`;
const source=`import React from 'react';import {createRoot} from 'react-dom/client';import {IntegrationsSettings} from './src/components/Admin/IntegrationsSettings';createRoot(document.getElementById('root')).render(<main className="theme-workspace p-3 sm:p-6"><IntegrationsSettings/></main>);`;
const server=createServer(async(req,res)=>{
 if(req.url==='/mjv-pay-logo.webp'){
  res.setHeader('Content-Type','image/webp');
  res.end(await readFile('public/mjv-pay-logo.webp'));
  return;
 }
 const file=req.url.startsWith('/app.js')?'app.js':req.url.startsWith('/style.css')?'style.css':'index.html';res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(await readFile(join(directory,file)));});
let browser;
try {
 await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',define:{'import.meta.env.VITE_WEBSITE_WIDGET_ACTIVATION':'"false"'},outfile:join(directory,'app.js'),plugins:[{name:'fixtures',setup(b){b.onResolve({filter:/lib\/supabase$|contexts\/AuthContext$/},()=>({path:'fixture',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:fixture}));b.onResolve({filter:/\/(QuickBooksSettings|RingCentralSettings|TechsafeSettings|AssistSettings|TextMessagingSettings|SmsTemplateDrafts)$/},args=>({path:args.path.split('/').at(-1),namespace:'empty'}));b.onLoad({filter:/.*/,namespace:'empty'},args=>({contents:`export const ${args.path}=()=>null;`}));}}]});
 const css=(await readdir('dist/assets')).find(p=>p.startsWith('index-')&&p.endsWith('.css'));
 await writeFile(join(directory,'style.css'),await readFile('dist/assets/'+css));
 await writeFile(join(directory,'index.html'),'<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
 const page=await browser.newPage({hasTouch:true});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 for(const [width,height] of [[320,640],[375,667],[390,844],[430,932],[844,390],[768,1024],[820,1180],[1024,768],[1194,834],[1366,1024],[1440,900]]){
  await page.setViewportSize({width,height});await page.goto('http://127.0.0.1:'+server.address().port+'/?integration=openai');
  const nav=page.getByRole('navigation',{name:'Third-party integrations'});await nav.getByRole('button',{name:/ChatGPT/}).waitFor();
  await page.waitForFunction(()=>document.querySelector('nav [aria-current="page"]')?.getBoundingClientRect().right<=innerWidth+1);
  assert.equal(await page.evaluate(()=>document.querySelector('main').scrollWidth>document.querySelector('main').clientWidth),false,`${width}: content overflow`);
  assert.equal(await nav.evaluate(el=>getComputedStyle(el).overflowX),'auto');
  const selected=await nav.locator('[aria-current="page"]').boundingBox();const bounds=await nav.boundingBox();assert.ok(selected.x>=bounds.x-1&&selected.x+selected.width<=bounds.x+bounds.width+1,`${width}: deep-linked tab visible`);
  await nav.getByRole('button',{name:'Assist',exact:true}).click();assert.equal(await nav.getByRole('button',{name:'Assist',exact:true}).getAttribute('aria-current'),'page');
  await nav.getByRole('button',{name:/Payment Processor/}).click();
  const mjvPay=page.getByRole('region',{name:'MJV Pay'});
  await mjvPay.getByRole('button',{name:'Start Stripe setup'}).waitFor();
  await page.waitForFunction(()=>document.querySelector('img[alt="MJV Pay"]')?.naturalWidth>0);
  assert.equal(await mjvPay.getByRole('button',{name:'Activate sandbox'}).count(),0);
  assert.equal(await mjvPay.getByRole('radio',{name:/Use MJVPay for live payments/}).isDisabled(),true);
  assert.equal(await page.getByText('Use Stripe for payments').isVisible(),false);
  await page.getByText('Other payment options',{exact:true}).click();
  await page.getByText('Use Stripe for payments').waitFor();
  assert.equal(await page.evaluate(()=>document.querySelector('main').scrollWidth>document.querySelector('main').clientWidth),false,`${width}: payment cards overflow`);
  console.log(`${width}x${height}: contained integration panels, scrollable tabs and deep links pass`);
 }
 await page.route('https://connect.stripe.com/setup/**',route=>route.abort());
 const base='http://127.0.0.1:'+server.address().port+'/?integration=payment_processor';
 const mjvPay=page.getByRole('region',{name:'MJV Pay'});
 const startRequest=page.waitForRequest('https://connect.stripe.com/setup/start_onboarding');
 await mjvPay.getByRole('button',{name:'Start Stripe setup'}).click();
 await startRequest;
 const refreshRequest=page.waitForRequest('https://connect.stripe.com/setup/refresh');
 await page.goto(base+'&mjvPay=refresh');
 await refreshRequest;
 await page.goto(base);
 await page.evaluate(()=>sessionStorage.setItem('fixture-ready','true'));
 await page.goto(base.replace('payment_processor','quickbooks')+'&mjvPay=return');
 await mjvPay.getByText('Stripe account status updated.').waitFor();
 assert.equal(new URL(page.url()).searchParams.has('mjvPay'),false);
 assert.equal(new URL(page.url()).searchParams.get('integration'),'payment_processor');
 await mjvPay.getByText('Estimated card fee: $3.20 · ACH: $0.80',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.mjvPayActions),['status']);
 await mjvPay.getByRole('button',{name:'Activate sandbox'}).click();
 await mjvPay.getByText('Sandbox active',{exact:true}).waitFor();
 const setupChecks=mjvPay.locator('dt svg.lucide-check[aria-hidden="true"]');
 assert.equal(await setupChecks.count(),4);
 const processors=page.getByRole('group',{name:'Invoice payment processor'});
 assert.equal(await processors.getByText('Use Stripe for payments').isVisible(),false);
 await processors.getByText('Other payment options',{exact:true}).click();
 assert.equal(await processors.locator('input[type="radio"]:checked').count(),1);
 await processors.getByText('QuickBooks',{exact:true}).click();
 assert.equal(await processors.getByRole('radio',{name:/QuickBooks/}).isChecked(),true);
 assert.equal(await processors.locator('input[type="radio"]:checked').count(),1);
 await processors.getByText('Stripe',{exact:true}).click();
 assert.equal(await processors.getByRole('radio',{name:/Stripe/}).isChecked(),true);
 assert.equal(await processors.getByRole('radio',{name:/QuickBooks/}).isChecked(),false);
 assert.equal(await processors.locator('input[type="radio"]:checked').count(),1);
 await mjvPay.getByRole('button',{name:'Deactivate sandbox'}).click();
 await mjvPay.getByText('Ready for sandbox activation').waitFor();
 const healthPanels=mjvPay.getByRole('region',{name:'Payment health'});
 assert.equal(await healthPanels.count(),1);
 const healthSummary=healthPanels.getByText('Payment health',{exact:true});
 const refreshHealth=healthPanels.getByRole('button',{name:'Refresh health'});
 assert.equal(await refreshHealth.isVisible(),false);
 await healthSummary.click();
 await refreshHealth.waitFor();
 await healthSummary.click();
 assert.equal(await refreshHealth.isVisible(),false);
 await mjvPay.getByRole('button',{name:'Refresh status'}).click();
 await page.waitForFunction(()=>window.mjvPayActions?.length===4 &&
  [...document.querySelectorAll('section[aria-label="MJV Pay"] button')].some(button=>button.textContent==='Refresh status'&&!button.disabled));
 assert.equal(await healthPanels.count(),1);
 assert.deepEqual(await page.evaluate(()=>window.mjvPayActions),['status','activate','deactivate','status']);
 await page.evaluate(()=>sessionStorage.setItem('fixture-verification','pending'));
 await mjvPay.getByRole('button',{name:'Refresh status'}).click();
 await mjvPay.getByText('Waiting for Stripe approval',{exact:true}).waitFor();
 assert.equal(await setupChecks.count(),0);
 assert.equal(await mjvPay.getByRole('button',{name:'Continue Stripe setup'}).count(),0);
 await page.evaluate(()=>sessionStorage.setItem('fixture-verification','action'));
 await mjvPay.getByRole('button',{name:'Refresh status'}).click();
 await mjvPay.getByText('Stripe needs more information',{exact:true}).waitFor();
 await mjvPay.getByRole('button',{name:'Continue Stripe setup'}).waitFor();
 assert.deepEqual(errors,[]);
} finally {await browser?.close();server.close();await rm(directory,{recursive:true,force:true});}
