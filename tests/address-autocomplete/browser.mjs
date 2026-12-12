import {build} from 'esbuild';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const bundle=async platformKey=>build({stdin:{contents:`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {AddressAutocomplete} from './src/components/Shared/AddressAutocomplete';
function App(){const [address,setAddress]=useState('');const [parts,setParts]=useState({city:'',state:'',zip:''});const [full,setFull]=useState(false);
return <><AddressAutocomplete id="street" value={address} fullAddress={full} mapAddress={full?{}:parts} onChange={(a,c)=>{setAddress(a);if(c)setParts({city:c.city||'',state:c.state||'',zip:c.zip||''})}}/><input aria-label="City" value={parts.city} onChange={e=>setParts(p=>({...p,city:e.target.value}))}/><input aria-label="State" value={parts.state} readOnly/><input aria-label="ZIP" value={parts.zip} readOnly/><button onClick={()=>setAddress('Other property')}>Switch</button><button aria-pressed={full} onClick={()=>setFull(true)}>Full address</button><button onClick={()=>window.saved={address,...parts}}>Save</button></>}
createRoot(document.getElementById('root')).render(<App/>);
`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',jsx:'automatic',define:{'import.meta.env.VITE_GOOGLE_MAPS_BROWSER_KEY':JSON.stringify(platformKey)},plugins:[{name:'mock',setup(b){b.onResolve({filter:/supabase$/},()=>({path:'mock',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:"export const supabase={from:()=>{window.dealerKeyReads=(window.dealerKeyReads||0)+1;return {select:()=>({maybeSingle:async()=>({data:window.google?{google_maps_api_key:'test'}:null,error:null})})}}}"}));}}]});
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
try{
 // Google appends its predictions to body with z-index 1000; the address
 // correction overlay sits at 10000. The app stylesheet must raise predictions.
 const layerPage=await browser.newPage();
 await layerPage.setContent('<div style="position:fixed;inset:0;z-index:10000;background:black"></div><div class="pac-container" style="position:absolute;z-index:1000;top:20px;left:20px;width:200px;height:80px;background:white">Google prediction</div>');
 await layerPage.addStyleTag({content:readFileSync('src/index.css','utf8')});
 assert.equal(await layerPage.evaluate(()=>document.elementFromPoint(40,40)?.className),'pac-container','Google predictions must be clickable above address correction overlay');
 await layerPage.close();
 for(const {enabled,platformKey} of [{enabled:false,platformKey:''},{enabled:true,platformKey:''},{enabled:true,platformKey:'platform-test'},{enabled:false,platformKey:'platform-test'}]){
 const result=await bundle(platformKey);
 const page=await browser.newPage({viewport:{width:375,height:812}});
 await page.route('https://maps.googleapis.com/**',route=>route.abort());
 await page.setContent('<div id="root"></div>');
 if(enabled)await page.evaluate(()=>{window.google={maps:{places:{Autocomplete:class{constructor(input){window.addressNode=input;window.googleReady=true;}addListener(_,fn){window.selectAddress=fn;return {remove(){}}}getPlace(){return {address_components:[{long_name:'123',types:['street_number']},{long_name:'Main St',types:['route']},{long_name:'1234',types:['postal_code_suffix']},{long_name:'66603',types:['postal_code']},{long_name:'Kansas',short_name:'KS',types:['administrative_area_level_1']},{long_name:'Topeka',types:['locality']}],formatted_address:'123 Main St, Topeka, KS 66603-1234, USA'}}}}}}});
 await page.addScriptTag({content:result.outputFiles[0].text});
 const input=page.getByPlaceholder('Enter address');
 assert.equal(await page.getByRole('link',{name:'Open address in Google Maps'}).count(),0);
 await input.fill('Unlisted new construction');
 const map=page.getByRole('link',{name:'Open address in Google Maps'});
 assert.equal(await map.getAttribute('target'),'_blank');
 assert.equal(await map.getAttribute('rel'),'noopener noreferrer');
 if(enabled){await page.waitForFunction(()=>window.googleReady);assert.equal(await input.inputValue(),'Unlisted new construction');await page.evaluate(()=>window.selectAddress());assert.equal(await input.inputValue(),'123 Main St');assert.equal(await page.getByLabel('City').inputValue(),'Topeka');
   assert.equal(await page.getByLabel('State').inputValue(),'KS');assert.equal(await page.getByLabel('ZIP').inputValue(),'66603-1234');
   assert.equal(new URL(await map.getAttribute('href')).searchParams.get('query'),'123 Main St, Topeka, KS, 66603-1234');
   await page.getByRole('button',{name:'Full address'}).click();
   await page.waitForFunction(()=>document.querySelector('button[aria-pressed="true"]') !== null);
   await page.evaluate(()=>window.selectAddress());
   await page.waitForFunction(()=>document.getElementById('street').value==='123 Main St, Topeka, KS 66603-1234, USA');
   await page.waitForFunction(()=>new URL(document.querySelector('a[aria-label="Open address in Google Maps"]').href).searchParams.get('query')==='123 Main St, Topeka, KS 66603-1234, USA');
   assert.equal(await input.inputValue(),'123 Main St, Topeka, KS 66603-1234, USA');
   assert.equal(new URL(await map.getAttribute('href')).searchParams.get('query'),'123 Main St, Topeka, KS 66603-1234, USA');
 }
 await input.fill('Manual override');
 await page.getByRole('button',{name:'Save'}).click();
 assert.equal(await page.evaluate(()=>window.saved.address),'Manual override');
 await page.getByRole('button',{name:'Switch'}).click();
 assert.equal(await input.inputValue(),'Other property');
 if(platformKey)assert.equal(await page.evaluate(()=>window.dealerKeyReads||0),0,'Platform key must bypass dealer settings');
 await page.close();
 }
}finally{await browser.close()}
console.log('Address autocomplete, ZIP+4, full address selection, map links and manual fallback passed');
