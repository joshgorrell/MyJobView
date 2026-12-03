import { deliverClaimedBillingReminder, reconcileBillingReminderDelivery } from '../../supabase/functions/_shared/billing-reminder-delivery.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const db=new PGlite();
const org='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002';
const admin='00000000-0000-0000-0000-000000000011',employee='00000000-0000-0000-0000-000000000012',otherAdmin='00000000-0000-0000-0000-000000000013';
await db.exec("create role anon; create role authenticated; create role service_role; create schema auth; create function auth.uid() returns uuid language sql as $uid$ select nullif(current_setting('test.uid',true),'')::uuid $uid$; grant usage on schema auth to authenticated; create table profiles(id uuid primary key, organization_id uuid, role text); grant select on profiles to authenticated;");
await db.query("insert into profiles values ($1,$2,'admin'),($3,$2,'employee'),($4,$5,'admin')",[admin,org,employee,otherAdmin,other]);
await db.exec(readFileSync(new URL('../../supabase/migrations/20261128133500_billing_reminder_draft_settings.sql',import.meta.url),'utf8'));
const valid=JSON.stringify([{offset:-5,subject:'Reminder',body:'Hello {{customer_name}}'}]);
const invalid=JSON.stringify([{offset:7,subject:'Reminder',body:'{{unknown}}'}]);
await db.query("insert into billing_reminder_drafts(organization_id,templates) values ($1,$2),($3,$2)",[org,valid,other]);
await db.exec("set role authenticated");
await db.query("select set_config('test.uid',$1,false)",[admin]);
assert.deepEqual((await db.query("select organization_id from billing_reminder_drafts")).rows,[{organization_id:org}]);
await assert.rejects(db.query("update billing_reminder_drafts set templates=$1 where organization_id=$2",[invalid,org]));
await assert.rejects(db.query("update billing_reminder_drafts set minimum_days=0 where organization_id=$1",[org]));
assert.equal((await db.query("update billing_reminder_drafts set minimum_days=14 where organization_id=$1 returning organization_id",[other])).rows.length,0);
assert.equal((await db.query("update billing_reminder_drafts set minimum_days=14 where organization_id=$1 returning organization_id",[org])).rows.length,1);
await db.query("select set_config('test.uid',$1,false)",[employee]);
assert.equal((await db.query("select * from billing_reminder_drafts")).rows.length,0);
await db.query("select set_config('test.uid',$1,false)",[otherAdmin]);
assert.deepEqual((await db.query("select organization_id from billing_reminder_drafts")).rows,[{organization_id:other}]);
await db.exec("reset role; set role anon");
await assert.rejects(db.query("select * from billing_reminder_drafts"));
// Apply the account hold migration against a synthetic dealer/contact schema.
await db.exec(`reset role;
  create table organizations(id uuid primary key);
  create table contacts(id uuid primary key, organization_id uuid not null references organizations(id));
  grant select on contacts to authenticated;`);
const contact = '00000000-0000-0000-0000-000000000021';
const otherContact = '00000000-0000-0000-0000-000000000022';
await db.query('insert into organizations values ($1), ($2)', [org, other]);
await db.query('insert into contacts values ($1, $2), ($3, $4)', [contact, org, otherContact, other]);
await db.exec(readFileSync(new URL('../../supabase/migrations/20261201194000_billing_reminder_account_pauses.sql', import.meta.url), 'utf8'));

const pause = (dealer, account) => db.query(
  'insert into billing_reminder_account_pauses(organization_id, contact_id) values ($1, $2) on conflict do nothing',
  [dealer, account],
);
const holds = () => db.query('select organization_id, contact_id from billing_reminder_account_pauses');
const resume = (dealer, account) => db.query(
  'delete from billing_reminder_account_pauses where organization_id = $1 and contact_id = $2 returning contact_id',
  [dealer, account],
);

await db.exec('set role authenticated');
await db.query("select set_config('test.uid',$1,false)", [admin]);
await pause(org, contact);
await pause(org, contact);
await assert.rejects(pause(org, otherContact), /row-level security/);
await assert.rejects(pause(other, otherContact), /row-level security/);
assert.deepEqual((await holds()).rows, [{organization_id: org, contact_id: contact}]);
await assert.rejects(db.query('update billing_reminder_account_pauses set paused_at = now()'), /permission denied/);

