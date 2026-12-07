import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
test('credit drafts enforce tenant ownership, revision, source pricing and tax evidence',async()=>{
 const db=new PGlite();
 try{
 await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
 CREATE TABLE organizations(id uuid PRIMARY KEY);
 CREATE TABLE mjv_pay_connect_accounts(organization_id uuid,stripe_account_id text,environment text);
 CREATE TABLE profiles(id uuid PRIMARY KEY,organization_id uuid,role text,is_active boolean);
 CREATE TABLE contacts(id uuid PRIMARY KEY,organization_id uuid);
 CREATE TABLE products(id uuid PRIMARY KEY,organization_id uuid);
 CREATE TABLE invoices(id uuid PRIMARY KEY,qbo_invoice_id text,invoice_number text,organization_id uuid,contact_id uuid,status text,subtotal numeric,tax_amount numeric,total numeric);
 ALTER TABLE invoices ADD COLUMN tax_snapshot_id uuid, ADD COLUMN tax_override boolean, ADD COLUMN amount_due numeric, ADD COLUMN amount_paid numeric DEFAULT 0;
 CREATE TABLE tax_snapshots(id uuid PRIMARY KEY,transaction_type text,transaction_id uuid,taxjar_verified_at timestamptz,sales_tax numeric,taxable_subtotal numeric);
 CREATE TABLE invoice_line_items(id uuid PRIMARY KEY,invoice_id uuid,product_id uuid,quantity numeric,unit_price numeric,is_taxable boolean);
 INSERT INTO organizations VALUES ('${id(1)}'),('${id(2)}');
 INSERT INTO profiles VALUES ('${id(3)}','${id(1)}','admin',true),('${id(4)}','${id(2)}','admin',true),('${id(5)}','${id(1)}','tech',true);
 INSERT INTO contacts VALUES ('${id(6)}','${id(1)}'),('${id(7)}','${id(2)}');
 INSERT INTO products VALUES ('${id(8)}','${id(1)}');
 INSERT INTO invoices(id,organization_id,contact_id,status,subtotal,tax_amount,total) VALUES ('${id(9)}','${id(1)}','${id(6)}','sent',100,9,109);
 INSERT INTO invoice_line_items VALUES ('${id(10)}','${id(9)}','${id(8)}',2,50,true);
 GRANT USAGE ON SCHEMA auth TO authenticated;
 GRANT SELECT ON profiles TO authenticated;
 `);
 for(const file of ['20261206200000_credit_memo_drafts.sql','20261206201000_credit_memo_original_lines.sql','20261206202000_credit_memo_partial_tax.sql','20261206203000_customer_credit_ledger.sql','20261206204000_customer_credit_external_refs.sql','20261206205000_credit_memo_issue.sql','20261206206000_customer_credit_applications.sql','20261206207000_invoice_credit_balance.sql','20261206208000_credit_application_reversals.sql','20261206209000_manual_customer_advance.sql','20261206210000_electronic_customer_advance.sql','20261206211000_credit_checkout_binding.sql','20261206212000_credit_checkout_sandbox_access.sql','20261206213000_credit_checkout_payment_method.sql','20261206214000_credit_checkout_cancellation.sql','20261206215000_credit_provider_reversals.sql','20261206216000_credit_finance_activity.sql','20261206217000_credit_finance_actions.sql','20261206218000_credit_qbo_export.sql','20261206219000_credit_qbo_applications.sql','20261206220000_credit_application_sources.sql','20261206221000_credit_qbo_advance_application.sql','20261206222000_credit_qbo_reversal.sql','20261206223000_credit_refund_requests.sql'])await db.exec(await readFile(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8'));
 const user=async n=>{await db.exec("RESET ROLE; SET test.uid='"+id(n)+"'; SET ROLE authenticated")};
 const line={description:'Product',quantity:2,unit_price:50,item_type:'material',product_id:id(8),source_line_id:id(10),is_taxable:true};
 const doc={contact_id:id(6),original_invoice_id:id(9),memo_date:'2026-12-06',kind:'adjustment',disposition:'account',lines:[line]};
 const save=async(d=doc,key=null,revision=null)=>(await db.query('SELECT public.save_credit_memo_draft($1,$2,$3::jsonb) AS id',[key,revision,JSON.stringify(d)])).rows[0].id;
 await user(3);
 const key=await save();
 let row=(await db.query('SELECT * FROM credit_memos WHERE id=$1',[key])).rows[0];
 assert.equal(Number(row.tax_amount),9);assert.equal(row.tax_review_required,false);
 await assert.rejects(save({...doc,lines:[{...line,quantity:3}]}),/Original invoice line mismatch/);
 await assert.rejects(save({...doc,lines:[{...line,unit_price:49}]}),/Original invoice line mismatch/);
 await assert.rejects(save({...doc,lines:[line,line]}),/Duplicate original invoice line/);
 await assert.rejects(save({...doc,contact_id:id(7)}),/Customer unavailable/);
 await assert.rejects(db.query("UPDATE credit_memos SET subtotal=1"),/permission denied/);
 await save({...doc,lines:[{...line,quantity:1}]},key,1);
 row=(await db.query('SELECT * FROM credit_memos WHERE id=$1',[key])).rows[0];
 assert.equal(Number(row.subtotal),50);assert.equal(row.tax_review_required,true);assert.equal(row.tax_amount,null);
 await assert.rejects(save(doc,key,1),/Draft changed/);
 const advance=await save({...doc,kind:'advance',original_invoice_id:'',lines:[{description:'Deposit',quantity:1,unit_price:200,item_type:'advance',is_taxable:false}]});
 row=(await db.query('SELECT * FROM credit_memos WHERE id=$1',[advance])).rows[0];assert.equal(Number(row.tax_amount),0);
 await assert.rejects(save({...doc,kind:'advance',lines:[{description:'Deposit',quantity:1,unit_price:200,item_type:'advance',is_taxable:false}]}),/Advance payment cannot carry invoice tax/);
 await db.exec('RESET ROLE; UPDATE invoices SET tax_amount=0,total=100');
 await user(3);
 const zero=await save({...doc,lines:[{...line,quantity:1}]});
 row=(await db.query('SELECT * FROM credit_memos WHERE id=$1',[zero])).rows[0];assert.equal(Number(row.tax_amount),0);assert.equal(row.tax_review_required,false);
 await db.exec('RESET ROLE; UPDATE invoices SET tax_amount=9,total=109; UPDATE invoice_line_items SET is_taxable=false');
 await user(3);
 const exempt=await save({...doc,lines:[{...line,quantity:1,is_taxable:false}]});
 row=(await db.query('SELECT * FROM credit_memos WHERE id=$1',[exempt])).rows[0];assert.equal(row.tax_amount,null);assert.equal(row.tax_review_required,true);
 await db.exec(`RESET ROLE; UPDATE invoice_line_items SET is_taxable=true; INSERT INTO tax_snapshots VALUES ('${id(11)}','invoice','${id(9)}',now(),9,100); UPDATE invoices SET tax_snapshot_id='${id(11)}'`);
 await user(3);
 const verified=await save({...doc,lines:[{...line,quantity:1}]});
 row=(await db.query('SELECT * FROM credit_memos WHERE id=$1',[verified])).rows[0];assert.equal(Number(row.tax_amount),4.5);assert.equal(row.tax_review_required,false);
 await db.exec('RESET ROLE; UPDATE invoices SET tax_override=true');await user(3);
 const override=await save({...doc,lines:[{...line,quantity:1}]});
 row=(await db.query('SELECT * FROM credit_memos WHERE id=$1',[override])).rows[0];assert.equal(row.tax_review_required,true);
 await db.exec(`RESET ROLE; INSERT INTO customer_credit_entries(organization_id,contact_id,credit_memo_id,entry_kind,amount_cents,source_key) VALUES ('${id(1)}','${id(6)}','${key}','adjustment',5000,'fixture-credit')`);
 await user(3);
 assert.equal(Number((await db.query('SELECT read_customer_credit_balance($1) AS balance',[id(6)])).rows[0].balance),5000);
 await assert.rejects(db.query('SELECT * FROM customer_credit_entries'),/permission denied/);
 await db.exec('RESET ROLE');
 const debit=(amount,key)=>db.query("INSERT INTO customer_credit_entries(organization_id,contact_id,entry_kind,amount_cents,source_key) VALUES ($1,$2,'application',$3,$4)",[id(1),id(6),amount,key]);
 await assert.rejects(debit(-5001,'overdraw'),/Insufficient customer credit/);
 await debit(-2000,'apply-1');
 await assert.rejects(debit(-2000,'apply-1'),/duplicate key/);
 await assert.rejects(db.exec('DELETE FROM customer_credit_entries'),/append only/);
 await user(3);
 assert.equal(Number((await db.query('SELECT read_customer_credit_balance($1) AS balance',[id(6)])).rows[0].balance),3000);
 await db.exec('RESET ROLE');
 const entry=(await db.query("SELECT id FROM customer_credit_entries WHERE source_key='fixture-credit'")).rows[0].id;
 const link=(org,system,account,type,ref)=>db.query("INSERT INTO customer_credit_external_refs(entry_id,organization_id,system,environment,account_ref,object_type,object_ref) VALUES ($1,$2,$3,'sandbox',$4,$5,$6)",[entry,org,system,account,type,ref]);
 await link(id(1),'stripe','acct_fixture','payment','pi_fixture');
 await link(id(1),'quickbooks_accounting','realm_fixture','credit_memo','123');
 await assert.rejects(link(id(2),'quickbooks_accounting','realm_other','credit_memo','123'),/Credit entry unavailable/);
 await assert.rejects(link(id(1),'stripe','acct_fixture','payment','pi_other'),/duplicate key/);
 await assert.rejects(db.exec('DELETE FROM customer_credit_external_refs'),/immutable/);
 await user(3);
 assert.equal(Number((await db.query('SELECT read_customer_credit_balance($1) AS balance',[id(6)])).rows[0].balance),3000);
 await assert.rejects(db.query('SELECT * FROM customer_credit_external_refs'),/permission denied/);
 await user(4);
 await assert.rejects(db.query('SELECT read_customer_credit_balance($1)',[id(6)]),/Customer unavailable/);
 assert.equal((await db.query('SELECT * FROM credit_memos')).rows.length,0);
 await assert.rejects(save(),/Customer unavailable/);
 await user(5);await assert.rejects(save(),/Finance access required/);
 await user(3);
 const full=await save();
 await assert.rejects(db.query('SELECT issue_credit_memo_internal($1,$2,1,$3)',[id(1),full,id(3)]),/permission denied/);
 await db.exec('RESET ROLE');
 const issue=(memo,rev=1)=>db.query('SELECT issue_credit_memo_internal($1,$2,$3,$4) AS id',[id(1),memo,rev,id(3)]);
 await assert.rejects(issue(override),/Verified original tax/);
 await assert.rejects(issue(advance),/not eligible/);
 await assert.rejects(issue(full,2),/not eligible/);
 const issued=(await issue(full)).rows[0].id;
 assert.equal((await issue(full)).rows[0].id,issued);
 assert.equal(Number((await db.query('SELECT amount_cents FROM customer_credit_entries WHERE id=$1',[issued])).rows[0].amount_cents),10900);
 await assert.rejects(db.query("UPDATE credit_memos SET notes='changed' WHERE id=$1",[full]),/immutable/);
 await user(3);
 const duplicate=await save();
 await db.exec('RESET ROLE');
 await assert.rejects(issue(duplicate),/credit cap exceeded/);
 assert.equal((await db.query('SELECT status FROM credit_memos WHERE id=$1',[duplicate])).rows[0].status,'draft');
 await db.exec('UPDATE invoices SET amount_due=60,amount_paid=49');
 const allocate=(cents,request)=>db.query('SELECT allocate_customer_credit_internal($1,$2,$3,$4,$5) AS id',[id(1),id(9),cents,id(request),id(3)]);
 await assert.rejects(allocate(1000,20),/Credit allocation disabled/);
 await db.exec("SET mjv.isolated_payment_test_database='on'");
 const allocation=(await allocate(2500,20)).rows[0].id;
 assert.equal((await allocate(2500,20)).rows[0].id,allocation);
 await assert.rejects(allocate(2501,20),/replay mismatch/);
 await assert.rejects(allocate(3501,21),/exceeds invoice balance/);
 const second=(await allocate(3500,21)).rows[0].id;
 assert.equal(Number((await db.query('SELECT sum(amount_cents) AS cents FROM customer_credit_applications')).rows[0].cents),6000);
 assert.equal(Number((await db.query('SELECT amount_due FROM invoices')).rows[0].amount_due),0);
 assert.equal(Number((await db.query('SELECT amount_paid FROM invoices')).rows[0].amount_paid),49);
 await db.exec('UPDATE invoices SET amount_paid=39,amount_due=70');
 assert.equal(Number((await db.query('SELECT amount_due FROM invoices')).rows[0].amount_due),10);
 await assert.rejects(db.exec('UPDATE invoices SET amount_paid=50'),/requires review/);
 await assert.rejects(db.exec('DELETE FROM customer_credit_applications'),/immutable/);
 const reverse=(entry,reason='Wrong invoice')=>db.query('SELECT reverse_customer_credit_application_internal($1,$2,$3,$4) AS id',[id(1),entry,id(3),reason]);
 const reversal=(await reverse(allocation)).rows[0].id;
 assert.equal((await reverse(allocation)).rows[0].id,reversal);
 await assert.rejects(reverse(allocation,'Different reason'),/replay mismatch/);
 assert.equal(Number((await db.query('SELECT amount_due FROM invoices')).rows[0].amount_due),35);
 await reverse(second);
 assert.equal(Number((await db.query('SELECT amount_due FROM invoices')).rows[0].amount_due),70);
 assert.equal(Number((await db.query('SELECT credit_applied_amount FROM invoices')).rows[0].credit_applied_amount),0);
 await assert.rejects(db.exec('DELETE FROM customer_credit_application_reversals'),/immutable/);
 const receive=(method='check',ref='CHECK-123',revision=1)=>db.query('SELECT receive_manual_customer_advance_internal($1,$2,$3,$4,$5,current_date,$6) AS id',[id(1),advance,revision,id(3),method,ref]);
 await assert.rejects(receive('check',''),/Invalid advance receipt/);
 await assert.rejects(receive('card','123'),/Invalid advance receipt/);
 await assert.rejects(receive('check','CHECK-123',2),/draft changed/);
 const received=(await receive()).rows[0].id;
 assert.equal((await receive()).rows[0].id,received);
 await assert.rejects(receive('cash',''),/replay mismatch/);
 assert.equal(Number((await db.query('SELECT amount_cents FROM customer_credit_entries WHERE id=$1',[received])).rows[0].amount_cents),20000);
 assert.equal((await db.query('SELECT status FROM credit_memos WHERE id=$1',[advance])).rows[0].status,'issued');
 await assert.rejects(db.exec('DELETE FROM customer_credit_advance_receipts'),/immutable/);
 await user(3);
 const advanceDoc={...doc,kind:'advance',original_invoice_id:'',lines:[{description:'Deposit',quantity:1,unit_price:200,item_type:'advance',is_taxable:false}]};
 const electronic=await save(advanceDoc), duplicateElectronic=await save(advanceDoc);
 await db.exec('RESET ROLE');
 const settle=(memo,principal=20000,fee=300,processor='stripe')=>db.query("SELECT record_verified_credit_advance_internal($1,$2,1,$3,$4,'acct_test','pi_advance',$5,$6,'2026-01-01T00:00:00Z') AS id",[id(1),memo,id(3),processor,principal,fee]);
 await assert.rejects(settle(electronic,20300),/amount or memo mismatch/);
 const electronicEntry=(await settle(electronic)).rows[0].id;
 assert.equal((await settle(electronic)).rows[0].id,electronicEntry);
 await assert.rejects(settle(electronic,20000,301),/replay mismatch/);
 await assert.rejects(settle(duplicateElectronic),/duplicate key/);
 assert.equal((await db.query('SELECT status FROM credit_memos WHERE id=$1',[duplicateElectronic])).rows[0].status,'draft');
 assert.equal(Number((await db.query('SELECT amount_cents FROM customer_credit_entries WHERE id=$1',[electronicEntry])).rows[0].amount_cents),20000);
 await assert.rejects(db.exec('DELETE FROM customer_credit_electronic_receipts'),/immutable/);
 const reserve=()=>db.query("SELECT reserve_credit_checkout_internal($1,$2,1,$3,'stripe','acct_bound',300) AS id",[id(1),duplicateElectronic,id(3)]);
 const attempt=(await reserve()).rows[0].id;
 assert.equal((await reserve()).rows[0].id,attempt);
 await assert.rejects(db.query('SELECT receive_manual_customer_advance_internal($1,$2,1,$3,\'cash\',current_date,\'\')',[id(1),duplicateElectronic,id(3)]),/checkout reserved/);
 await assert.rejects(db.query("UPDATE credit_memos SET notes='changed' WHERE id=$1",[duplicateElectronic]),/checkout reserved/);
 await assert.rejects(db.query("UPDATE customer_credit_checkout_attempts SET payment_method='ach' WHERE id=$1",[attempt]),/history immutable/);

 const bound=(account='acct_bound',gross=20300)=>db.query("SELECT settle_bound_credit_checkout_internal($1,$2,'stripe',$3,'pi_bound',$4,'2026-01-01T00:00:00Z') AS id",[id(1),attempt,account,gross]);
 await assert.rejects(bound(),/settlement mismatch/);
 await db.query("SELECT bind_credit_checkout_internal($1,$2,'pi_bound')",[id(1),attempt]);
 await assert.rejects(db.query("SELECT bind_credit_checkout_internal($1,$2,'pi_other')",[id(1),attempt]),/binding mismatch/);
 await assert.rejects(bound('acct_other'),/settlement mismatch/);
 await assert.rejects(bound('acct_bound',20000),/settlement mismatch/);
 const boundEntry=(await bound()).rows[0].id;
 assert.equal((await bound()).rows[0].id,boundEntry);




 // An application can consume both an adjustment and an advance while the
 // invoice records only one credit event and retains cash paid independently.
 await db.exec("UPDATE invoices SET total=1000, amount_due=961, tax_amount=9, amount_paid=39");
 const earlierCredit=(await db.query("SELECT sum(amount_cents) AS cents FROM customer_credit_entries WHERE entry_kind='adjustment'")).rows[0].cents;
 const mixed=(await allocate(Number(earlierCredit)+1000,23)).rows[0].id;
 const sources=(await db.query(`SELECT e.entry_kind,sum(s.amount_cents) AS cents
   FROM customer_credit_application_sources s JOIN customer_credit_entries e ON e.id=s.source_entry_id
   WHERE s.application_id=$1 GROUP BY e.entry_kind ORDER BY e.entry_kind`,[mixed])).rows;
 assert.deepEqual(sources.map(row=>[row.entry_kind,Number(row.cents)]),[['adjustment',Number(earlierCredit)],['advance',1000]]);
 assert.equal((await allocate(Number(earlierCredit)+1000,23)).rows[0].id,mixed);
 assert.equal(Number((await db.query(`SELECT sum(amount_cents) AS cents FROM customer_credit_application_sources
   WHERE application_id=$1`,[mixed])).rows[0].cents),Number(earlierCredit)+1000);
 await reverse(mixed);
 const reapplied=(await allocate(Number(earlierCredit)+1000,24)).rows[0].id;
 assert.deepEqual((await db.query(`SELECT source_entry_id,amount_cents FROM customer_credit_application_sources
   WHERE application_id=$1 ORDER BY source_entry_id`,[mixed])).rows,
   (await db.query(`SELECT source_entry_id,amount_cents FROM customer_credit_application_sources
   WHERE application_id=$1 ORDER BY source_entry_id`,[reapplied])).rows);
 await reverse(reapplied);
 // Refund evidence can only be posted against the original receipt's
 // unused principal, even when another source still covers the customer.
 await db.query("INSERT INTO mjv_pay_connect_accounts VALUES ($1,'acct_test','sandbox')",[id(1)]);
 const spent=(await allocate(Number(earlierCredit)+39000,25)).rows[0].id;
 const refund=(cents)=>db.query("SELECT reconcile_sandbox_credit_reversal($1,'acct_test','pi_advance','refund-1','refund',$2) AS id",[id(1),cents]);
 const refundId=(await refund(5000)).rows[0].id;
 assert.equal((await db.query('SELECT ledger_entry_id FROM customer_credit_provider_reversals WHERE id=$1',[refundId])).rows[0].ledger_entry_id,null);
 await reverse(spent);
 assert.equal((await refund(5000)).rows[0].id,refundId);
 const posted=(await db.query('SELECT ledger_entry_id FROM customer_credit_provider_reversals WHERE id=$1',[refundId])).rows[0].ledger_entry_id;
 assert.ok(posted);
 await refund(5000);
 await assert.rejects(refund(5001),/replay mismatch/);
 assert.equal((await db.query('SELECT count(*)::int AS count FROM customer_credit_entries WHERE id=$1',[posted])).rows[0].count,1);
 await user(3);
 await assert.rejects(allocate(1,22),/permission denied/);
 await assert.rejects(db.query("SELECT sandbox_credit_finance_action($1,$2,'issue',$3)",[id(1),id(3),advance]),/permission denied/);
 const history=(await db.query('SELECT * FROM read_customer_credit_applications($1)',[id(6)])).rows;
 assert.ok(history.length>=2);assert.ok(history.every(a=>a.reversed));
 const activity=(await db.query('SELECT read_credit_memo_activity($1) AS activity',[advance])).rows[0].activity;
 assert.equal(activity.status,'issued');assert.equal(activity.checkout,null);
 await user(4);await assert.rejects(db.query('SELECT read_credit_memo_activity($1)',[advance]),/no rows/);
 await db.exec("RESET ROLE; UPDATE invoices SET qbo_invoice_id='701'");
 const memoApplication=(await allocate(6000,26)).rows[0].id;
 const qboReserve=()=>db.query("SELECT reserve_credit_qbo_application($1,$2,$3,'700','701') AS reserved",[id(1),memoApplication,entry]);
 const mapExport=(entryId,remote)=>db.query(`INSERT INTO customer_credit_qbo_exports
   (entry_id,organization_id,realm_id,customer_ref,object_type,request_id,state,object_ref)
   VALUES ($1,$2,'700','702','credit_memo',$1::uuid::text,'confirmed',$3)`,[entryId,id(1),remote]);
 await mapExport(entry,'703');
 await assert.rejects(qboReserve(),/does not match allocated sources/);
 await mapExport(issued,'704');
 assert.equal((await qboReserve()).rows[0].reserved,true);
 assert.equal((await qboReserve()).rows[0].reserved,false);
 await assert.rejects(reverse(memoApplication),/requires accounting review/);
 assert.equal((await db.query("SELECT finish_credit_qbo_application($1,$2,'700','705') AS ok",[id(1),memoApplication])).rows[0].ok,true);
 const mixedApplication=(await allocate(Number(earlierCredit)-5000,27)).rows[0].id;
 const reserveApplication=(application,source)=>db.query("SELECT reserve_credit_qbo_application($1,$2,$3,'700','701') AS ok",[id(1),application,source]);
 await assert.rejects(reserveApplication(mixedApplication,received),/Application mapping unavailable/);
 await db.query("SELECT reserve_credit_qbo_export($1,$2,'700','702','payment')",[id(1),received]);
 await db.query("SELECT finish_credit_qbo_export($1,$2,'700','706')",[id(1),received]);
 assert.equal((await reserveApplication(mixedApplication,received)).rows[0].ok,true);
 const confirmAdvance=(application)=>db.query("SELECT confirm_credit_qbo_advance_application($1,$2,'700') AS ok",[id(1),application]);
 assert.equal((await confirmAdvance(mixedApplication)).rows[0].ok,false);
 const advanceOnly=(await allocate(1000,28)).rows[0].id;
 await assert.rejects(reserveApplication(advanceOnly,received),/Previous QuickBooks application requires review/);
 await db.query("SELECT finish_credit_qbo_application($1,$2,'700','707')",[id(1),mixedApplication]);
 assert.equal((await reserveApplication(advanceOnly,received)).rows[0].ok,true);
 assert.equal((await confirmAdvance(advanceOnly)).rows[0].ok,true);
 assert.equal((await reserveApplication(advanceOnly,received)).rows[0].ok,false);
 assert.equal((await db.query('SELECT payment_ref FROM customer_credit_qbo_applications WHERE application_id=$1',[advanceOnly])).rows[0].payment_ref,null);
 const reserveQboReversal=(application,reason='Wrong invoice',actor=id(3))=>db.query(
   "SELECT reserve_credit_qbo_reversal($1,$2,'700',$3,$4) AS state",[id(1),application,actor,reason]);
 const finishQboReversal=(application,verified)=>db.query(
   "SELECT finish_credit_qbo_reversal($1,$2,'700',$3) AS ok",[id(1),application,verified]);
 await assert.rejects(reserveQboReversal(advanceOnly,'Wrong invoice',id(4)),/Finance access/);
 assert.equal((await reserveQboReversal(advanceOnly)).rows[0].state,'reserved');
 await assert.rejects(reverse(advanceOnly),/requires accounting review/);
 assert.equal((await reserveQboReversal(advanceOnly)).rows[0].state,'review_required');
 await assert.rejects(reserveQboReversal(mixedApplication),/requires review/);
 assert.equal((await finishQboReversal(advanceOnly,true)).rows[0].ok,true);
 assert.equal((await reserveQboReversal(advanceOnly)).rows[0].state,'confirmed');
 await assert.rejects(reserveQboReversal(advanceOnly,'Different reason'),/replay mismatch/);
 assert.equal((await finishQboReversal(advanceOnly,true)).rows[0].ok,true);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM customer_credit_application_reversals WHERE application_id=$1',[advanceOnly])).rows[0].n,1);
 assert.equal((await reserveQboReversal(mixedApplication)).rows[0].state,'reserved');
 assert.equal((await finishQboReversal(mixedApplication,false)).rows[0].ok,false);
 await assert.rejects(reverse(mixedApplication),/requires accounting review/);
 // Use a separate eligible fee-free receipt for the initiated refund.
 await user(3);
 const refundable=await save(advanceDoc);
 await db.exec('RESET ROLE');
 const receipt=(await db.query("SELECT record_verified_credit_advance_internal($1,$2,1,$3,'stripe','acct_test','pi_refundable',20000,0,'2026-01-01T00:00:00Z') AS id",[id(1),refundable,id(3)])).rows[0].id;
 const reserveRefund=(cents,request,actor=id(3))=>db.query('SELECT reserve_sandbox_credit_refund($1,$2,$3,$4,$5) AS value',[id(1),refundable,actor,id(request),cents]);
 await assert.rejects(reserveRefund(5000,90,id(4)),/Invalid refund/);
 await assert.rejects(reserveRefund(20001,90),/ineligible/);
 assert.equal((await reserveRefund(5000,90)).rows[0].value.state,'reserved');
 assert.equal((await reserveRefund(5000,90)).rows[0].value.state,'review_required');
 await assert.rejects(reserveRefund(5001,90),/replay mismatch/);
 await assert.rejects(reserveRefund(5000,91),/ineligible/);
 await assert.rejects(allocate(1,29),/reversal requires Finance review/);
 await assert.rejects(db.query("SELECT reserve_credit_qbo_export($1,$2,'700','702','payment')",[id(1),receipt]),/accounting review/);
 const settleRefund=(cents)=>db.query("SELECT reconcile_sandbox_requested_credit_refund($1,'acct_test','pi_refundable','re_initiated','refund',$2,$3) AS id",[id(1),cents,id(90)]);
 await assert.rejects(settleRefund(5001),/does not match/);
 const refundRow=(await settleRefund(5000)).rows[0].id;
 assert.equal((await settleRefund(5000)).rows[0].id,refundRow);
 assert.equal((await reserveRefund(5000,90)).rows[0].value.state,'confirmed');





 }finally{await db.close()}
});

test('Stripe advance verification rejects unbound, unpaid, reversed and live evidence',async()=>{
 const {verifyStripeAdvance}=await import('../../supabase/functions/_shared/stripe-credit-advance.mjs');
 const attempt={id:id(30),organization_id:id(1),processor:'stripe',account_ref:'acct_Test',payment_ref:'pi_Test',principal_cents:20000,fee_cents:300};
 const charge={payment_intent:'pi_Test',livemode:false,currency:'usd',amount:20300,amount_captured:20300,paid:true,captured:true,refunded:false,amount_refunded:0,disputed:false,created:1767225600};
 const intent={id:'pi_Test',livemode:false,status:'succeeded',currency:'usd',amount:20300,amount_received:20300,metadata:{credit_checkout_attempt_id:attempt.id,organization_id:attempt.organization_id},latest_charge:charge};
 const verify=(payload=intent,secret='sk_test_fixture')=>verifyStripeAdvance({attempt,secret,fetcher:async(url,options)=>{assert.match(url,/payment_intents\/pi_Test/);assert.equal(options.headers['Stripe-Account'],'acct_Test');return {ok:true,json:async()=>payload}}});
 assert.equal((await verify()).p_gross,20300);
 for(const payload of [{...intent,livemode:true},{...intent,status:'processing'},{...intent,amount_received:20000},{...intent,metadata:{}},{...intent,latest_charge:{...charge,amount_refunded:1}},{...intent,latest_charge:{...charge,disputed:true}}])await assert.rejects(verify(payload),/evidence mismatch/);
 await assert.rejects(verify(intent,'sk_live_fixture'),/Invalid sandbox/);
});

test('advance checkout binds before exposing client secret and verifies signed-event routing evidence',async()=>{
 const {createStripeAdvanceIntent,settleStripeAdvanceEvent}=await import('../../supabase/functions/_shared/stripe-credit-checkout.mjs');
 const attempt={id:id(40),organization_id:id(1),processor:'stripe',account_ref:'acct_Test',principal_cents:20000,fee_cents:300};
 const metadata={credit_checkout_attempt_id:attempt.id,organization_id:attempt.organization_id};
 const intent={id:'pi_Test',livemode:false,amount:20300,currency:'usd',metadata,status:'requires_payment_method',payment_method_types:['card'],client_secret:'pi_Test_secret_fixture'};
 let bound=false;
 const fetcher=async(url,options)=>{assert.equal(options.headers['Idempotency-Key'],'mjv-credit-'+attempt.id);assert.equal(options.body.get('amount'),'20300');return {ok:true,json:async()=>intent}};
 const args={attempt,secret:'sk_test_fixture',fetcher,bind:async p=>{assert.equal(p.p_payment,'pi_Test');bound=true}};
 assert.equal((await createStripeAdvanceIntent(args)).clientSecret,intent.client_secret);assert.equal(bound,true);
 await assert.rejects(createStripeAdvanceIntent({...args,bind:async()=>{throw Error('binding failed')}}),/binding failed/);
 const event={livemode:false,type:'payment_intent.succeeded',account:'acct_Test',data:{object:{id:'pi_Test',metadata}}};
 const settled={...intent,status:'succeeded',amount_received:20300,latest_charge:{payment_intent:'pi_Test',livemode:false,currency:'usd',amount:20300,amount_captured:20300,paid:true,captured:true,refunded:false,amount_refunded:0,disputed:false,created:1767225600}};
 const eventArgs={event,loadAttempt:async()=>({...attempt,payment_ref:'pi_Test'}),resolveSecret:async()=> 'sk_test_fixture',fetcher:async()=>({ok:true,json:async()=>settled}),settle:async p=>{assert.equal(p.p_gross,20300);return 'entry'}};
 assert.equal((await settleStripeAdvanceEvent(eventArgs)).entryId,'entry');
 await assert.rejects(settleStripeAdvanceEvent({...eventArgs,event:{...event,account:'acct_Other'}}),/binding mismatch/);
 assert.equal((await settleStripeAdvanceEvent({...eventArgs,event:{...event,livemode:true}})).ignored,true);
});

test('ACH advance checkout requests only bank account and rejects card substitution',async()=>{
 const {createStripeAdvanceIntent}=await import('../../supabase/functions/_shared/stripe-credit-checkout.mjs');
 const attempt={id:id(50),organization_id:id(1),processor:'stripe',account_ref:'acct_Test',principal_cents:20000,fee_cents:0};
 const payload={id:'pi_Ach',livemode:false,amount:20000,currency:'usd',metadata:{credit_checkout_attempt_id:attempt.id,organization_id:attempt.organization_id},status:'requires_payment_method',client_secret:'pi_Ach_secret_fixture',payment_method_types:['us_bank_account']};
 const run=(p=payload)=>createStripeAdvanceIntent({attempt,method:'ach',secret:'sk_test_fixture',bind:async()=>{},fetcher:async(url,options)=>{assert.equal(options.body.get('payment_method_types[0]'),'us_bank_account');return {ok:true,json:async()=>p}}});
 assert.equal((await run()).paymentIntentId,'pi_Ach');
 await assert.rejects(run({...payload,payment_method_types:['card']}),/evidence mismatch/);
});

test('advance cancellation releases only verified zero-receipt canceled intents',async()=>{
 const {cancelStripeAdvance}=await import('../../supabase/functions/_shared/stripe-credit-checkout.mjs');
 const attempt={id:id(60),organization_id:id(1),processor:'stripe',account_ref:'acct_Test',payment_ref:'pi_Test'};
 const payload={id:'pi_Test',livemode:false,status:'canceled',amount_received:0,metadata:{credit_checkout_attempt_id:attempt.id,organization_id:attempt.organization_id}};
 let released=0;
 const run=(p=payload)=>cancelStripeAdvance({attempt,secret:'sk_test_fixture',fetcher:async()=>({ok:true,json:async()=>p}),release:async()=>{released++}});
 await assert.rejects(run({...payload,status:'succeeded'}),/evidence mismatch/);
 await assert.rejects(run({...payload,amount_received:100}),/evidence mismatch/);
 assert.equal(released,0);assert.equal((await run()).cancelled,true);assert.equal(released,1);
});

test('advance recovery never creates a charge and binds only unique verified evidence',async()=>{
 const {recoverStripeAdvance}=await import('../../supabase/functions/_shared/stripe-credit-checkout.mjs');
 const attempt={id:id(70),organization_id:id(1),processor:'stripe',account_ref:'acct_Test',principal_cents:20000,fee_cents:0,payment_method:'card'};
 const intent={id:'pi_Recovery',livemode:false,currency:'usd',amount:20000,amount_received:20000,payment_method_types:['card'],status:'succeeded',metadata:{credit_checkout_attempt_id:attempt.id,organization_id:attempt.organization_id},latest_charge:{payment_intent:'pi_Recovery',livemode:false,currency:'usd',amount:20000,amount_captured:20000,paid:true,captured:true,refunded:false,amount_refunded:0,disputed:false,created:1767225600}};
 let binds=0,settles=0;
 const run=(matches=[intent],p=intent)=>recoverStripeAdvance({attempt,secret:'sk_test_fixture',fetcher:async(url,options)=>{assert.notEqual(options.method,'POST');return {ok:true,json:async()=>url.includes('/search?')?{data:matches,has_more:false}:p}},bind:async()=>{binds++},settle:async()=>{settles++;return 'entry'},release:async()=>{}});
 assert.equal((await run([])).state,'review_required');
 assert.equal((await run([intent,intent])).state,'review_required');
 await assert.rejects(run([intent],{...intent,amount:1}),/evidence mismatch/);
 assert.equal(binds,0);assert.equal(settles,0);
 assert.equal((await run()).entryId,'entry');assert.equal(binds,1);assert.equal(settles,1);
 assert.equal((await run([intent],{...intent,status:'processing'})).state,'processing');assert.equal(settles,1);
});

test('advance reversal verifies original receipt and rejects fee ambiguity and non-ACH disputes',async()=>{
 const {verifyAdvanceReversal}=await import('../../supabase/functions/_shared/stripe-credit-reversal.mjs');
 const receipt={organization_id:id(1),processor:'stripe',environment:'sandbox',account_ref:'acct_Test',payment_ref:'pi_Test',principal_cents:20000,fee_cents:0};
 const refund={id:'re_Test',livemode:false,currency:'usd',payment_intent:'pi_Test',status:'succeeded',amount:10000,charge:'ch_Test'};
 const charge={id:'ch_Test',payment_intent:'pi_Test',livemode:false,currency:'usd',amount:20000,amount_refunded:10000};
 const run=(r=receipt,v=refund,ch=charge,kind='refund')=>verifyAdvanceReversal({receipt:r,kind,reference:v.id,secret:'sk_test_fixture',fetcher:async url=>({ok:true,json:async()=>url.includes('/charges/')?ch:v})});
 assert.equal((await run()).p_cents,10000);
 await assert.rejects(run({...receipt,fee_cents:300}),/fee review/);
 await assert.rejects(run(receipt,{...refund,amount:20001}),/evidence mismatch/);
 await assert.rejects(run(receipt,{...refund,id:'dp_Test',status:'lost',amount:20000},{...charge,disputed:true,payment_method_details:{type:'card'}},'ach_return'),/charge mismatch/);
});

test('native accounting exports preserve advance and credit memo distinction',async()=>{
 const {buildCreditAccountingExport,verifyCreditAccountingExport}=await import('../../supabase/functions/_shared/qbo-credit-accounting.mjs');
 const entry={id:id(90),entry_kind:'advance',amount_cents:20000};
 const memo={status:'issued',tax_review_required:false,memo_date:'2026-12-06',subtotal:200,tax_amount:0,lines:[{description:'Product',quantity:2,unit_price:100}]};
 const d=buildCreditAccountingExport({entry,memo,customerId:'42'});
 assert.equal(d.entity,'Payment');assert.equal(d.payload.TotalAmt,200);assert.equal(d.payload.Line,undefined);
 assert.equal(verifyCreditAccountingExport({remote:{...d.payload,Id:'55',UnappliedAmt:200},document:d,entry,customerId:'42'}),'55');
 assert.throws(()=>verifyCreditAccountingExport({remote:{...d.payload,Id:'55',UnappliedAmt:0},document:d,entry,customerId:'42'}));
 const adjustment={...entry,entry_kind:'adjustment'};
 const c=buildCreditAccountingExport({entry:adjustment,memo,customerId:'42',items:['7']});
 assert.equal(c.entity,'CreditMemo');assert.equal(c.payload.Line[0].Amount,200);
 assert.throws(()=>buildCreditAccountingExport({entry:adjustment,memo:{...memo,tax_amount:10},customerId:'42',items:['7']}));
});

test('taxable accounting credit requires original verified tax and exact provider result',async()=>{
 const {buildCreditAccountingExport,verifyCreditAccountingExport}=await import('../../supabase/functions/_shared/qbo-credit-accounting.mjs');
 const entry={id:id(91),entry_kind:'adjustment',amount_cents:10900};
 const memo={status:'issued',tax_review_required:false,memo_date:'2026-12-06',subtotal:100,tax_amount:9,lines:[{description:'Labor',quantity:1,unit_price:100,is_taxable:true,source_line_id:id(10)}]};
 const originalInvoice={CustomerRef:{value:'42'},TxnTaxDetail:{TxnTaxCodeRef:{value:'5'},TotalTax:9}};
 const args={entry,memo,customerId:'42',items:['7'],originalInvoice};
 const document=buildCreditAccountingExport(args);
 assert.equal(document.payload.TxnTaxDetail.TotalTax,9);
 const remote={...document.payload,Id:'88',TotalAmt:109,Balance:109};
 assert.equal(verifyCreditAccountingExport({remote,document,entry,customerId:'42'}),'88');
 assert.throws(()=>verifyCreditAccountingExport({remote:{...remote,TxnTaxDetail:{TotalTax:8}},document,entry,customerId:'42'}));
 assert.throws(()=>buildCreditAccountingExport({...args,originalInvoice:null}));
 assert.throws(()=>buildCreditAccountingExport({...args,memo:{...memo,tax_review_required:true}}));
});

test('QBO credit application is zero cash and verifies both linked transactions',async()=>{
 const {buildQboCreditApplication,verifyQboCreditApplication}=await import('../../supabase/functions/_shared/qbo-credit-application.mjs');
 const args={applicationId:id(92),amountCents:2500,customerId:'42',invoice:{Id:'7',CustomerRef:{value:'42'},Balance:50},credits:[{amountCents:1200,credit:{Id:'8',CustomerRef:{value:'42'},Balance:30}},{amountCents:1300,credit:{Id:'10',CustomerRef:{value:'42'},Balance:13}}]};
 const p=buildQboCreditApplication(args);
 assert.equal(p.TotalAmt,0);
 assert.deepEqual(p.Line.map(line=>line.Amount),[25,12,13]);
 assert.equal(verifyQboCreditApplication({...p,Id:'9'},p),'9');
 assert.throws(()=>verifyQboCreditApplication({...p,Id:'9',TotalAmt:25},p));
 assert.throws(()=>verifyQboCreditApplication({...p,Id:'9',Line:[p.Line[0],p.Line[1],p.Line[1]]},p));
 assert.throws(()=>buildQboCreditApplication({...args,amountCents:3100}));
 assert.throws(()=>buildQboCreditApplication({...args,customerId:'43'}));
 assert.throws(()=>buildQboCreditApplication({...args,credits:[args.credits[0],args.credits[0]]}));
 assert.throws(()=>buildQboCreditApplication({...args,credits:[args.credits[0],{...args.credits[1],credit:{...args.credits[1].credit,Balance:12}}]}));
});

test('QuickBooks advances apply existing receipt principal without creating new cash', async () => {
 const {buildQboAdvanceApplication,verifyQboAdvanceApplication} = await import('../../supabase/functions/_shared/qbo-credit-advance-application.mjs');
 const mapping = {paymentId:'90',customerId:'10',entryId:id(9),receiptCents:10000};
 const line = (amount,invoiceId) => ({Amount:amount,LinkedTxn:[{TxnId:invoiceId,TxnType:'Invoice'}]});
 const payment = {Id:'90',SyncToken:'3',CustomerRef:{value:'10'},PrivateNote:'MJV credit '+id(9),
   TotalAmt:100,UnappliedAmt:50,Line:[line(35,'11'),line(15,'12')]};
 const invoice = {Id:'12',CustomerRef:{value:'10'}};
 const update = buildQboAdvanceApplication({payment,mapping,invoice,amountCents:2500});
 assert.deepEqual(update.payload,{Id:'90',SyncToken:'3',sparse:true,Line:[line(35,'11'),line(40,'12')]});
 const result = {...payment,SyncToken:'4',UnappliedAmt:25,Line:update.payload.Line};
 verifyQboAdvanceApplication(result,update);
 assert.throws(()=>verifyQboAdvanceApplication({...result,SyncToken:'3'},update),/evidence mismatch/);
 assert.throws(()=>verifyQboAdvanceApplication({...result,Line:[line(75,'12')]},update),/invoice links mismatch/);
 assert.throws(()=>buildQboAdvanceApplication({payment,mapping,invoice,amountCents:5001}),/balance mismatch/);
 assert.throws(()=>buildQboAdvanceApplication({payment:{...payment,TotalAmt:101},mapping,invoice,amountCents:100}),/balance mismatch/);
});

test('QuickBooks payment imports recognize advance receipts by tenant and realm mapping', async () => {
 const {isExportedQboCreditAdvance} = await import('../../supabase/functions/_shared/qbo-credit-advance-application.mjs');
 const filters = {};
 let row = {entry_id:id(9),customer_ref:'10'};
 const query = {
   select(){return this}, eq(key,value){filters[key]=value;return this},
   maybeSingle:async()=>({data:row,error:null}),
 };
 const connection = {realm_id:'123',environment:'sandbox'};
 const args = {db:{from(table){assert.equal(table,'customer_credit_qbo_exports');return query}},
   connection,organizationId:id(1),payment:{Id:'90',PrivateNote:'MJV credit '+id(9),CustomerRef:{value:'10'}}};
 assert.equal(await isExportedQboCreditAdvance(args),true);
 assert.deepEqual(filters,{organization_id:id(1),realm_id:'123',object_type:'payment',state:'confirmed',object_ref:'90'});
 await assert.rejects(isExportedQboCreditAdvance({...args,payment:{...args.payment,PrivateNote:'unrelated'}}),/requires accounting review/);
 row=null;
 await assert.rejects(isExportedQboCreditAdvance(args),/requires accounting review/);
 assert.equal(await isExportedQboCreditAdvance({...args,payment:{Id:'99'}}),false);
});

test('QuickBooks reversal restores unapplied advance principal and clears only the verified memo links', async () => {
 const {buildQboAdvanceApplication,verifyQboAdvanceApplication}=await import('../../supabase/functions/_shared/qbo-credit-advance-application.mjs');
 const {buildQboCreditApplication,buildQboMemoApplicationReversal,verifyQboMemoApplicationReversal}=await import('../../supabase/functions/_shared/qbo-credit-application.mjs');
 const customer={value:'10'};
 const invoice={Id:'12',CustomerRef:customer,Balance:0};
 const line={Amount:25,LinkedTxn:[{TxnId:'12',TxnType:'Invoice'}]};
 const unrelated={Amount:10,LinkedTxn:[{TxnId:'13',TxnType:'Invoice'}]};
 const payment={Id:'8',SyncToken:'1',CustomerRef:customer,PrivateNote:'MJV credit '+id(9),TotalAmt:40,UnappliedAmt:5,Line:[line,unrelated]};
 const args={payment,invoice,mapping:{paymentId:'8',customerId:'10',entryId:id(9),receiptCents:4000},amountCents:2500,reversal:true};
 const update=buildQboAdvanceApplication(args);
 assert.deepEqual(update.payload.Line,[unrelated]);
 verifyQboAdvanceApplication({...payment,SyncToken:'2',UnappliedAmt:30,Line:[unrelated]},update);
 assert.throws(()=>buildQboAdvanceApplication({...args,amountCents:2501}),/invoice link was changed/);

 const expected=buildQboCreditApplication({applicationId:id(20),amountCents:2500,customerId:'10',invoice,reversal:true,
   credits:[{amountCents:2500,credit:{Id:'99',CustomerRef:customer,Balance:0}}]});
 const memoPayment={...expected,Id:'100',SyncToken:'2'};
 const clear=buildQboMemoApplicationReversal(memoPayment,expected,'100');
 assert.deepEqual(clear,{Id:'100',SyncToken:'2',sparse:true,Line:[]});
 verifyQboMemoApplicationReversal({...memoPayment,SyncToken:'3',Line:[]},clear,expected);
 assert.throws(()=>verifyQboMemoApplicationReversal({...memoPayment,SyncToken:'3'},clear,expected),/evidence mismatch/);
 assert.throws(()=>buildQboMemoApplicationReversal({...memoPayment,TotalAmt:25},expected,'100'),/evidence mismatch/);
});

test('Stripe advance refund sends one scoped idempotent request and independently verifies its receipt',async()=>{
 const {requestStripeAdvanceRefund}=await import('../../supabase/functions/_shared/stripe-credit-reversal.mjs');
 const request=id(98);
 const receipt={organization_id:id(1),processor:'stripe',environment:'sandbox',account_ref:'acct_test',payment_ref:'pi_test',principal_cents:10000,fee_cents:0};
 const refund={id:'re_test',livemode:false,currency:'usd',payment_intent:'pi_test',status:'succeeded',amount:2000,charge:'ch_test',metadata:{mjv_credit_refund_request:request}};
 const charge={id:'ch_test',livemode:false,currency:'usd',payment_intent:'pi_test',amount:10000,amount_refunded:2000};
 const intent={id:'pi_test',livemode:false,currency:'usd',amount_received:10000,status:'succeeded'};
 let posts=0;
 const options={receipt,request,amount:2000,secret:'sk_test_fixture'};
 const makeFetcher=(original=intent,providerRefund=refund)=>async(url,init)=>{
   assert.equal(init.headers['Stripe-Account'],'acct_test');
   if(init.method==='POST'){
     posts++;
     assert.equal(init.headers['Idempotency-Key'],'mjv-credit-refund-'+request);
     assert.equal(init.body.get('payment_intent'),'pi_test');
     assert.equal(init.body.get('amount'),'2000');
     assert.equal(init.body.get('metadata[mjv_credit_refund_request]'),request);
   }
   return {ok:true,json:async()=>url.includes('/payment_intents/')?original:url.includes('/charges/')?charge:providerRefund};
 };
 assert.equal((await requestStripeAdvanceRefund({...options,fetcher:makeFetcher()})).p_request,request);
 assert.equal(posts,1);
 await assert.rejects(requestStripeAdvanceRefund({...options,fetcher:makeFetcher({...intent,livemode:true})}),/requires review/);
 assert.equal(posts,1);
 assert.equal(await requestStripeAdvanceRefund({...options,fetcher:makeFetcher(intent,{...refund,status:'pending'})}),null);
 await assert.rejects(requestStripeAdvanceRefund({...options,fetcher:makeFetcher(intent,{...refund,amount:1999})}),/evidence mismatch/);
});
