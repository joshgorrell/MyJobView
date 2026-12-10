import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
function harness(path, imports={}, globals={}) {
  let cursor=0; const values=[], deps=[], effects=[];
  const react={useState(initial){const i=cursor++;if(!(i in values))values[i]=initial;return [values[i],v=>{values[i]=typeof v==='function'?v(values[i]):v}];},useRef(initial){const i=cursor++;return values[i] ||= {current:initial}},useEffect(fn,next){const i=cursor++;if(!deps[i]||next.some((v,j)=>v!==deps[i][j])){deps[i]=next;effects.push(fn)}}};
  const jsx=(type,props)=>({type,props});const module={exports:{}};
  const source=fs.readFileSync(path,'utf8').replaceAll('import.meta.env.VITE_SUPABASE_URL',"'https://fixture.example'").replaceAll('import.meta.env.VITE_SUPABASE_ANON_KEY',"'fixture'");
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,{module,exports:module.exports,URL,console:{error(){}},...globals,require(name){if(name==='react')return react;if(name==='react/jsx-runtime')return {jsx,jsxs:jsx,Fragment:'fragment'};if(name==='../../lib/feedback')return {notify(message){assert.ok(message != null,'Feedback must include a message');},requestConfirmation:async()=>true};if(name==='lucide-react')return new Proxy({},{get:(_,key)=>key});if(name in imports)return imports[name];throw Error(name)}});
  return {render(props,name){cursor=0;return module.exports[name](props)},async settle(props,name){for(const effect of effects.splice(0))effect();for(let i=0;i<10;i++)await new Promise(setImmediate);return this.render(props,name)}};
}
function nodes(tree){if(!tree||typeof tree!=='object')return [];if(Array.isArray(tree))return tree.flatMap(nodes);return [tree,...nodes(tree.props?.children)]}
function text(tree){if(Array.isArray(tree))return tree.map(text).join('');if(!tree||typeof tree!=='object')return tree==null?'':String(tree);return text(tree.props?.children)}
const identity=harness('src/components/BusinessCard/BusinessCardIdentity.tsx');
const props={fullName:'Josh Gorrell',title:'President',email:'josh@electroniclife.com',phone:'785-845-5100',linkedinUrl:'https://linkedin.com/in/josh',photoUrl:'photo',company:{company_name:'Electronic Life',website:'http:www.electroniclife.com'}};
let tree=identity.render(props,'BusinessCardIdentity');
assert.equal(nodes(tree).filter(n=>n.type==='a').length,4);
assert.equal(nodes(tree).find(n=>n.type==='a'&&text(n).includes('Website')).props.href,'https://www.electroniclife.com/');
assert.ok(nodes(tree).some(n=>n.type==='img'&&n.props.src==='/images/electronic-life-card-banner.webp'));
assert.ok(text(tree).includes('INNOVATE. INTEGRATE. INSPIRE.'));
for(const [company,banner] of [[{...props.company,business_card_banner_url:'https://example.com/custom.png'},'https://example.com/custom.png'],[{company_name:'Other Dealer',website:null},null],[{...props.company,business_card_banner_url:''},null]]){
 tree=identity.render({...props,company},'BusinessCardIdentity');
 const banners=nodes(tree).filter(n=>n.type==='img'&&n.props.alt==='');
 assert.equal(banners.length,banner?1:0);if(banner)assert.equal(banners[0].props.src,banner);
}
const personalBanner = 'https://example.com/personal.webp';
for (const shared of [false, true]) {
  tree = identity.render({
    ...props, bannerUrl: personalBanner,
    company: { ...props.company, business_card_use_shared_banner: shared, business_card_banner_url: 'https://example.com/josh.webp' },
  }, 'BusinessCardIdentity');
  assert.equal(nodes(tree).find(node => node.type === 'img' && node.props.alt === '').props.src,
    shared ? 'https://example.com/josh.webp' : personalBanner);
}
const calls=[];let fail=false;
const settings={company_name:'Electronic Life',company_logo_url:'logo',organization_id:'org-a',business_card_banner_url:'https://example.com/original.png'};
const records={company_settings:settings,organizations:{id:'org-a'},business_cards:{...props,id:'card',user_id:'owner',slug:'josh',full_name:'Josh Gorrell',is_active:true,email:props.email,phone:props.phone,title:props.title},company_offices:[]};
const supabase={from(table){let single=false;const query=new Proxy({},{get(_,key){if(key==='then')return done=>Promise.resolve({data:single?records[table]:Array.isArray(records[table])?records[table]:[records[table]],error:null}).then(done);if(['single','maybeSingle'].includes(key))return()=>{single=true;return query};return (...args)=>{calls.push({table,key,args});return query}}});return query;},rpc:async(name,args)=>{calls.push({name,args});return {data:name==='get_business_card_branding'?settings:null,error:fail?{message:'Failed'}:null}},auth:{getUser:async()=>({data:{user:{id:'admin-a'}},error:null})},storage:{from(bucket){return {upload:async(path,file,options)=>{calls.push({upload:path,bucket,options});return {error:null}},getPublicUrl:path=>({data:{publicUrl:'https://fixture.example/storage/v1/object/public/'+bucket+'/'+path}}),remove:async(paths)=>{calls.push({remove:paths});return {error:null}}}}}};
const identityMock={BusinessCardIdentity:'Identity',BusinessCardFooter:'Footer'};
const auth={useAuth:()=>({profile:{organization_id:'viewer-org'},user:{id:'admin-a'}})};
const page=harness('src/components/BusinessCard/BusinessCardPage.tsx',{'../../lib/supabase':{supabase},'../../contexts/AuthContext':auth,'./UserBusinessCardEditor':{UserBusinessCardEditor:'Editor'},'../../lib/businessCardLinks':{getBusinessCardUrl:()=>''},'./BusinessCardIdentity':identityMock});
page.render({slug:'josh'},'BusinessCardPage');tree=await page.settle({slug:'josh'},'BusinessCardPage');
assert.ok(calls.some(c=>c.name==='get_business_card_branding'&&c.args.p_slug==='josh'));
assert.ok(calls.some(c=>c.table==='company_offices'&&c.key==='eq'&&c.args[1]==='org-a'));
assert.ok(!calls.some(c=>c.table==='company_settings'));
assert.equal(text(nodes(tree).find(n=>n.type==='Identity').props.primaryAction),'Add to Contacts');
assert.doesNotMatch(text(tree),/QR Code|Copy Link|Share This Card/);
const admin=harness('src/components/Admin/CompanySettings.tsx',{'../../contexts/AuthContext':auth,'../Shared/AddressAutocomplete':{AddressAutocomplete:'Address'},'./BillingReminderDraftEditor':{BillingReminderDraftEditor:'Reminder'},'../CompanyDirectory/CompanyDirectorySetting':{CompanyDirectorySetting:'Directory'},'../../lib/supabase':{supabase},'../../lib/utils':{formatCurrency:v=>String(v)},'../../lib/timezoneUtils':{TIMEZONE_OPTIONS:[],clearTimezoneCache(){}},'../../lib/subdomainConfig':{validateSubdomain:()=>({valid:true})},'../ui/ConfirmModal':{default:'Confirm'},'../BusinessCard/BusinessCardIdentity':identityMock},{crypto:{randomUUID:()=> 'random-uuid'}});
admin.render({},'CompanySettings');tree=await admin.settle({},'CompanySettings');
async function upload(type='image/png',size=12){const input=nodes(tree).find(n=>n.type==='input'&&n.props.id==='business-card-artwork');await input.props.onChange({target:{files:[{type,size}],value:'test'}});tree=admin.render({},'CompanySettings');}
await upload();
assert.ok(calls.some(c=>c.upload==='admin-a/dealer-banner-random-uuid.png'&&c.bucket==='business-card-photos'));
assert.ok(calls.some(c=>c.name==='set_business_card_banner'&&c.args.p_url.includes('admin-a/dealer-banner')));
assert.equal(calls.filter(c=>c.remove).length,0,'Successful replacement must not delete previous saved artwork');
const saved=nodes(tree).find(n=>n.type==='Identity').props.company.business_card_banner_url;
fail=true;await upload();assert.equal(nodes(tree).find(n=>n.type==='Identity').props.company.business_card_banner_url,saved);assert.equal(calls.filter(c=>c.remove).length,1);assert.ok(text(tree).includes('previous artwork is unchanged'));
const count=calls.filter(c=>c.upload).length;await upload('image/svg+xml');await upload('image/png',6*1024*1024);assert.equal(calls.filter(c=>c.upload).length,count);
fail=false;await nodes(tree).find(n=>n.type==='button'&&text(n)==='Remove Artwork').props.onClick();tree=admin.render({},'CompanySettings');assert.equal(nodes(tree).find(n=>n.type==='Identity').props.company.business_card_banner_url,'');
await nodes(tree).find(n=>n.type==='button'&&text(n)==='Use Electronic Life Artwork').props.onClick();tree=admin.render({},'CompanySettings');assert.equal(nodes(tree).find(n=>n.type==='Identity').props.company.business_card_banner_url,null);
console.log('Default/custom/removed artwork, safe website links, card-owner branding, upload paths, save failures, validation, removal and reset passed.');

