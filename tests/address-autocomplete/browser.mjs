import {build} from 'esbuild';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const bundle=async platformKey=>build({stdin:{contents:`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {AddressAutocomplete} from './src/components/Shared/AddressAutocomplete';
function App(){const [address,setAddress]=useState('');const [city,setCity]=useState('');
return <><AddressAutocomplete value={address} onChange={(a,c)=>{setAddress(a);if(c)setCity(c.city||'')}}/><input aria-label="City" value={city} onChange={e=>setCity(e.target.value)}/><button onClick={()=>setAddress('Other property')}>Switch</button><button onClick={()=>window.saved={address,city}}>Save</button></>}
createRoot(document.getElementById('root')).render(<App/>);
`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',jsx:'automatic',define:{'import.meta.env.VITE_GOOGLE_MAPS_BROWSER_KEY':JSON.stringify(platformKey)},plugins:[{name:'mock',setup(b){b.onResolve({filter:/\\/lib\\/supabase$/},()=>({path:'mock',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:"export const supabase={from:()=>{window.dealerKeyReads=(window.dealerKeyReads||0)+1;return {select:()=>({maybeSingle:async()=>({data:window.google?{google_maps_api_key:'test'}:null,error:null})})}}}"}));}}]});
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
try{
 for(const {enabled,platformKey} of [{enabled:false,platformKey:''},{enabled:true,platformKey:''},{enabled:true,platformKey:'platform-test'},{enabled:false,platformKey:'platform-test'}]){
 const result=await bundle(platformKey);
 const page=await browser.newPage();
 await page.route('https://maps.googleapis.com/**',route=>route.abort());
 await page.setContent('<div id="root"></div>');
 if(enabled)await page.evaluate(()=>{window.google={maps:{places:{Autocomplete:class{constructor(input){window.addressNode=input;window.googleReady=true;}addListener(_,fn){window.selectAddress=fn;return {remove(){}}}getPlace(){return {address_components:[{long_name:'123',types:['street_number']},{long_name:'Main St',types:['route']},{long_name:'Topeka',types:['locality']}]}}}}}}});
 await page.addScriptTag({content:result.outputFiles[0].text});
 const input=page.getByPlaceholder('Enter address');
 await input.fill('Unlisted new construction');
 if(enabled){await page.waitForFunction(()=>window.googleReady);assert.equal(await input.inputValue(),'Unlisted new construction');await page.evaluate(()=>window.selectAddress());assert.equal(await input.inputValue(),'123 Main St');assert.equal(await page.getByLabel('City').inputValue(),'Topeka');}
 await input.fill('Manual override');
 await page.getByRole('button',{name:'Save'}).click();
 assert.equal(await page.evaluate(()=>window.saved.address),'Manual override');
 await page.getByRole('button',{name:'Switch'}).click();
 assert.equal(await input.inputValue(),'Other property');
 if(platformKey)assert.equal(await page.evaluate(()=>window.dealerKeyReads||0),0,'Platform key must bypass dealer settings');
 await page.close();
 }
}finally{await browser.close()}
console.log('Address autocomplete and manual fallback passed');