await db.query("select set_config('test.uid',$1,false)", [otherAdmin]);
await pause(other, otherContact);
assert.deepEqual((await holds()).rows, [{organization_id: other, contact_id: otherContact}]);
assert.equal((await resume(org, contact)).rows.length, 0);

await db.query("select set_config('test.uid',$1,false)", [employee]);
assert.deepEqual((await holds()).rows, []);
await assert.rejects(pause(org, contact), /row-level security/);
assert.equal((await resume(org, contact)).rows.length, 0);

await db.query("select set_config('test.uid',$1,false)", [admin]);
assert.deepEqual((await resume(org, contact)).rows, [{ contact_id: contact }]);
assert.deepEqual((await holds()).rows, []);
await db.exec('reset role; set role anon');
await assert.rejects(holds(), /permission denied/);
await db.exec(`reset role;
  alter table contacts add column email text;
  create table pending_payments(organization_id uuid, contact_id uuid, payment_type text, status text);
  grant select on pending_payments to authenticated;`);
const clearContact = '00000000-0000-0000-0000-000000000023';
await db.query("update contacts set email = 'customer@example.test' where id = $1", [contact]);
await db.query("insert into contacts values ($1, $2, '  ')", [clearContact, org]);
await db.query(`insert into pending_payments values
  ($1, $2, 'invoice', 'awaiting_payment'),
  ($1, $2, 'invoice', 'awaiting_payment'),
  ($1, $3, 'invoice', 'complete'),
  ($1, $3, 'proposal', 'awaiting_payment'),
  ($4, $3, 'invoice', 'awaiting_payment')`, [org, contact, clearContact, other]);
await db.exec(readFileSync(new URL('../../supabase/migrations/20261201201500_billing_reminder_account_readiness.sql', import.meta.url), 'utf8'));

const readiness = (dealer, accounts) => db.query(
  'select * from billing_reminder_account_readiness($1, $2::uuid[]) order by contact_id',
  [dealer, accounts],
);
await db.exec('set role authenticated');
await db.query("select set_config('test.uid',$1,false)", [admin]);
await pause(org, contact);
const held = { contact_id: contact, organization_id: org, email_on_file: true, account_paused: true, pending_payment: true };
const clear = { contact_id: clearContact, organization_id: org, email_on_file: false, account_paused: false, pending_payment: false };
assert.deepEqual((await readiness(org, [otherContact, contact, contact, clearContact])).rows, [held, clear]);
assert.deepEqual((await readiness(org, [])).rows, []);
await assert.rejects(readiness(org, Array(101).fill(contact)), /Invalid account preview scope/);
await assert.rejects(readiness(org, null), /Invalid account preview scope/);
await assert.rejects(readiness(other, [otherContact]), /Dealer administrator access required/);
await resume(org, contact);
assert.deepEqual((await readiness(org, [contact])).rows, [{ ...held, account_paused: false }]);

