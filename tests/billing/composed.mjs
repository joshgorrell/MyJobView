import assert from 'node:assert/strict';
import { composeBillingDraftPreview as compose } from '../../src/lib/billingDraftPreview.ts';
const settings={organizationId:'d',minimumDays:7,templates:[{offset:7,subject:'Reminder',body:'Hello {{customer_name}}, balance {{reminder_balance}}'}]};
const invoice={organizationId:'d',contactId:'c',id:'i',dueDate:'2026-11-01',balanceCents:12345,eligible:true,lastReminderOffset:null};
const history=[{organizationId:'d',contactId:'c',lastSentDate:null}];
const run=(rows=[invoice],h=history)=>compose(settings,rows,h,'2026-11-28');
assert.equal(run()[0].reason,'preview-ready');
assert.equal(run()[0].deliveryAuthorized,false);
assert.match(run()[0].messagePreview.body,/Sample Customer, balance \$123\.45/);
assert.equal(run([invoice],[])[0].reason,'history-unavailable');
assert.throws(()=>run([{...invoice,organizationId:'other'}]));
assert.throws(()=>run([invoice],[{...history[0],organizationId:'other'}]));
assert.deepEqual(run([{...invoice,balanceCents:0}]),[]);
console.log('Composed draft preview tests passed');

import { draftPreviewBalanceCents as cents } from '../../src/lib/billingDraftPreview.ts';
assert.equal(cents('0.29'),29);
assert.equal(cents(0.1),10);
assert.equal(cents('99999999.99'),9999999999);
for(const invalid of [null,undefined,true,'','1e2','1.001',-1,Infinity,'90071992547409.92']) assert.throws(()=>cents(invalid));
console.log('Exact reminder preview balances passed');

import { describeDraftPreviewContacts as describe } from '../../src/lib/billingDraftPreview.ts';
const account = {contact_id:'c',organization_id:'d',email_on_file:true,account_paused:false,pending_payment:false};
assert.deepEqual(
  [...describe('d',['c','missing','unknown'],[account,{...account,contact_id:'missing',email_on_file:false}])],
  [['c','email-on-file'],['missing','missing-email'],['unknown','contact-unavailable']],
);
assert.throws(()=>describe('d',['c'],[{...account,organization_id:'other'}]));
assert.throws(()=>describe('d',['c'],[{...account,contact_id:'other'}]));
assert.throws(()=>describe('d',['c'],[account,account]));
assert.throws(()=>describe('d',['c'],[{...account,account_paused:null}]));
console.log('Draft contact readiness checks passed');

import { draftPreviewHoldReasons as holds } from '../../src/lib/billingDraftPreview.ts';
assert.deepEqual(holds('missing-email',true,'history-unavailable'),['Pending payment','Missing email','History unavailable','Settlement and dispute eligibility unverified']);
assert.deepEqual(holds('email-on-file',false,'history-unavailable'),['History unavailable','Settlement and dispute eligibility unverified']);
assert.ok(holds(undefined,false,'history-unavailable').includes('Contact unavailable'));
const recentHistory = [{ organizationId: 'd', contactId: 'c', lastSentDate: '2026-11-26' }];
assert.equal(run([invoice], recentHistory)[0].reason, 'cadence-hold');
assert.deepEqual(holds('email-on-file', true, 'cadence-hold'), [
  'Pending payment', 'Minimum days between account reminders has not elapsed', 'Settlement and dispute eligibility unverified',
]);
assert.deepEqual(holds('email-on-file', false, 'preview-ready'), ['Settlement and dispute eligibility unverified']);
assert.equal(run([invoice], [{ ...recentHistory[0], lastSentDate: '2026-11-21' }])[0].reason, 'preview-ready');
assert.equal(run([invoice], recentHistory)[0].deliveryAuthorized, false);
console.log('All draft hold reasons checks passed');

const detailed = run([
  { ...invoice, invoiceNumber: ' INV-101 ' },
  { ...invoice, id: 'i2', invoiceNumber: null, lastReminderOffset: 0, balanceCents: 55 },
  { ...invoice, id: 'future', invoiceNumber: 'INV-103', dueDate: '2026-12-01' },
])[0];
assert.equal(detailed.balanceCents, 12400);
assert.deepEqual(detailed.invoices, [
  { id: 'i', invoiceNumber: 'INV-101', dueDate: '2026-11-01', stage: 7, lastReminderOffset: null, balanceCents: 12345 },
  { id: 'i2', invoiceNumber: null, dueDate: '2026-11-01', stage: 7, lastReminderOffset: 0, balanceCents: 55 },
]);
assert.equal(detailed.deliveryAuthorized, false);

