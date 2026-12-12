import assert from'node:assert/strict';import{build}from'esbuild';import{loadGenerator,resetFixture,requestDocument,itemRow}from'./document-fixture.mjs';
resetFixture();await loadGenerator();
let f=resetFixture();let response=await requestDocument({},{});assert.equal(response.status,401);assert.equal(f.reads.length,0);
f=resetFixture();f.authenticated=false;response=await requestDocument();assert.equal(response.status,401);assert.equal(f.reads.length,0);
f=resetFixture();f.allowed=false;response=await requestDocument({templateId:'foreign-or-private'});assert.equal(response.status,403);assert.equal(f.reads.length,0,'No privileged reads before proposal/template authorization');
// A contact binding alone cannot authorize a draft or superseded PDF.
for (const patch of [{status:'designing',is_portal_visible:false},{is_active_revision:false},{is_portal_visible:false}]) {
  f=resetFixture();f.canCustomize=false;Object.assign(f.rows.proposals[0],patch);
  response=await requestDocument();assert.equal(response.status,403);
  assert.ok(!f.reads.some(r=>r.table==='proposal_line_items'),'No equipment read for an unavailable customer document');
}
f=resetFixture();f.canCustomize=false;Object.assign(f.rows.proposals[0],{status:'approved',is_portal_visible:false});
response=await requestDocument();assert.equal(response.status,403);
f.rows.sales_orders=[{id:'order',proposal_id:'proposal',organization_id:'org',contact_id:'contact'}];
response=await requestDocument();assert.equal(response.status,200,'Existing linked customer project scope remains available');
for(const model of[false,true])for(const sku of[false,true]){f=resetFixture();Object.assign(f.template,{show_model_number:model,show_sku:sku});response=await requestDocument({templateId:'template'});assert.equal(response.status,200);const html=await response.text(),row=itemRow(html);assert.equal(row.includes('Theater alias'),model);assert.equal(row.includes('MFR-X-009'),sku);assert.ok(row.includes('$525.00'));assert.ok(row.includes('$225.00'));assert.ok(f.reads.filter(r=>['contacts','proposal_rooms','proposal_line_items','proposal_settings','proposal_classes'].includes(r.table)).every(r=>r.filters.some(([k,v])=>k==='organization_id'&&v==='org')));}
f=resetFixture();f.canCustomize=false;Object.assign(f.template,{show_model_number:false,show_sku:false,show_quantity:false,show_unit_price:false,show_line_item_total:false,show_installed_price:false,show_labor_total:false});response=await requestDocument({displayOptions:{showModelNumber:true,showSKU:true,showQuantity:true,showInstalledPrice:true,showUnitPrice:true}});let html=await response.text(),row=itemRow(html);assert.ok(!row.includes('Theater alias')&&!row.includes('MFR-X-009'));assert.ok(!row.includes('$100.00')&&!row.includes('$525.00'));assert.ok(!html.includes('>Qty</th>'));
f=resetFixture();f.rows.proposal_line_items[0].labor_total=0;response=await requestDocument();row=itemRow(await response.text());assert.ok(row.includes('$300.00'));assert.ok(!row.includes('$525.00'),'Zero labor is not replaced with a fallback');
f=resetFixture();f.rows.proposal_line_items[0].labor_total=null;response=await requestDocument();row=itemRow(await response.text());assert.ok(row.includes('$525.00'),'Fallback includes three units of labor');
f=resetFixture();f.rows.proposal_line_items[0].products.sku='<img src=x onerror=alert(1)>';response=await requestDocument();html=await response.text();assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
f=resetFixture();f.rows.proposal_line_items.push({...f.rows.proposal_line_items[0],id:'hidden',description:'SECRET HIDDEN ITEM',is_hidden:true});response=await requestDocument();html=await response.text();assert.ok(!html.includes('SECRET HIDDEN ITEM'));
f=resetFixture();
Object.assign(f.rows.contacts[0], {full_name:'John Candy', contact_name:'Candy Inc', company_name:'Candy Inc'});
html=await (await requestDocument()).text();
assert.match(html, /Prepared For[\s\S]*?John Candy/);
assert.ok(!html.includes('Candy Inc'));
assert.equal((html.match(/onclick="window\.print\(\)"/g) || []).length, 1);
f.rows.proposals[0].bill_to_contact_id='business';
f.rows.contacts.push({id:'business',organization_id:'org',company_name:'Candy Inc'});
html=await (await requestDocument()).text();
assert.match(html, /Bill To[\s\S]*?Candy Inc[\s\S]*?Job Site Owner[\s\S]*?John Candy/);
f=resetFixture();f.queryErrorTable='proposal_line_items';response=await requestDocument();assert.equal(response.status,500,'Never deliver a financially partial document');assert.ok(!(await response.text()).includes('stack'));
f=resetFixture();f.rows.proposal_settings[0]={proposal_id:'proposal',organization_id:'org',deposit_type:'custom',deposit_amount:300};f.rows.proposal_billing_phases=[{proposal_id:'proposal',phase_order:1,name:'Start',percentage:50,amount:300}];response=await requestDocument();assert.equal(response.status,200);assert.ok(f.reads.find(r=>r.table==='proposal_billing_phases').filters.every(([k])=>k!=='organization_id'),'Phases are scoped through the authorized parent, not a nonexistent column');
f=resetFixture();
Object.assign(f.rows.proposals[0], { status: 'sent', valid_until: '2020-10-07', expires_at: '2099-10-07T20:00:00Z' });
f.rows.proposal_settings[0].cover_page_image_url = 'https://example.test/proposal-cover.jpg';
f.rows.proposal_line_items[0].products.image_url = 'https://example.test/speaker.jpg';
response=await requestDocument();
html=await response.text();
assert.ok(html.includes('Proposal Expired') && html.includes('October 7, 2020'));
assert.ok(html.includes('proposal-cover.jpg') && html.includes('speaker.jpg'));
response=await requestDocument({displayOptions:{includeCoverPage:false,showProductImages:false}});
html=await response.text();
assert.ok(!html.includes('proposal-cover.jpg') && !html.includes('speaker.jpg'));
f.rows.proposals[0].status='approved';
assert.ok(!(await (await requestDocument()).text()).includes('Proposal Expired'));
const validityModule = await build({entryPoints:['supabase/functions/_shared/proposalValidity.ts'],bundle:true,format:'esm',platform:'node',write:false});
const { isProposalExpired, proposalValidityDate } = await import('data:text/javascript;base64,'+Buffer.from(validityModule.outputFiles[0].text).toString('base64'));
const legacyValidity = { valid_until: '2026-10-07' };
assert.equal(proposalValidityDate(legacyValidity), 'October 7, 2026');
assert.equal(isProposalExpired(legacyValidity, Date.parse('2026-10-07T23:59:59.998Z')), false);
assert.equal(isProposalExpired(legacyValidity, Date.parse('2026-10-08T00:00:00Z')), true);
assert.equal(isProposalExpired({status:'sent'}), false);
const r=await build({entryPoints:['supabase/functions/_shared/proposalLineAmounts.ts'],bundle:true,format:'esm',platform:'node',write:false});const{proposalLineAmounts}=await import('data:text/javascript;base64,'+Buffer.from(r.outputFiles[0].text).toString('base64'));
assert.deepEqual(proposalLineAmounts({line_total:300,labor_total:0,labor_hours:1,labor_rate:75,quantity:3}),{parts:300,labor:0,installed:300});assert.equal(proposalLineAmounts({line_total:300,labor_total:null,labor_hours:1,labor_rate:75,quantity:3}).installed,525);assert.equal(proposalLineAmounts({line_total:125,item_type:'labor'}).installed,125);assert.equal(proposalLineAmounts({line_total:999,labor_total:45,is_customer_supplied:true}).installed,45);assert.throws(()=>proposalLineAmounts({line_total:NaN}));
console.log('Actual document generator: authentication, selected-template authorization, model/SKU combinations, portal override denial, signed amount definitions/zero/quantity, escaping, hidden items and load-failure safety passed.');