await db.query("select set_config('test.uid',$1,false)", [employee]);
await assert.rejects(readiness(org, [contact]), /Dealer administrator access required/);
await db.exec('reset role; set role anon');
await assert.rejects(readiness(org, [contact]), /permission denied/);
await db.exec('reset role');
await db.exec(readFileSync(new URL('../../supabase/migrations/20261201211000_billing_reminder_confirmed_history.sql', import.meta.url), 'utf8'));
const insertHistory = (delivery, dealer, account, sent) => db.query(
  'insert into billing_reminder_confirmed_history values ($1, $2, $3, $4)',
  [delivery, dealer, account, sent],
);
const snapshot = (dealer, accounts) => db.query(
  'select * from billing_reminder_account_preview($1, $2::uuid[]) order by contact_id',
  [dealer, accounts],
);
const firstDelivery = '00000000-0000-0000-0000-000000000031';
const latestDelivery = '00000000-0000-0000-0000-000000000032';
const wrongDealerDelivery = '00000000-0000-0000-0000-000000000033';
const latestSent = '2026-12-01T02:00:00.000Z';
await insertHistory(firstDelivery, org, contact, '2026-11-27T02:00:00Z');
await insertHistory(latestDelivery, org, contact, latestSent);
await insertHistory(wrongDealerDelivery, other, contact, '2026-12-02T02:00:00Z');
await assert.rejects(insertHistory(latestDelivery, org, contact, latestSent), /duplicate key/);
await db.exec('set role authenticated');
await db.query("select set_config('test.uid',$1,false)", [admin]);
const snapshotRows = (await snapshot(org, [contact, clearContact, otherContact])).rows;
assert.deepEqual(snapshotRows.map(row => [row.contact_id, row.last_confirmed_sent_at?.toISOString() ?? null, row.pending_payment]), [
  [contact, latestSent, true],
  [clearContact, null, false],
]);
assert.equal((await db.query('select * from billing_reminder_confirmed_history')).rows.length, 2);
await assert.rejects(insertHistory('00000000-0000-0000-0000-000000000034', org, contact, latestSent), /permission denied/);
await assert.rejects(snapshot(other, [contact]), /Dealer administrator access required/);
await db.query("select set_config('test.uid',$1,false)", [otherAdmin]);
assert.deepEqual((await db.query('select * from billing_reminder_confirmed_history')).rows, []);
await db.query("select set_config('test.uid',$1,false)", [employee]);
await assert.rejects(snapshot(org, [contact]), /Dealer administrator access required/);
await db.exec('reset role; set role anon');
await assert.rejects(snapshot(org, [contact]), /permission denied/);
await db.exec(`reset role;
  create table invoices(id uuid primary key, organization_id uuid, contact_id uuid);
  grant select on invoices to authenticated;`);
await db.exec(readFileSync(new URL('../../supabase/migrations/20261201231000_billing_reminder_invoice_stages.sql', import.meta.url), 'utf8'));
const priorInvoice = '00000000-0000-0000-0000-000000000051';
const foreignInvoice = '00000000-0000-0000-0000-000000000052';
await db.query('insert into invoices values ($1,$2,$3),($4,$5,$3)', [priorInvoice,org,contact,foreignInvoice,other]);
await db.query('insert into billing_reminder_confirmed_invoice_stages values ($1,$2,15),($3,$2,7),($1,$4,30)', [firstDelivery,priorInvoice,latestDelivery,foreignInvoice]);
const stages = dealer => db.query('select * from billing_reminder_invoice_stages($1,$2::uuid[])', [dealer,[priorInvoice,foreignInvoice]]);
await db.exec('set role authenticated');
await db.query("select set_config('test.uid',$1,false)", [admin]);
assert.deepEqual((await stages(org)).rows, [{ invoice_id: priorInvoice, last_stage_offset: 15 }]);
assert.deepEqual((await stages(other)).rows, []);
await db.query("select set_config('test.uid',$1,false)", [employee]);
assert.deepEqual((await stages(org)).rows, []);
await db.exec('reset role; set role anon');
await assert.rejects(stages(org), /permission denied/);
await db.exec('reset role');
await db.exec(readFileSync(new URL('../../supabase/migrations/20261202110500_billing_reminder_invoice_holds.sql', import.meta.url), 'utf8'));
const holdInvoice = (invoice, dealer) => db.query(
  'insert into billing_reminder_invoice_holds(invoice_id, organization_id) values ($1,$2) on conflict do nothing',
  [invoice,dealer],
);
const invoiceHolds = () => db.query('select invoice_id from billing_reminder_invoice_holds');
await db.exec('set role authenticated');
await db.query("select set_config('test.uid',$1,false)", [admin]);
await holdInvoice(priorInvoice, org);
await holdInvoice(priorInvoice, org);
await assert.rejects(holdInvoice(foreignInvoice, org), /row-level security/);
assert.deepEqual((await invoiceHolds()).rows, [{ invoice_id: priorInvoice }]);
await db.query("select set_config('test.uid',$1,false)", [otherAdmin]);
assert.deepEqual((await invoiceHolds()).rows, []);
assert.equal((await db.query('delete from billing_reminder_invoice_holds returning invoice_id')).rows.length, 0);
await db.query("select set_config('test.uid',$1,false)", [employee]);
await assert.rejects(holdInvoice(priorInvoice, org), /row-level security/);
assert.deepEqual((await invoiceHolds()).rows, []);
await db.query("select set_config('test.uid',$1,false)", [admin]);
assert.deepEqual((await db.query('delete from billing_reminder_invoice_holds returning invoice_id')).rows, [{ invoice_id: priorInvoice }]);
await db.exec('reset role; set role anon');
await assert.rejects(invoiceHolds(), /permission denied/);
await db.exec(`reset role;
  alter table invoices add column amount_due numeric default 100,
  add column status text default 'sent', add column portal_visible boolean default true,
  add column security_billing_cycle_id uuid;`);