import { invoiceNumberSearchPattern } from '../../src/lib/billingDraftPreview.ts';
assert.equal(invoiceNumberSearchPattern('INV-123'), 'INV-123');
assert.equal(invoiceNumberSearchPattern('INV-12', true), '%INV-12%');
assert.equal(invoiceNumberSearchPattern('A%_\\B', true), '%A\\%\\_\\\\B%');

import { readFileSync } from 'node:fs';
const editor = readFileSync(new URL('../../src/components/Admin/BillingReminderDraftEditor.tsx', import.meta.url), 'utf8');
assert.match(editor, /select\('id,invoice_number'\)\.eq\('organization_id', organizationId\)/);
assert.match(editor, /invoiceQuery = invoiceQuery\.eq\('id', exactInvoice\.id\)/);
assert.match(editor, /invoiceQuery = invoiceQuery\.ilike\('invoice_number', invoiceNumberSearchPattern\(invoiceNumber, true\)\)/);
assert.match(editor, /window\.setTimeout\(\(\) => void previewAccounts\(previewInvoiceNumber\), 250\)/);
assert.match(editor, /count !== \(data \?\? \[\]\)\.length \|\| count > 100/);

const escalation = compose({...settings, templates: [...settings.templates, {...settings.templates[0], offset: 60}]}, [invoice], history, '2027-01-02')[0];
assert.equal(escalation.requiresInternalReview, true);
assert.equal(escalation.deliveryAuthorized, false);
assert.equal(run()[0].requiresInternalReview, false);

const prioritized = compose(
  {...settings, templates: [...settings.templates, {...settings.templates[0], offset: 60}]},
  [
    invoice,
    {...invoice, id: 'aged-low', contactId: 'aged-low', dueDate: '2026-10-01', balanceCents: 400},
    {...invoice, id: 'aged-z', contactId: 'aged-z', dueDate: '2026-10-01', balanceCents: 500},
    {...invoice, id: 'aged-a', contactId: 'aged-a', dueDate: '2026-10-01', balanceCents: 500},
  ],
  [],
  '2026-12-02',
);
assert.deepEqual(prioritized.map(account => account.contactId), ['aged-a', 'aged-z', 'aged-low', 'c']);
assert.ok(prioritized.every(account => account.deliveryAuthorized === false));

assert.match(editor, /reviewOnly && canFilterReview/);
assert.match(editor, /const canFilterReview = !previewInvoiceNumber\.trim\(\)/);

assert.match(editor, /function invalidateDraftPreview\(\) \{\s*previewRequest\.current\+\+/);
assert.match(editor, /invalidateDraftPreview\(\);setDays\(/);
assert.match(editor, /templates\.length >= 32 \|\| \(templates\[templates\.length - 1\]\?\.offset \?\? -1\) >= 365/);

assert.match(editor, /\.lte\('invoice_date', asOf\)\s*\.lte\('due_date', cutoff\)/);

assert.match(editor, /select\('portal_invoices_enabled,portal_url'\)\.eq\('organization_id', organizationId\)/);
assert.match(editor, /portalInvoiceAvailability !== 'enabled'/);

assert.match(detailed.messagePreview.body, /Invoices in this reminder\n- Invoice INV-101 · Due 2026-11-01 · \$123\.45/);
assert.match(detailed.messagePreview.body, /Invoice number unavailable · Due 2026-11-01 · \$0\.55/);
assert.doesNotMatch(detailed.messagePreview.body, /INV-103/);

assert.match(editor, /from\('billing_reminder_invoice_holds'\)[\s\S]*?eq\('organization_id', organizationId\)/);
assert.match(editor, /holdCount !== holds\.length/);
assert.match(editor, /previewInvoices = matchingInvoices\.filter\(invoice => !heldInvoiceIds\.has\(invoice\.id\)\)/);
assert.match(editor, /composeBillingDraftPreview\([^\n]*previewInvoices\.filter/);

assert.match(editor, /const holdCandidates = exactInvoice \? \[exactInvoice\] : matchingInvoices/);
assert.match(editor, /if \(hold\) setHeldInvoices\(\[exactInvoice\]\)/);

assert.match(editor, /billing_reminder_message_dry_run/);
assert.match(editor, /!showSavedRun && accountPreview && accountPreview.length > 0/);

import { reminderPortalLink } from '../../src/lib/billingDraftPreview.ts';
assert.equal(reminderPortalLink('https://dealer.myjobview.com'), 'https://dealer.myjobview.com/');
for (const url of ['http://dealer.myjobview.com', 'https://u:p@dealer.myjobview.com', 'https://dealer.myjobview.com/?token=x', '//dealer.myjobview.com', null]) {
  assert.equal(reminderPortalLink(url), null);
}

assert.match(editor, /lastConfirmedDate: confirmedDates\.get\(account\.contact_id\) \?\? null/);
