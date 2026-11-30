import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import XLSX from 'xlsx';
const moduleFrom = source => import('data:text/javascript;base64,' + Buffer.from(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText).toString('base64'));
const { bidEmailBatches } = await moduleFrom(await readFile(new URL('../../supabase/functions/lost-opportunity-review/bidEmailBatches.ts', import.meta.url), 'utf8'));
const huge = Array.from({ length: 5 }, (_, i) => ({ filename: `bid-${i}.pdf`, content: 'a'.repeat(14_000_000) }));
const batches = bidEmailBatches(huge);
assert.equal(batches.length, 5);
assert.deepEqual(batches.flat().map(a => a.filename), huge.map(a => a.filename));
assert.ok(batches.every(b => b.reduce((n, a) => n + a.content.length, 0) <= 18_000_000));
assert.deepEqual(bidEmailBatches([]), [[]], 'No-file response still generates one email');
const { bidFileFormat, bidFileHelp, validBidFile } = await moduleFrom(await readFile(new URL('../../supabase/functions/lost-opportunity-review/bidFileTypes.ts', import.meta.url), 'utf8'));
const { validateAssessment } = await moduleFrom(await readFile(new URL('../../supabase/functions/lost-opportunity-review/adminReview.ts', import.meta.url), 'utf8'));
let assessment = null, role = 'admin', repValid = true, sendPermitted=true, sendFail=false;
let detail, stored, permitted = true, moduleAccess = true, user = 'employee-1';
const emails = [], uploads = [];
const {tokenFor}=await moduleFrom(await readFile(new URL('../../supabase/functions/send-review-followup-job/lostFeedback.ts',import.meta.url),'utf8'));
function reset() { detail = { request_id: 'request-1', organization_id: 'org-1', opportunity_name: 'Home theater', responded_at: null, reviewed_at: null, reviewed_by: null,followup_claimed_at:null,manual_resend_history:[] }; stored = null; emails.length = uploads.length = 0; }
function from(table) {
  const filters = {}; let update, insert;
  const q = { or:()=>q, order: () => q, select: () => q, eq: (k, v) => { filters[k] = v; return q; }, is: (k, v) => { filters[k] = v; return q; },
    update: v => { update = v; return q; }, insert: v => { insert = v; return q; }, single: async () => result(), maybeSingle: async () => result(), then: (ok, fail) => Promise.resolve(result()).then(ok, fail) };
  function result() {
    if (table === 'lost_review_tokens') return { data: { request_id: 'request-1', expires_at: '2099-01-01' } };
    if (table === 'lost_review_assessments') {
      if (insert) assessment = insert;
      if (update && filters.updated_at === assessment?.updated_at) assessment = { ...assessment, ...update };
      return { data: assessment };
    }
    if (table === 'profiles' && filters.id === 'rep-1') return { data: repValid ? { id: 'rep-1' } : null };
    if (table === 'profiles') return { data: { role, organization_id: 'org-1', is_active: true, can_view_lost_opportunity_submissions: permitted,can_send_lost_opportunity_reviews:sendPermitted } };
    if (table === 'lost_review_details') {
      if (filters.organization_id && filters.organization_id !== detail.organization_id) return { error: { message: 'Not found' } };
      if (update && Object.entries(filters).every(([k, v]) => detail[k] === v)) Object.assign(detail, update);
      return { data: { ...detail } };
    }
    if (table === 'lost_review_responses') {
      if (insert) { stored = insert; detail.responded_at = new Date().toISOString(); }
      return { data: stored };
    }
    if (table === 'company_settings') return { data: { company_name: 'Test dealer', company_email: 'dealer@example.com' } };
    if (table === 'organizations') return { data: { subdomain: 'test' } };
    if (table === 'review_requests') return { data: { recipient_name: 'John Valley', recipient_email: 'customer@example.com' } };
    throw new Error('Unexpected table ' + table);
  }
  return q;
}
const client = { from, auth: { getUser: async () => ({ data: { user: user ? { id: user } : null } }) }, rpc: async name => ({ data: name === 'flow_has_module_access' ? moduleAccess : [{ email: 'reviewer@example.com' }] }),
  storage: { from: () => ({ upload: async (path, bytes) => { uploads.push({ path, bytes }); return { data: {} }; }, remove: async () => ({ data: {} }), createSignedUrl: async path => ({ data: { signedUrl: 'https://private.example/' + path } }) }) } };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => { assert.equal(url, 'https://api.resend.com/emails'); emails.push(JSON.parse(options.body)); return new Response('{}', { status: sendFail?502:200 }); };