await db.exec(readFileSync(new URL('../../supabase/migrations/20261202120500_billing_reminder_dry_run_candidates.sql', import.meta.url), 'utf8'));
await db.query('delete from pending_payments where organization_id = $1 and contact_id = $2',[org,contact]);
const dryRun = () => db.query('select * from billing_reminder_dry_run_candidates($1,$2::uuid[])',[org,[priorInvoice,foreignInvoice]]);
await db.exec('set role authenticated');
await db.query("select set_config('test.uid',$1,false)", [admin]);
assert.deepEqual((await dryRun()).rows,[{invoice_id:priorInvoice,contact_id:contact,amount_due:'100',last_stage_offset:15}]);
await holdInvoice(priorInvoice,org);
assert.deepEqual((await dryRun()).rows,[]);
await db.exec('reset role');
await db.query('delete from billing_reminder_invoice_holds');
await db.query("insert into pending_payments values ($1,$2,'invoice','awaiting_payment')",[org,contact]);
await db.exec('set role authenticated');
assert.deepEqual((await dryRun()).rows,[]);
await db.exec('reset role');
await db.query('delete from pending_payments where organization_id = $1 and contact_id = $2',[org,contact]);
await db.query("update invoices set amount_due = 0, status = 'paid' where id = $1",[priorInvoice]);
await db.exec('set role authenticated');
assert.deepEqual((await dryRun()).rows,[]);
await db.query("select set_config('test.uid',$1,false)", [employee]);
await assert.rejects(dryRun(), /Dealer administrator access required/);
await db.exec(`reset role;
  alter table organizations add column timezone text default 'America/Chicago';
  grant select on organizations to authenticated;
  alter table invoices add column invoice_date date default current_date - 100,
  add column due_date date default current_date - 90;`);
await db.exec(readFileSync(new URL('../../supabase/migrations/20261202124500_billing_reminder_dry_run_timing.sql', import.meta.url), 'utf8'));
await db.query("update invoices set amount_due=100,status='sent' where id=$1",[priorInvoice]);
await db.query('update billing_reminder_drafts set templates=$1 where organization_id=$2',
  [JSON.stringify([{offset:60,subject:'Review',body:'Review balance'}]),org]);
await db.query("update billing_reminder_confirmed_history set sent_at = now() - interval '45 days' where organization_id=$1",[org]);
const timing = () => db.query('select * from billing_reminder_dry_run_timing($1,$2::uuid[])',[org,[priorInvoice,foreignInvoice]]);
await db.exec('set role authenticated');
await db.query("select set_config('test.uid',$1,false)", [admin]);
assert.deepEqual((await timing()).rows.map(row => [row.invoice_id,row.stage_offset,row.timing_status,row.requires_internal_review]),
  [[priorInvoice,60,'timing-clear',true]]);