// Preferences preview must keep core branding if the additive artwork field is
// unavailable, and must not depend on the separate subdomain lookup succeeding.
async function editorBrandingScenario({code=null, subdomainFailure=false, retry=false, banner=null, shareBehavior=null}={}) {
  const queries=[];let currentCode=code;
  const editorSupabase={from(table){let projection='',org='';const q=new Proxy({},{get(_,key){if(key==='then')return (resolve,reject)=>{
    queries.push({table,projection,org});
    if(table==='organizations'&&subdomainFailure)return Promise.reject(new Error('Network unavailable')).then(resolve,reject);
    const error=table==='company_settings'&&currentCode&&projection.includes('business_card_banner_url')?{code:currentCode,message:'Unavailable field'}:null;
    const data=error?null:table==='company_settings'?{company_name:'  Electronic   Life  ',company_logo_url:'company-logo',website:'electroniclife.com',...(projection.includes('business_card_banner_url')?{business_card_banner_url:banner}:{})}:table==='organizations'?{subdomain:'elife'}:records.business_cards;
    return Promise.resolve({data,error}).then(resolve,reject);
  };if(key==='select')return value=>{projection=value;return q};if(key==='eq')return (field,value)=>{if(field==='organization_id')org=value;return q};return()=>q}});return q}};
  const editor=harness('src/components/BusinessCard/UserBusinessCardEditor.tsx',{'../../lib/supabase':{supabase:editorSupabase},'../../contexts/AuthContext':{useAuth:()=>({user:{id:'owner'},profile:{id:'owner',organization_id:'org-a',full_name:'Josh Gorrell'},setProfileAvatar(){}})},'../ui/ConfirmModal':{default:'Confirm'},'../../lib/businessCardLinks':{getBusinessCardUrl:()=> 'https://elife.myjobview.com/josh'},'./BusinessCardIdentity':identityMock},{DOMException,navigator:shareBehavior?.navigator,...shareBehavior?.globals});
  editor.render({},'UserBusinessCardEditor');let preview=await editor.settle({},'UserBusinessCardEditor');
  if(retry){assert.ok(text(preview).includes('Company logo and artwork could not load.'));currentCode=null;nodes(preview).find(n=>n.type==='button'&&text(n)==='Retry').props.onClick();editor.render({},'UserBusinessCardEditor');preview=await editor.settle({},'UserBusinessCardEditor');}
  const company=nodes(preview).find(n=>n.type==='Identity').props.company;
  assert.equal(company.company_logo_url,'company-logo');
  const actual=identity.render({...props,company},'BusinessCardIdentity');
  assert.ok(nodes(actual).some(n=>n.type==='img'&&n.props.src==='company-logo'));
  if(banner==='')assert.ok(!nodes(actual).some(n=>n.type==='img'&&n.props.alt===''));
  else assert.ok(nodes(actual).some(n=>n.type==='img'&&n.props.src===(banner||'/images/electronic-life-card-banner.webp')));
  assert.ok(queries.filter(q=>q.table==='company_settings').every(q=>q.org==='org-a'));
  if(shareBehavior){
    if (shareBehavior.globals) preview=await editor.settle({},'UserBusinessCardEditor');
    const shareButton=nodes(preview).find(n=>n.type==='button'&&n.props['aria-label']==='Text my card');
    assert.equal(shareButton.props.disabled,false);
    assert.doesNotMatch(text(preview),/Text with image/);
    await shareButton.props.onClick();
    shareBehavior.check(editor.render({},'UserBusinessCardEditor'));
  }
  return queries;
}
for(const code of ['42703','PGRST204','42501']){const q=await editorBrandingScenario({code,subdomainFailure:true});assert.equal(q.filter(q=>q.table==='company_settings').length,3);}
await editorBrandingScenario({banner:'https://example.com/custom.png'});
await editorBrandingScenario({banner:''});
await editorBrandingScenario({code:'NETWORK',retry:true});
console.log('Editor logo/default artwork survives missing artwork column, column permissions and subdomain failure; custom/removed artwork, retry and tenant scope pass.');