// Presentation layouts use the same financial model, not separate pricing defaults.
for (const [style, label] of [['residential_signature','Custom technology proposal'],['commercial_professional','Project proposal']]) {
  f=resetFixture(); f.template.presentation_style=style; f.template.include_cover_page=true;
  response=await requestDocument(); assert.equal(response.status,200); html=await response.text();
  assert.ok(html.includes('data-presentation="'+style+'"'));
  assert.ok(html.includes('<section class="styled-cover">') && html.includes(label));
  assert.ok(itemRow(html).includes('$525.00'));
  f.template.include_cover_page=false;
  html=await (await requestDocument()).text(); assert.ok(!html.includes('<section class="styled-cover">'));
  f.canCustomize=false; f.template.show_unit_price=false;f.template.show_installed_price=false;f.template.show_line_item_total=false;
  html=await (await requestDocument({displayOptions:{presentationStyle:'classic',showInstalledPrice:true}})).text();
  assert.ok(html.includes('data-presentation="'+style+'"'));assert.ok(!itemRow(html).includes('$525.00'));
}
f=resetFixture();f.template.presentation_style='<script>alert(1)</script>';
html=await (await requestDocument()).text();assert.ok(html.includes('data-presentation="classic"'));assert.ok(!html.includes('<script>alert(1)</script>'));
console.log('Presentation styles: independent pricing, missing-image cover, cover opt-out, caller override denial and safe classic fallback passed.');
f=resetFixture();f.rows.proposal_line_items[0].product_id='product';
f.publishedProductDetails={product:{sku:'Frozen catalog SKU',manufacturer_model_number:'Frozen model',image_url:'https://example.test/frozen.png'}};
html=await (await requestDocument()).text();assert.ok(html.includes('Frozen catalog SKU'));assert.ok(html.includes('frozen.png'));assert.ok(!html.includes('MFR-X-009'));
f.publishedProductDetails={};
html=await (await requestDocument()).text();assert.ok(!html.includes('MFR-X-009'),'Missing frozen catalog entry never falls back to mutable master');
console.log('Published PDF uses frozen public product metadata rather than mutable catalog.');