await db.exec('reset role');
await db.query("update billing_reminder_confirmed_history set sent_at=now() where organization_id=$1",[org]);
await db.exec('set role authenticated');
assert.equal((await timing()).rows[0].timing_status,'cadence-hold');
await db.exec('reset role');
await db.query("update billing_reminder_confirmed_invoice_stages set stage_offset=60 where invoice_id=$1",[priorInvoice]);
await db.exec('set role authenticated');
assert.deepEqual((await timing()).rows,[]);
await db.exec('reset role');
await db.exec(readFileSync(new URL('../../supabase/migrations/20261202132000_billing_reminder_account_dry_run.sql', import.meta.url), 'utf8'));
const secondInvoice = '00000000-0000-0000-0000-000000000053';
await db.query("insert into invoices (id,organization_id,contact_id,amount_due) values ($1,$2,$3,24.57)",[secondInvoice,org,contact]);
await db.query('delete from billing_reminder_confirmed_invoice_stages where invoice_id=$1',[priorInvoice]);
const accountDryRun = () => db.query('select * from billing_reminder_account_dry_run($1,$2::uuid[])',[org,[secondInvoice,priorInvoice,priorInvoice,foreignInvoice]]);
await db.exec('set role authenticated');
const grouped = (await accountDryRun()).rows;
assert.equal(grouped.length,1);
assert.deepEqual(grouped[0].invoice_ids,[priorInvoice,secondInvoice]);
assert.equal(grouped[0].amount_due,'124.57');
assert.equal(grouped[0].outcome,'internal-review');
await holdInvoice(secondInvoice,org);
assert.deepEqual((await accountDryRun()).rows[0].invoice_ids,[priorInvoice]);
await db.query("select set_config('test.uid',$1,false)", [otherAdmin]);
await assert.rejects(accountDryRun(), /Dealer administrator access required/);
await db.exec('reset role');
await db.exec(readFileSync(new URL('../../supabase/migrations/20261202134500_billing_reminder_message_dry_run.sql', import.meta.url), 'utf8'));
const messageDryRun = () => db.query('select * from billing_reminder_message_dry_run($1,$2::uuid[])',[org,[priorInvoice,secondInvoice,foreignInvoice]]);
await db.exec('set role authenticated');
await db.query("select set_config('test.uid',$1,false)", [admin]);
const messages = (await messageDryRun()).rows;
assert.equal(messages.length, 1);
assert.equal(messages[0].template_subject, 'Review');
assert.equal(messages[0].template_body, 'Review balance');
assert.equal(messages[0].amount_due, '100');
await db.query("select set_config('test.uid',$1,false)", [otherAdmin]);
await assert.rejects(messageDryRun(), /Dealer administrator access required/);
// Exercise the queue as a trusted backend and as each client-facing role.
await db.exec('reset role; alter role service_role bypassrls');
await db.exec(readFileSync(new URL('../../supabase/migrations/20261202143000_billing_reminder_delivery_queue.sql', import.meta.url), 'utf8'));

const enqueue = (dealer, account, date) => db.query(
  `insert into billing_reminder_delivery_queue(organization_id, contact_id, cadence_date)
   values ($1, $2, $3)
   on conflict (organization_id, contact_id, cadence_date) do nothing
   returning cadence_date`,
  [dealer, account, date],
);

await db.exec('set role service_role');
assert.equal((await enqueue(org, contact, '2026-12-02')).rows.length, 1);
assert.equal((await enqueue(org, contact, '2026-12-02')).rows.length, 0);
assert.equal((await enqueue(org, contact, '2026-12-03')).rows.length, 1);
assert.equal((await enqueue(other, otherContact, '2026-12-02')).rows.length, 1);
await assert.rejects(enqueue(org, otherContact, '2026-12-03'), { code: '23503' });
await assert.rejects(db.query('update billing_reminder_delivery_queue set queued_at = now()'), { code: '42501' });
for (const role of ['anon', 'authenticated']) {
  await db.exec(`set role ${role}`);
  await assert.rejects(db.query('select * from billing_reminder_delivery_queue'), { code: '42501' });
  await assert.rejects(enqueue(org, contact, '2026-12-04'), { code: '42501' });
}
await db.exec('reset role');
await db.exec(readFileSync(new URL('../../supabase/migrations/20261202144500_billing_reminder_queue_recheck.sql', import.meta.url), 'utf8'));
await db.query('delete from billing_reminder_delivery_queue');
const [{ today, yesterday }] = (await db.query(`select
  timezone('America/Chicago', now())::date::text as today,
  (timezone('America/Chicago', now())::date - 1)::text as yesterday`)).rows;
const recheck = (dealer = org, account = contact, date = today) =>
  db.query('select * from billing_reminder_queue_recheck($1,$2,$3)', [dealer, account, date]);