const preparedText = 'Great meeting you! This is Josh Gorrell with Electronic   Life. Here’s my contact information.\n\nhttps://elife.myjobview.com/josh';
await editorBrandingScenario({shareBehavior:{
  navigator:{canShare:({text})=>text===preparedText,share:async({text})=>assert.equal(text,preparedText)},
  check:preview=>assert.ok(!nodes(preview).some(n=>n.type==='textarea')),
}});
let copied;
await editorBrandingScenario({shareBehavior:{
  navigator:{share:async()=>{throw new DOMException('Share blocked','NotAllowedError')},clipboard:{writeText:async text=>{copied=text}}},
  check:preview=>{assert.equal(copied,preparedText);assert.ok(text(preview).includes('Message copied.'));},
}});
await editorBrandingScenario({shareBehavior:{
  navigator:{share:async()=>{throw new DOMException('No target','AbortError')}},
  check:preview=>assert.equal(nodes(preview).find(n=>n.type==='textarea').props.value,preparedText),
}});
await editorBrandingScenario({shareBehavior:{
  navigator:{},
  check:preview=>assert.equal(nodes(preview).find(n=>n.type==='textarea').props.value,preparedText),
}});
console.log('Text My Card prepares the live URL and handles blocked, cancelled and unavailable native share.');

let imageShared = false;
await editorBrandingScenario({shareBehavior:{
  globals:{
    window:{location:{origin:'https://elife.myjobview.com'}},
    AbortController, File, setTimeout, clearTimeout,
    fetch:async (url,options)=>{
      assert.equal(url,'/josh/share-image.jpg');
      assert.equal(options.credentials,'omit');
      return new Response(new Uint8Array([255,216,255,217]),{headers:{'Content-Type':'image/jpeg'}});
    },
  },
  navigator:{
    canShare:data=>data.files?.[0].type==='image/jpeg',
    share:async data=>{
      assert.equal(data.text,preparedText.replace('/josh','/card/josh'));
      assert.equal(data.files[0].name,'Electronic-Life-business-card.jpg');
      imageShared=true;
    },
  },
  check:()=>assert.ok(imageShared),
}});
console.log('Text hands the prepared message and JPEG to native sharing when attachments are supported.');
