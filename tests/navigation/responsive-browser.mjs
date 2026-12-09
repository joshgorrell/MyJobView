import { build } from 'esbuild';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { chromium, devices, webkit } from 'playwright';

const directory = await mkdtemp(join(tmpdir(), 'mjv-navigation-'));
const fixture = `
const profile={id:'employee',organization_id:'org',full_name:'Josh Example',role:'technician'};
export const useAuth=()=>({profile});
const department={id:'operations',name:'operations',display_name:'Operations',icon:'Menu'};
const modules=[{id:'flow',module_key:'feed',display_name:'Flow',icon:'Menu'},{id:'tasks',module_key:'tasks',display_name:'Assignments',icon:'Menu'}];
const departments={mainDepartments:[department],footerDepartments:[],getUserModules:()=>modules,starredModules:[modules[0]],loading:false,hasModuleAccess:()=>true};
export const useDepartments=()=>departments;
export const useToast=()=>({});
export const useAssistMenu=()=>true;
export const useTaskCount=()=>3;
export const useFishbowlCount=()=>0;
export const useNoContactCount=()=>0;
export const usePunchlistUnseenCount=()=>0;
export const useEmployeeTimePolicy=()=>({dailyClock:true});
export const getOrganizationTimezone=async()=> 'America/Chicago';
export const formatDateInTimezone=()=> '2026-10-09';
export const formatTimeInTimezone=()=> '8:00 AM';
export const createTimestampInTimezone=(date,time)=>date+'T'+time+':00Z';
window.actions=[];
const records=Array.from({length:10},(_,i)=>({id:'notice-'+i,type:i===0?'auto_clock_out':i===1?'service_request_created':'work_order_assignment',related_id:'wo-'+i,title:i===0?'Auto Clock-Out: Needs Approval':i===1?'New Service Request':'Work order assigned',body:'Technicians completed the installation. Follow up with the customer regarding remaining programming and additional equipment before returning to the project.',created_at:new Date(Date.now()-i*60000).toISOString(),is_read:i>1}));
export const supabase={from(table){const q=new Proxy({},{get(_,key){if(key==='then'){let data=table==='notifications'?records:table==='organizations'?{header_logo_url:'/logo.svg'}:table==='company_settings'?{}:table==='business_cards'?{}:table==='daily_clock_entries'?null:[];return(a,b)=>Promise.resolve({data,error:null}).then(a,b);}return()=>q;}});return q;},channel(){const q={on(){return q;},subscribe(){return q;},unsubscribe(){}};return q;},removeChannel(){}};
`;
const source = `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Header} from './src/components/Layout/Header';
import {PlatformFooter} from './src/components/Layout/PlatformFooter';
import {DepartmentSidebar} from './src/components/Layout/DepartmentSidebar';
import {isPhoneDevice} from './src/lib/phoneDevice';
document.documentElement.dataset.theme=new URLSearchParams(location.search).get('theme')||'dark';
const action=name=>()=>window.actions.push(name);
function Workspace() {
  const phone=isPhoneDevice(navigator.userAgent);
  const [menuOpen,setMenuOpen]=useState(false);
  const toggleMenu=()=>{action('sidebar')();setMenuOpen(open=>!open)};
  return <div className={phone?'theme-workspace flex h-[100dvh] flex-col overflow-hidden':'theme-workspace'}>
    <div style={{transform:'translateZ(0)'}}>
      <Header activeTab="feed" isAdmin={false} phone={phone} phoneNavigationOpen={menuOpen}
        onCreateContact={action('contact')} onCreateLead={action('lead')}
        onCreateServiceRequest={action('service')}
        onCreateSupportRequest={location.search.includes('restricted')?undefined:action('support')}
        onCreateTask={action('assignment')} onCreateProjectTime={action('project time')}
        onCreateJobMedia={action('media')} onOpenAIAssistant={action('ai')}
        onLeadClick={id=>window.actions.push(id)} onTabChange={tab=>window.actions.push(tab)}
        onMenuToggle={toggleMenu} />
    </div>
    {phone && <DepartmentSidebar phone activeModule="feed" onModuleChange={tab=>window.actions.push(tab)} isOpen={menuOpen} onToggle={toggleMenu} />}
    <main className="min-h-0 flex-1 overflow-auto"><div style={{height:2000}} aria-label="Existing workspace content" /></main>
    <PlatformFooter onTellUs={action('feedback')} onOpenPreferences={phone?action('preferences'):undefined} onSignOut={action('signout')} />
  </div>;
}
createRoot(document.getElementById('root')).render(<Workspace />);
`;
const server = createServer(async (req, res) => {
  const images={'/logo.svg':'el_logo_color_(2).png','/MJV_icon.PNG':'MJV_icon.PNG'};
  if (images[req.url]) {
    res.setHeader('Content-Type','image/png');
    res.end(await readFile(join('public',images[req.url])));
    return;
  }
  const file=req.url.startsWith('/app.js')?'app.js':req.url.startsWith('/style.css')?'style.css':'index.html';
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');
  res.end(await readFile(join(directory,file)));
});
let browser;
try {
  await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',outfile:join(directory,'app.js'),plugins:[{name:'fixtures',setup(b){
    b.onResolve({filter:/supabase$|contexts\/AuthContext$|contexts\/DepartmentContext$|hooks\/useEmployeeTimePolicy$|lib\/timezoneUtils$|\/Shared\/Toast$|hooks\/use(AssistMenu|TaskCount|FishbowlCount|NoContactCount|PunchlistUnseenCount)$/},()=>({path:'fixture',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:fixture,loader:'js',resolveDir:process.cwd()}));
    b.onResolve({filter:/TimeClockModal$|ManualJobTimeRequestModal$|RequestInternalTimeModal$|MyTimeView$|MyJobTimeView$|MyTimeOff$|TeamTimeOffPanel$|WorkOrderTimeControl$|AppointmentsCalendar$/},args=>({path:args.path.split('/').at(-1),namespace:'empty'}));
    b.onLoad({filter:/.*/,namespace:'empty'},args=>({contents:'export const '+args.path+'=()=>null;',loader:'js'}));
  }}]});
  const css=(await readdir('dist/assets')).find(p=>p.startsWith('index-')&&p.endsWith('.css'));
  await writeFile(join(directory,'style.css'),await readFile('dist/assets/'+css));
  await writeFile(join(directory,'index.html'),'<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="style.css"></head><body><div id="root"></div><script src="app.js"></script></body></html>');
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  browser=process.env.NAVIGATION_BROWSER==='webkit'
    ? await webkit.launch()
    : await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']});
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const url='http://127.0.0.1:'+server.address().port;
  for(const theme of ['dark','light','mjv']) for(const [width,height] of [[320,640],[375,667],[390,760],[430,932],[667,375],[768,900],[1024,768],[1440,900]]){
    await page.setViewportSize({width,height});await page.goto(url+'?theme='+theme);await page.waitForFunction(()=>document.querySelector('img')?.complete);
    const buttons=await page.locator('header button').evaluateAll(els=>els.map(el=>el.getBoundingClientRect().toJSON()).filter(r=>r.width&&r.height));
    for(const [i,a] of buttons.entries()){
      assert.ok(a.x>=0&&a.right<=width,`${theme} ${width}: header containment`);
      for(const b of buttons.slice(i+1)) assert.ok(a.right<=b.x+.5||b.right<=a.x+.5||a.bottom<=b.y||b.bottom<=a.y,`${theme} ${width}: header buttons overlap`);
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    if(width<768){await page.getByRole('button',{name:'Open menu',exact:true}).click();await page.getByRole('button',{name:'Browse departments',exact:true}).click();assert.ok(await page.evaluate(()=>window.actions.includes('sidebar')));}

    const bell=page.getByRole('button',{name:'Notifications',exact:true}).filter({visible:true});await bell.click();
    const dialog=page.getByRole('dialog',{name:'Notifications'});await dialog.waitFor();
    await page.getByRole('button',{name:'Expand notification'}).first().waitFor();
    const rect=await dialog.boundingBox();assert.ok(rect.x>=0&&rect.x+rect.width<=width&&rect.y>=56&&rect.y+rect.height<=height,`${theme} ${width}: panel containment ${JSON.stringify(rect)}`);
    assert.equal(await dialog.evaluate(el=>el.parentElement===document.body),true);
    await page.keyboard.press('Shift+Tab');assert.equal(await dialog.locator('button').last().evaluate(el=>document.activeElement===el),true);
    await page.keyboard.press('Tab');assert.equal(await page.getByRole('button',{name:'Close notifications'}).evaluate(el=>document.activeElement===el),true);
    const colors=await dialog.evaluate(el=>[getComputedStyle(el).color,getComputedStyle(el).backgroundColor]);assert.notEqual(colors[0],colors[1]);

    assert.ok(await page.locator('.notification-list').evaluate(el=>el.scrollHeight>el.clientHeight),`${width}: internally scrollable`);
    await page.getByRole('button',{name:'Expand notification'}).first().click();
    assert.equal(await page.getByRole('button',{name:'Collapse notification'}).first().getAttribute('aria-expanded'),'true');
    await page.keyboard.press('Escape');assert.equal(await dialog.count(),0);assert.equal(await bell.evaluate(el=>document.activeElement===el),true);
    assert.equal(await page.evaluate(()=>document.body.style.overflow),'');
    await bell.click();await page.getByRole('button',{name:/Auto Clock-Out: Needs Approval/}).click();await page.waitForFunction(()=>window.actions.includes('daily_clock'));assert.equal(await dialog.count(),0);
    await bell.click();await page.getByRole('button',{name:'Close notifications'}).click();assert.equal(await dialog.count(),0);
    if(process.env.NAVIGATION_SCREENSHOT_DIR&&theme==='dark'&&width===390){await bell.click();await page.screenshot({path:join(process.env.NAVIGATION_SCREENSHOT_DIR,'mobile-navigation.png')});await page.keyboard.press('Escape');}
    console.log(theme+' '+width+'x'+height+': header spacing, panel containment, scroll, expand, close and navigation pass');
  }
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({width,height:900});
    await page.goto(url);
    const openCreate = () => page.getByRole('button', {name: width < 768 ? 'Open menu' : 'Create', exact: true}).click();
    for (const [label, action] of [['Service Request','service'],['Support Request','support'],['New Assignment','assignment']]) {
      await openCreate();
      await page.getByRole('button',{name:new RegExp('^'+label+' ')}).click();
      assert.equal(await page.evaluate(()=>window.actions.at(-1)), action);
    }
    await page.goto(url+'?restricted');
    await openCreate();
    assert.equal(await page.getByRole('button',{name:/^Support Request /}).count(), 0);
    await page.goto(url);
    await page.getByRole('button',{name:'Notifications',exact:true}).filter({visible:true}).click();
    await page.getByRole('button',{name:/New Service Request/}).click();
    await page.waitForURL('**/service-requests?serviceRequestId=wo-1');
  }
  const layouts = [
    ['small iPhone', devices['iPhone SE'], {width:320,height:568}, true],
    ['iPhone', devices['iPhone 13'], {width:390,height:844}, true],
    ['large iPhone', devices['iPhone 13 Pro Max'], {width:428,height:926}, true],
    ['Android phone', devices['Pixel 7'], {width:393,height:851}, true],
    ['iPad', devices['iPad (gen 7)'], {width:768,height:1024}, false],
    ['Android tablet', {...devices['Pixel 7'],userAgent:'Mozilla/5.0 (Linux; Android 14; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'}, {width:800,height:1280}, false],
  ];
  for (const [name, device, portrait, phone] of layouts) {
    const surface = await browser.newPage(device);
    surface.on('pageerror', error => errors.push(error.message));
    for (const size of [portrait,{width:portrait.height,height:portrait.width}]) {
      await surface.setViewportSize(size);
      await surface.goto(url);
      const quick = surface.getByRole('button',{name:'Quick Actions',exact:true});
      const avatar = surface.getByRole('button',{name:'Open profile and preferences'}).filter({visible:true});
      if (!phone) {
        assert.equal(await quick.count(),0);
        await surface.getByRole('button',{name:'Create',exact:true}).waitFor();
        assert.equal(await avatar.evaluate(el=>!!el.closest('header')),true);
        continue;
      }

      const avatarBox = await avatar.boundingBox();
      assert.ok(Math.abs(avatarBox.x+avatarBox.width/2-size.width/2) <= 1, name+' centered avatar');
      assert.ok(avatarBox.y+avatarBox.height <= size.height);
      assert.equal(await avatar.evaluate(el=>!!el.closest('footer')),true);
      assert.equal(await surface.locator('header').getByRole('button',{name:'Open profile and preferences'}).count(),0);
      await surface.getByRole('button',{name:'Open Time Clock',exact:true}).waitFor();
      await surface.getByRole('button',{name:'Notifications',exact:true}).waitFor();
      await avatar.click();
      assert.equal(await surface.evaluate(()=>sessionStorage.getItem('mjv-preferences-tab')),'business-card');

      await surface.getByRole('button',{name:'Open menu',exact:true}).click();
      const navigation = surface.getByRole('dialog',{name:'Departments and pages'});
      await navigation.waitFor();
      await navigation.getByRole('region',{name:'Favorites'}).getByRole('button',{name:'Flow'}).waitFor();
      await navigation.getByRole('textbox',{name:'Search menu pages'}).fill('assignment');
      await navigation.getByRole('button',{name:/Assignments.*3/}).click();
      assert.equal(await navigation.count(),0);
      assert.equal(await surface.evaluate(()=>window.actions.includes('tasks')),true);

      for (const [label, action] of [['New Contact','contact'],['New Lead','lead'],['Service Request','service'],
        ['Support Request','support'],['New Assignment','assignment'],['Add Project Time','project time'],
        ['New Job Pic','media'],['AI Assistant','ai']]) {
        await quick.click();
        const menu = surface.getByRole('group',{name:'Quick Actions'});
        const bounds = await menu.boundingBox();
        assert.ok(bounds.x>=0&&bounds.x+bounds.width<=size.width&&bounds.y+bounds.height<=size.height, name+' dropdown bounds');
        await menu.getByRole('button',{name:label,exact:true}).click();
        assert.equal(await surface.evaluate(()=>window.actions.at(-1)),action);
        assert.equal(await menu.count(),0);
      }
      await quick.click();
      if (process.env.NAVIGATION_SCREENSHOT_DIR && name==='iPhone' && size===portrait) {
        await surface.screenshot({path:join(process.env.NAVIGATION_SCREENSHOT_DIR,'phone-quick-actions.png')});
      }
      await surface.locator('main').click({position:{x:20,y:20}});
      assert.equal(await quick.getAttribute('aria-expanded'),'false');
      await quick.click();
      await surface.keyboard.press('Escape');
      assert.equal(await quick.getAttribute('aria-expanded'),'false');
      await surface.goto(url+'?restricted');
      await quick.click();
      assert.equal(await surface.getByRole('button',{name:'Support Request',exact:true}).count(),0);
      assert.equal(await surface.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    }
    await surface.close();
    console.log(name+': portrait and landscape navigation pass');
  }
  assert.deepEqual(errors,[]);
} finally {await browser?.close();server.close();await rm(directory,{recursive:true,force:true});}