await db.exec('set role service_role');
assert.deepEqual((await recheck()).rows, []);
await enqueue(org, contact, today);
await enqueue(org, contact, yesterday);
assert.deepEqual((await recheck(org, contact, yesterday)).rows, []);
assert.deepEqual((await recheck(other, contact)).rows, []);
assert.deepEqual((await recheck()).rows, []); // Internal review stage.
await db.exec('reset role');
await db.query('update billing_reminder_drafts set templates=$1 where organization_id=$2',
  [JSON.stringify([{offset:30,subject:'Reminder',body:'Balance due'}]),org]);
await db.exec('set role service_role');
assert.deepEqual((await recheck()).rows, []); // Cadence hold.
await db.exec('reset role');
await db.query("update billing_reminder_confirmed_history set sent_at=now()-interval '45 days' where organization_id=$1",[org]);
await db.query('update invoices set amount_due=23.45 where id=$1',[priorInvoice]);
await db.exec('set role service_role');
assert.deepEqual((await recheck()).rows, [{
  invoice_ids:[priorInvoice], amount_due:'23.45', stage_offset:30,
  template_subject:'Reminder', template_body:'Balance due',
}]); // Existing invoice hold excludes secondInvoice.
await db.exec('reset role');
await pause(org, contact);
await db.exec('set role service_role');
assert.deepEqual((await recheck()).rows, []);
await db.exec('reset role');
await resume(org, contact);
await db.query("insert into pending_payments values ($1,$2,'invoice','awaiting_payment')",[org,contact]);
await db.exec('set role service_role');
assert.deepEqual((await recheck()).rows, []);
await db.exec('reset role');
await db.query('delete from pending_payments where organization_id=$1 and contact_id=$2',[org,contact]);
await db.query("update invoices set amount_due=0,status='paid' where id=$1",[priorInvoice]);
await db.exec('set role service_role');
assert.deepEqual((await recheck()).rows, []);
await db.exec('set role authenticated');
await assert.rejects(recheck(), { code: '42501' });
await db.exec('reset role');
await db.exec(readFileSync(new URL('../../supabase/migrations/20261202150000_billing_reminder_claim.sql', import.meta.url), 'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/20261202152500_billing_reminder_confirm_delivery.sql', import.meta.url), 'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/20261202154500_billing_reminder_store_acknowledgment.sql', import.meta.url), 'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/20261202161000_billing_reminder_unresolved_claim_guard.sql', import.meta.url), 'utf8'));
const claim = (date = today) =>
  db.query('select * from billing_reminder_claim($1,$2,$3)', [org, contact, date]);
await db.exec('set role service_role');
assert.deepEqual((await claim()).rows, []); // Paid before the first claim.
assert.equal((await db.query('select count(*)::int as count from billing_reminder_delivery_queue where claimed_at is not null')).rows[0].count, 0);
await db.exec('reset role');
await db.query("update invoices set amount_due=23.45,status='sent' where id=$1",[priorInvoice]);
await db.query('delete from billing_reminder_invoice_holds where invoice_id=$1',[secondInvoice]);
await db.query('update invoices set due_date=current_date-20 where id=$1',[secondInvoice]);
await db.query('update billing_reminder_drafts set templates=$1 where organization_id=$2',
  [JSON.stringify([{offset:15,subject:'First reminder',body:'Balance due'},
    {offset:30,subject:'Reminder',body:'Balance due'}]),org]);
await db.exec('set role service_role');
assert.deepEqual((await claim(yesterday)).rows, []);
await db.query('update billing_reminder_delivery_queue set claimed_at = now() where organization_id=$1 and contact_id=$2 and cadence_date=$3',[org,contact,yesterday]);
assert.deepEqual((await claim()).rows, []);
await assert.rejects(db.query('update billing_reminder_delivery_queue set claimed_at = now() where organization_id=$1 and contact_id=$2 and cadence_date=$3',[org,contact,today]), { code: '23505' });
await db.exec('reset role');
await db.query('update billing_reminder_delivery_queue set confirmed_delivery_id = $1 where organization_id=$2 and contact_id=$3 and cadence_date=$4',
  ['00000000-0000-0000-0000-000000000071',org,contact,yesterday]);