// Customer investment and deposit must not change with presentation settings.
for (const style of ['residential_signature','commercial_professional']) {
 f=resetFixture();f.canCustomize=false;
 Object.assign(f.rows.proposals[0],{total:487.19,subtotal:525,tax_amount:37.19,discount_percent:20,discount_amount:105,project_management_percent:5,project_management_amount:30,deposit_amount_due:123,require_deposit:true});
 Object.assign(f.rows.proposal_settings[0],{scope_of_work:'Install and commission <safe>',deposit_type:'percentage',deposit_percent:50});
 Object.assign(f.template,{presentation_style:style,show_subtotal:false,show_discount:false,show_project_management_fee:false,show_design_fee:false,show_custom_modifiers:false,show_credit_card_fee:false,show_tax_breakdown:false,show_scope_of_work:false,show_deposit_amount:true});
 html=await (await requestDocument()).text();
 assert.match(html,/Total Investment<\/span>\s*<span class="grand-total-amount">\$487\.19/);
 assert.ok(!html.includes('Discount (')&&!html.includes('Project Management (')&&!html.includes('Install and commission'));
 assert.ok(html.includes('$123.00'),'Stored deposit, not recalculated percentage');
 f.template.show_scope_of_work=true;f.template.show_discount=true;
 html=await (await requestDocument()).text();
 assert.ok(html.includes('Install and commission &lt;safe&gt;')&&!html.includes('Install and commission <safe>'));
 assert.ok(html.includes('Discount (')&&!html.includes('Project Management ('));
 assert.match(html,/Total Investment<\/span>\s*<span class="grand-total-amount">\$487\.19/);
}
console.log('Authoritative investment and deposit unchanged across styles and hidden price modifiers; scope toggle and escaping pass.');
// Rates are stored as decimal fractions, but both document layouts must print
 // a percent label without changing the recorded tax amount or total.
for (const style of ['residential_signature','commercial_professional']) {
  f=resetFixture(); f.template.presentation_style=style; f.template.show_tax_breakdown=true;
  Object.assign(f.rows.proposals[0], {tax_rate:0.0935,tax_amount:18.70,subtotal:200,total:228.70});
  html=await (await requestDocument()).text();
  assert.match(html,/Sales Tax \(9\.35%\)<\/span>\s*<span class="total-amount">\$18\.70<\/span>/);
  assert.match(html,/Total Investment<\/span>\s*<span class="grand-total-amount">\$228\.70/);
}
console.log('Printed tax percent and recorded amounts agree in both presentation styles.');