globalThis.__lostDeps = { tokenFor, sendSystemEmail:init=>fetch('https://api.resend.com/emails',init), validateAssessment, createClient: () => client, bidEmailBatches, bidFileFormat, bidFileHelp, validBidFile, wrapInEmailLayout: html => html };
const source = (await readFile(new URL('../../supabase/functions/lost-opportunity-review/index.ts', import.meta.url), 'utf8')).replace(/^import[^;]+;\n/gm, '');
await moduleFrom(`const {sendSystemEmail,validateAssessment,createClient,bidEmailBatches,bidFileFormat,bidFileHelp,validBidFile,wrapInEmailLayout}=globalThis.__lostDeps;
const Deno={env:{get:key=>key==='RESEND_API_KEY'?'test-key':key==='SUPABASE_SERVICE_ROLE_KEY'?'test-secret':''},serve:handler=>{globalThis.__lostHandler=handler;}};
${source}`);
async function call(body) { const r = await globalThis.__lostHandler(new Request('https://test.example', { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, body: await r.json() }; }
reset();
const file = { name: 'John & Valley.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.7\nTest bid').toString('base64') };
const submission = { action: 'submit', token: 'test-token', reasons: ['price'], message: 'Here is the bid', recoverable: 'maybe', recovery_message: '', files: [file] };
assert.equal((await call(submission)).status, 200);
assert.equal(uploads.length, 1);
assert.equal(stored.attachments[0].path, uploads[0].path, 'Stored bid remains associated with response');
assert.equal(emails.length, 1);
assert.deepEqual(emails[0].attachments, [{ filename: file.name, content: file.data }]);
assert.ok(emails[0].html.includes('John &amp; Valley.pdf'));
assert.equal(emails[0].to, 'reviewer@example.com');
assert.equal(detail.reviewed_at, null, 'Email notification does not complete review');
assert.equal((await call(submission)).body.already_submitted, true);
assert.equal(emails.length, 1, 'Duplicate submit does not resend notifications');
assert.equal((await call({ action: 'download', request_id: 'request-1', path: stored.attachments[0].path })).status, 200);
assert.equal((await call({ action: 'download', request_id: 'request-1', path: 'another-file' })).status, 404);
permitted = false;
assert.equal((await call({ action: 'review', request_id: 'request-1' })).status, 403);
assert.equal(detail.reviewed_at, null);
permitted = true; moduleAccess = false;
assert.equal((await call({ action: 'review', request_id: 'request-1' })).status, 403);
moduleAccess = true;
const first = await call({ action: 'review', request_id: 'request-1' });
assert.equal(first.status, 200);
assert.ok(first.body.reviewed_at);
assert.equal(first.body.reviewed_by, 'employee-1');
user = 'employee-2';
assert.deepEqual((await call({ action: 'review', request_id: 'request-1' })).body, first.body, 'Repeat viewing preserves first reviewer and timestamp');
const realConsoleError = console.error;
const expectedErrors = [];
console.error = (...args) => expectedErrors.push(args[0]);
detail.organization_id = 'org-2';
assert.equal((await call({ action: 'review', request_id: 'request-1' })).status, 400, 'Cross-company review is denied');
reset();
assert.equal((await call({ action: 'review', request_id: 'request-1' })).status, 400, 'Awaiting response cannot be completed');
assert.equal((await call({ ...submission, files: [] })).status, 200);
assert.deepEqual(emails[0].attachments, []);
// Office fixtures exercise the real submit/upload/email flow, including browser MIME gaps.
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Bid', 'Amount'], ['Installation', 1200]]), 'Quote');
const wordPackage = XLSX.CFB.utils.cfb_new();
XLSX.CFB.utils.cfb_add(wordPackage, '[Content_Types].xml', Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'));
XLSX.CFB.utils.cfb_add(wordPackage, 'word/document.xml', Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Competing bid</w:t></w:r></w:p></w:body></w:document>'));
const legacyWord = XLSX.CFB.utils.cfb_new();
XLSX.CFB.utils.cfb_add(legacyWord, 'WordDocument', Buffer.from('Legacy Word container fixture'));
const officeFiles = [
  { name: 'Competitor.DOCX', bytes: XLSX.CFB.write(wordPackage, {type:'buffer',fileType:'zip'}) },
  { name: 'Competitor.xlsx', bytes: XLSX.write(book, {type:'buffer',bookType:'xlsx'}) },
  { name: 'Competitor.xls', bytes: XLSX.write(book, {type:'buffer',bookType:'biff8'}) },
  { name: 'Competitor.doc', bytes: XLSX.CFB.write(legacyWord, {type:'buffer'}) },
];
for (const office of officeFiles) {
  reset();
  const encoded = Buffer.from(office.bytes).toString('base64');
  assert.equal((await call({...submission, files:[{name:office.name,type:'',data:encoded}]})).status, 200);
  assert.equal(stored.attachments[0].type, bidFileFormat(office.name).mime, 'Canonical Office MIME stored despite empty browser type');
  assert.equal(emails[0].attachments[0].filename, office.name);
  assert.equal(emails[0].attachments[0].content, encoded, 'Original Office bytes attached without conversion');
  assert.deepEqual(Buffer.from(uploads[0].bytes), Buffer.from(office.bytes));
}
reset();
assert.equal((await call({...submission,files:[{name:'renamed.docx',type:'application/octet-stream',data:file.data}]})).status,400,'Renamed PDF is not a Word package');
assert.equal((await call({...submission,files:[{name:'wrong.docx',data:Buffer.from(officeFiles[1].bytes).toString('base64')}]})).status,400,'Excel ZIP does not pass as Word');
assert.equal((await call({...submission,files:[{name:'app.exe',data:file.data}]})).status,400,'Unsupported file extension denied');
assert.equal((await call({...submission,files:[{name:'broken.xlsx',data:Buffer.from('PK').toString('base64')}]})).status,400,'Truncated archive denied');
assert.equal(emails.length,0);
globalThis.fetch = async () => new Response('{}', { status: 500 });
reset();
assert.equal((await call(submission)).body.success, true, 'Mail failure does not discard customer feedback');
assert.ok(stored);
console.error = realConsoleError;
assert.ok(expectedErrors.includes('Lost review notification email failed'));
globalThis.fetch = realFetch;

console.log('Lost review edge checks passed: actual bid attachments, large-file batches, downloads, automatic review audit, authorization, tenant isolation, repeat submissions and notification failure.');

reset(); user = "employee-1"; permitted = moduleAccess = true; detail.responded_at = new Date().toISOString();
const values = { sales_rep_id: 'rep-1', primary_reason: 'lowest_price', contributing_reasons: ['budget_mismatch'], preventability: 'no', strengths: 'Excellent walkthrough', improvements: '', findings: '', discovery_rating: 5, attention_rating: 5, explanation_rating: 5, communication_rating: 5, value_rating: null };
const saveAssessment = (assessment, expected_updated_at = null) => call({ action: 'assessment_save', request_id: detail.request_id, assessment, expected_updated_at });
role = 'sales'; assert.equal((await saveAssessment(values)).status,403,'Non-admin denied assessment writes');
role = 'admin'; permitted = false; assert.equal((await saveAssessment(values)).status,403); permitted = true;
repValid = false; assert.equal((await saveAssessment(values)).status,400,'Other-tenant sales rep rejected'); repValid = true;
assert.equal((await saveAssessment({ ...values, attention_rating: 6 })).status,400);
assert.equal((await saveAssessment({ ...values, primary_reason: 'invented' })).status,400);
assert.equal((await saveAssessment(values)).status,200);
assert.equal(assessment.created_by,user); assert.equal(assessment.attention_rating,5,'Price loss permits excellent sales score');
assert.equal((await saveAssessment({ ...values, findings: 'Updated' },'stale')).status,409,'Stale revision cannot overwrite');
assert.equal((await saveAssessment({ ...values, findings: 'Updated' },assessment.updated_at)).status,200);
assert.equal(assessment.findings,'Updated');
console.log('Admin assessment permission, tenant, validation, save and conflict checks passed.');

reset();role='sales';
assert.equal((await call({action:'record_feedback',request_id:'request-1',source:'phone',reasons:['price'],message:'Customer confirmed by phone',recoverable:'no'})).status,200);
assert.equal(stored.source,'phone');assert.equal(stored.recorded_by,'employee-1');
assert.equal((await call({action:'record_feedback',request_id:'request-1',source:'email',reasons:['price'],message:'Overwrite',recoverable:'no'})).status,409);
reset();permitted=false;
assert.equal((await call({action:'record_feedback',request_id:'request-1',source:'phone',reasons:['price'],message:'Private',recoverable:'no'})).status,403);
permitted=true;
reset();sendPermitted=false;
assert.equal((await call({action:'record_feedback',request_id:'request-1',source:'phone',reasons:['price'],message:'Private',recoverable:'no'})).status,403,'Staff need send permission as well as submission access');
sendPermitted=true;moduleAccess=false;
assert.equal((await call({action:'record_feedback',request_id:'request-1',source:'phone',reasons:['price'],message:'Private',recoverable:'no'})).status,403,'Module access is required');
moduleAccess=true;role='admin';permitted=false;sendPermitted=false;
assert.equal((await call({action:'record_feedback',request_id:'request-1',source:'phone',reasons:['price'],message:'Admin feedback',recoverable:'no'})).status,200,'Admins retain feedback access without individual staff flags');
role='sales';permitted=sendPermitted=true;
console.log('Manual feedback authorization, audit source and original-answer preservation passed.');
reset();
assert.equal((await call({action:'record_feedback',request_id:'request-1',source:'in_person',reasons:['price'],message:'Restaurant conversation',recoverable:'maybe',recovery_message:'Revisit budget'})).status,200);
assert.equal(stored.source,'in_person');assert.equal(stored.recovery_message,'Revisit budget');
globalThis.fetch=async(url,options)=>{emails.push(JSON.parse(options.body));return new Response('{}',{status:sendFail?502:200});};
reset();detail.sent_at='2026-01-01';detail.follow_up_sent_at='2026-01-15';
assert.equal((await call({action:'resend',request_id:'request-1'})).status,200);
assert.equal(emails.length,1);assert.equal(detail.manual_resend_history.length,1);
assert.equal(detail.manual_resend_history[0].sent_by,'employee-1');
assert.equal(detail.sent_at,'2026-01-01');assert.equal(detail.follow_up_sent_at,'2026-01-15');
sendFail=true;
assert.equal((await call({action:'resend',request_id:'request-1'})).status,502);
assert.equal(detail.manual_resend_history.length,1);assert.equal(detail.followup_claimed_at,null);sendFail=false;
sendPermitted=false;assert.equal((await call({action:'resend',request_id:'request-1'})).status,403);sendPermitted=true;
detail.responded_at='2026-10-21';assert.equal((await call({action:'resend',request_id:'request-1'})).status,409);
moduleAccess=false;assert.equal((await call({action:'resend',request_id:'request-1'})).status,403);moduleAccess=true;
console.log('In-person feedback, manual resend history, failures, original age, response and permission guards passed.');
globalThis.fetch=realFetch;
delete globalThis.__lostDeps; delete globalThis.__lostHandler;

// Dedicated timeline renderer is pure and rejects malformed or unsafe input.
{
 const {renderFeedbackTemplate}=await import('../../supabase/functions/_shared/feedback-template-render.mjs');
 const template={is_active:true,subject:'Hi {{customer_name}}',body:'Hello {{customer_name}}\n{{company_name}}\n{{feedback_url}}'};
 const values={customer_name:'<Alice>',company_name:'A & B',feedback_url:'https://example.com/feedback?a=1&b=2'};
 const rendered=renderFeedbackTemplate(template,values);
 if(rendered.subject!=='Hi <Alice>' || !rendered.html.includes('&lt;Alice&gt;') || !rendered.html.includes('a=1&amp;b=2')) throw new Error('Feedback escaping failed');
 for(const bad of [{...template,is_active:false},{...template,body:'{{unknown}} {{feedback_url}}'},{...template,body:'No link'},{...template,subject:'Bad\nsubject'}]) {
 let rejected=false;try{renderFeedbackTemplate(bad,values)}catch{rejected=true}if(!rejected)throw new Error('Unsafe feedback template accepted');
 }
 let rejected=false;try{renderFeedbackTemplate(template,{...values,feedback_url:'javascript:alert(1)'})}catch{rejected=true}if(!rejected)throw new Error('Unsafe feedback URL accepted');
}

{
 const {resolveFeedbackRecipient,resolveEligibleFeedbackRecipient}=await import('../../supabase/functions/_shared/feedback-recipient.mjs');
 const data={feedback_timeline_events:[{id:'e',organization_id:'a',timeline_key:'service_completion',source_id:'s',cancelled_at:null}],service_requests:[{id:'s',organization_id:'a',contact_id:'c'}],contacts:[{id:'c',organization_id:'b',email:'wrong@example.com'}]};
 const db={from(table){let filters=[];return {select(){return this},eq(k,v){filters.push([k,v]);return this},async maybeSingle(){return {data:(data[table]||[]).find(r=>filters.every(([k,v])=>r[k]===v))||null,error:null}}}}};
 assert.equal((await resolveFeedbackRecipient(db,'a','e')).reason,'missing_contact');
 data.contacts.push({id:'c',organization_id:'a',email:'right@example.com',full_name:'Customer A'});
 assert.equal((await resolveFeedbackRecipient(db,'a','e')).email,'right@example.com');
 assert.equal((await resolveEligibleFeedbackRecipient(db,'a','e')).reason,'recipient_consent_unverified');
 data.feedback_recipient_preferences=[{organization_id:'b',contact_id:'c',opted_out:false},{organization_id:'a',contact_id:'c',opted_out:true}];
 assert.equal((await resolveEligibleFeedbackRecipient(db,'a','e')).reason,'recipient_opted_out');
 data.feedback_recipient_preferences[1].opted_out=false;
 assert.equal((await resolveEligibleFeedbackRecipient(db,'a','e')).email,'right@example.com');
 assert.equal((await resolveFeedbackRecipient(db,'b','e')).reason,'event_ineligible');
 data.contacts[1].email='a@example.com,b@example.com';
 assert.equal((await resolveFeedbackRecipient(db,'a','e')).reason,'invalid_recipient');
 data.feedback_timeline_events[0].cancelled_at='2026-11-28';
 assert.equal((await resolveFeedbackRecipient(db,'a','e')).reason,'event_ineligible');
}