await db.exec('set role service_role');
const eligible = (await recheck()).rows;
assert.equal(eligible.length, 1);
const claims = await Promise.all([claim(), claim()]);
assert.deepEqual(claims.flatMap(result => result.rows), eligible);
await db.exec('set role authenticated');
await assert.rejects(claim(), { code: '42501' });
await db.exec('reset role');
const deliveryId = '00000000-0000-0000-0000-000000000061';
const differentDelivery = '00000000-0000-0000-0000-000000000062';
const [{ sentAt }] = (await db.query('select clock_timestamp()::text as "sentAt"')).rows;
const confirm = (dealer = org, account = contact, date = today, id = deliveryId) =>
  db.query('select billing_reminder_confirm_delivery($1,$2,$3,$4,$5) as confirmed',
    [dealer, account, date, id, sentAt]);
await assert.rejects((async () => {
  await db.exec('set role authenticated');
  await confirm();
})(), { code: '42501' });
await db.exec('reset role');
const storeAcknowledgment = (dealer = org, date = today, id = deliveryId) =>
  db.query('select billing_reminder_store_acknowledgment($1,$2,$3,$4,$5) as stored',
    [dealer, contact, date, id, sentAt]);
await db.exec('set role authenticated');
await assert.rejects(storeAcknowledgment(), { code: '42501' });
await db.exec('set role service_role');
assert.equal((await storeAcknowledgment(other)).rows[0].stored, false);
assert.equal((await storeAcknowledgment(org, yesterday)).rows[0].stored, false);
assert.equal((await storeAcknowledgment()).rows[0].stored, true);
assert.equal((await storeAcknowledgment()).rows[0].stored, true);
assert.equal((await storeAcknowledgment(org, today, differentDelivery)).rows[0].stored, false);
const storedAcknowledgments = await db.query(
  'select acknowledged_delivery_id from billing_reminder_delivery_queue where confirmed_delivery_id is null and acknowledged_delivery_id is not null');
assert.deepEqual(storedAcknowledgments.rows, [{ acknowledged_delivery_id: deliveryId }]);
assert.equal((await confirm(org, contact, today, differentDelivery)).rows[0].confirmed, false);
assert.equal((await confirm(other)).rows[0].confirmed, false);
assert.equal((await confirm(org, contact, yesterday)).rows[0].confirmed, false);
assert.equal((await confirm()).rows[0].confirmed, true);
assert.equal((await confirm()).rows[0].confirmed, true);
assert.equal((await confirm(org, contact, today, differentDelivery)).rows[0].confirmed, false);
assert.deepEqual((await db.query('select invoice_id,stage_offset from billing_reminder_confirmed_invoice_stages where delivery_id=$1 order by invoice_id',[deliveryId])).rows,
  [{ invoice_id:priorInvoice, stage_offset:30 }, { invoice_id:secondInvoice, stage_offset:15 }]);
assert.equal((await db.query('select count(*)::int as count from billing_reminder_confirmed_history where delivery_id=$1',[deliveryId])).rows[0].count, 1);
// Exercise first-reminder delivery with real database RPCs and a transport that only returns a fixture receipt.
await db.exec('reset role');
await db.exec(readFileSync(new URL('../../supabase/migrations/20261202162000_billing_reminder_first_cadence.sql', import.meta.url), 'utf8'));
const pilotContact = '00000000-0000-0000-0000-000000000081';
const pilotInvoice = '00000000-0000-0000-0000-000000000082';
const secondPilotInvoice = '00000000-0000-0000-0000-000000000084';
const paidPilotInvoice = '00000000-0000-0000-0000-000000000085';
const pilotDelivery = '00000000-0000-0000-0000-000000000083';
await db.query("insert into contacts(id, organization_id, email) values ($1,$2,'fixture@example.test')",[pilotContact,org]);
await db.query('insert into invoices(id, organization_id, contact_id, due_date) values ($1,$2,$3,$4::date-16)',[pilotInvoice,org,pilotContact,today]);
const pilotIntent = { organizationId:org, contactId:pilotContact, cadenceDate:today };
const pilotKey = [org,pilotContact,today];
const pilotRpc = (name, receipt) => db.query(
  `select public.${name}($1,$2,$3,$4,$5) as accepted`,
  [...pilotKey, receipt.deliveryId, receipt.sentAt],
).then(result => result.rows[0].accepted);
let attempts = 0;
const pilotDependencies = {
  claim: async () => {
    const [row] = (await db.query('select * from billing_reminder_claim($1,$2,$3)',pilotKey)).rows;
    return row && { invoiceIds:row.invoice_ids, amountDue:row.amount_due, stageOffset:row.stage_offset,
      subjectTemplate:row.template_subject, bodyTemplate:row.template_body };
  },
  deliver: async (scope, message, key) => {
    attempts++;
    assert.deepEqual(scope, pilotIntent);
    assert.deepEqual([...message.invoiceIds].sort(), [pilotInvoice, secondPilotInvoice]);
    assert.equal(message.stageOffset, 15);
    assert.equal(Number(message.amountDue),50,'Transport consolidates only current outstanding balances');
    assert.equal(key, `billing-reminder/${org}/${pilotContact}/${today}`);
    const [{ sentAt }] = (await db.query('select clock_timestamp()::text as "sentAt"')).rows;
    return { deliveryId:pilotDelivery, sentAt };
  },
  storeAcknowledgment: (_, receipt) => pilotRpc('billing_reminder_store_acknowledgment', receipt),
  confirm: (_, receipt) => pilotRpc('billing_reminder_confirm_delivery', receipt),
};
await db.exec('set role service_role');
await enqueue(org,pilotContact,today);
assert.equal(await deliverClaimedBillingReminder(pilotIntent,pilotDependencies), 'skipped'); // No catch-up.
await db.exec('reset role');
await db.query('update invoices set due_date=$1::date-15 where id=$2',[today,pilotInvoice]);
await pause(org,pilotContact);
await db.exec('set role service_role');
assert.equal(await deliverClaimedBillingReminder(pilotIntent,pilotDependencies), 'skipped');
await db.exec('reset role');
await resume(org,pilotContact);
await db.query("update invoices set amount_due=0,status='paid' where id=$1",[pilotInvoice]);
await db.exec('set role service_role');
assert.equal(await deliverClaimedBillingReminder(pilotIntent,pilotDependencies), 'skipped');
assert.equal(attempts,0,'A payment after enqueue suppresses transport');
await db.exec('reset role');
await db.query("update invoices set amount_due=37.50,status='partial' where id=$1",[pilotInvoice]);
await db.exec('set role service_role');
await db.exec('reset role');
await db.query(`insert into invoices(id,organization_id,contact_id,due_date,amount_due,status)
  values ($1,$3,$4,$5::date-15,12.50,'partial'), ($2,$3,$4,$5::date-15,0,'paid')`,
  [secondPilotInvoice,paidPilotInvoice,org,pilotContact,today]);
await db.exec('set role service_role');
let retainedReceipt;
await assert.rejects(deliverClaimedBillingReminder(pilotIntent,{
  ...pilotDependencies, confirm: async () => { throw new Error('Simulated history outage'); },
}), error => {
  retainedReceipt = error.acknowledgment;
  return retainedReceipt?.deliveryId === pilotDelivery;
});
assert.equal((await db.query(
  'select acknowledged_delivery_id from billing_reminder_delivery_queue where organization_id=$1 and contact_id=$2 and cadence_date=$3',pilotKey,
)).rows[0].acknowledged_delivery_id,pilotDelivery);
await reconcileBillingReminderDelivery(pilotIntent,retainedReceipt,pilotDependencies);
assert.equal(await deliverClaimedBillingReminder(pilotIntent,pilotDependencies), 'skipped');
assert.equal(attempts,1);
assert.deepEqual((await db.query(
  'select invoice_id,stage_offset from billing_reminder_confirmed_invoice_stages where delivery_id=$1',[pilotDelivery],
)).rows.sort((a,b)=>a.invoice_id.localeCompare(b.invoice_id)),[
  { invoice_id:pilotInvoice, stage_offset:15 },
  { invoice_id:secondPilotInvoice, stage_offset:15 },
]);
await db.close();
console.log('Billing draft migration and role fixture passed');
