import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
export async function testStaff(db, {id,org,contact,otherContact,template,form,role,rpc}) {
 await role('postgres');
 await db.exec(`
 CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
 ALTER TABLE profiles ADD COLUMN primary_office_id uuid; ALTER TABLE profiles ADD COLUMN default_office_id uuid;
 CREATE TABLE company_offices(id uuid PRIMARY KEY,organization_id uuid,is_active boolean,is_headquarters boolean,display_order integer);
 INSERT INTO company_offices VALUES('${id(90)}','${org}',true,true,0);
 ALTER TABLE profiles ADD COLUMN full_name text; ALTER TABLE profiles ADD COLUMN email text;
 UPDATE profiles SET full_name='Sales Rep',email='rep@example.com' WHERE id='${id(11)}';
 UPDATE company_settings SET company_email='office@example.com';
 ALTER TABLE profiles ADD COLUMN is_active boolean DEFAULT true; ALTER TABLE profiles ADD COLUMN can_edit_contacts boolean DEFAULT false;
 ALTER TABLE department_modules ADD COLUMN id uuid DEFAULT gen_random_uuid();
 CREATE FUNCTION public.get_user_module_access(uuid,uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
 ALTER TABLE contacts ALTER COLUMN id SET DEFAULT gen_random_uuid(); ALTER TABLE contacts ADD COLUMN first_name text; ALTER TABLE contacts ADD COLUMN last_name text; ALTER TABLE contacts ADD COLUMN company_name text;
 UPDATE contacts SET first_name='Test',last_name='Customer';
 ALTER TABLE contacts ADD COLUMN contact_name text; ALTER TABLE contacts ADD COLUMN username text; ALTER TABLE contacts ADD COLUMN office_id uuid REFERENCES company_offices(id); ALTER TABLE contacts ADD COLUMN created_by uuid;
 UPDATE contacts SET contact_name=full_name,username=id::text,office_id='${id(90)}';
 ALTER TABLE contacts ALTER COLUMN contact_name SET NOT NULL; ALTER TABLE contacts ALTER COLUMN username SET NOT NULL; ALTER TABLE contacts ADD UNIQUE(username); ALTER TABLE contacts ALTER COLUMN office_id SET NOT NULL;
 ALTER TABLE contacts DROP COLUMN full_name; ALTER TABLE contacts ADD COLUMN full_name text GENERATED ALWAYS AS (first_name || ' ' || last_name) STORED;
 ALTER TABLE monitoring_services ADD COLUMN organization_id uuid; ALTER TABLE monitoring_services ADD COLUMN is_active boolean DEFAULT true; ALTER TABLE monitoring_services ADD COLUMN monthly_price numeric DEFAULT 35;
 INSERT INTO monitoring_services(id,name,organization_id) VALUES('${id(70)}','Monitoring','${org}');
 ALTER TABLE security_contract_services ADD COLUMN organization_id uuid; ALTER TABLE security_contract_services ALTER COLUMN id SET DEFAULT gen_random_uuid();
 CREATE TABLE sales_orders(id uuid,organization_id uuid,contact_id uuid);
 ALTER TABLE security_contracts ALTER COLUMN id SET DEFAULT gen_random_uuid();
 ALTER TABLE security_contracts ADD COLUMN created_by_user_id uuid; ALTER TABLE security_contracts ADD COLUMN sales_order_id uuid; ALTER TABLE security_contracts ADD COLUMN price_override numeric;

 ALTER TABLE security_contracts ADD COLUMN completed_by_staff boolean; ALTER TABLE security_contracts ADD COLUMN account_type text; ALTER TABLE security_contracts ADD COLUMN account_services text[]; ALTER TABLE security_contracts ADD COLUMN is_monitoring boolean; ALTER TABLE security_contracts ADD COLUMN account_number text; ALTER TABLE security_contracts ADD COLUMN installation_date date; ALTER TABLE security_contracts ADD COLUMN service_account_numbers jsonb; ALTER TABLE security_contracts ADD COLUMN notes text; ALTER TABLE security_contracts ADD COLUMN email_override text; ALTER TABLE security_contracts ADD COLUMN approved_at timestamptz; ALTER TABLE security_contracts ADD COLUMN approved_by_user_id uuid; ALTER TABLE security_contracts ADD COLUMN rejection_reason text; ALTER TABLE security_contracts ADD COLUMN invitation_sent_at timestamptz; ALTER TABLE security_contracts ADD COLUMN invitation_sent_by_user_id uuid;
 `);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261002142729_security_onboarding_staff_workflows.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261002170404_security_activation_billing_dates.sql',import.meta.url),'utf8'));
 await db.exec(`ALTER TABLE invoices ADD COLUMN created_by uuid; UPDATE invoices SET created_by='${id(11)}'; ALTER TABLE invoices ALTER COLUMN created_by SET NOT NULL;
 CREATE FUNCTION public.generate_invoice_number() RETURNS text LANGUAGE sql AS $$ SELECT 'INV-'||gen_random_uuid()::text $$;`);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261002171153_security_billing_invoice_schema.sql',import.meta.url),'utf8'));
 await db.exec('ALTER TABLE contacts DROP COLUMN tax_environment');
 await db.exec(await readFile(new URL('../../supabase/migrations/20261002171432_security_billing_tax_environment.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261002172438_security_billing_schedule_safeguards.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261002172637_security_shared_activation_mandate.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261003105607_security_itemized_recurring_invoices.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261004174532_security_service_invoice_item_mappings.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261004175209_security_customer_pricing_summary.sql',import.meta.url),'utf8'));
 await db.exec('ALTER TABLE invoices ADD COLUMN qbo_invoice_id text');
 await db.exec(await readFile(new URL('../../supabase/migrations/20261004175855_security_mailed_invoice_accounting_sync.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261004180433_security_monitoring_catalog_staff_scope.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261005143631_security_onboarding_sender_contact.sql',import.meta.url),'utf8'));
 // Exercise dealer branding against the actual authorized workflow functions.
 await db.exec(`ALTER TABLE company_settings ADD COLUMN company_logo_url text; ALTER TABLE company_settings ADD COLUMN website text;
 ALTER TABLE company_offices ADD COLUMN phone text; ALTER TABLE company_offices ADD COLUMN address_line1 text; ALTER TABLE company_offices ADD COLUMN address_line2 text; ALTER TABLE company_offices ADD COLUMN city text; ALTER TABLE company_offices ADD COLUMN state text; ALTER TABLE company_offices ADD COLUMN zip text;
 UPDATE company_settings SET company_logo_url='https://dealer.example/logo.png',website='https://dealer.example';
 UPDATE company_offices SET phone='5551234567',address_line1='1 Dealer Way',city='Topeka',state='KS',zip='66604';`);
 const beforeBranding=(await db.query('select onboarding_agreement_snapshot from security_contracts where id=$1',[id(5)])).rows[0].onboarding_agreement_snapshot;
 await db.exec(await readFile(new URL('../../supabase/migrations/20261007100951_security_agreement_dealer_branding.sql',import.meta.url),'utf8'));
 await db.exec("update company_settings set print_accent_color='#cc0000'");
 assert.deepEqual((await db.query('select onboarding_agreement_snapshot from security_contracts where id=$1',[id(5)])).rows[0].onboarding_agreement_snapshot,beforeBranding,'Branding must not rewrite accepted evidence');
 const branded=(await db.query('select private.security_document_branding($1,$2) d',[JSON.stringify({dealer:{company_name:'Saved Dealer',company_email:'saved@example.com'},template:{contract_terms:'Original accepted wording'}}),org])).rows[0].d;
 assert.equal(branded.dealer.company_name,'Saved Dealer');assert.equal(branded.dealer.company_email,'saved@example.com');assert.equal(branded.dealer.company_logo_url,'https://dealer.example/logo.png');assert.equal(branded.dealer.address,'1 Dealer Way, Topeka, KS 66604');assert.equal(branded.dealer.print_accent_color,'#cc0000');assert.equal(branded.template.contract_terms,'Original accepted wording');
 const otherBrand=(await db.query('select private.security_document_branding($1,$2) d',[JSON.stringify({dealer:{company_name:'Other'}}),id(999)])).rows[0].d;
 assert.equal(otherBrand.dealer.company_logo_url,null,'Missing tenant settings never use another dealer');
 await assert.rejects(db.exec("update company_settings set print_accent_color='red;invalid'"));
 await role('anon');await assert.rejects(db.query('select private.security_document_branding($1,$2)',[JSON.stringify({}),org]),'Anonymous callers cannot choose an organization for branding');
 await role('postgres');
 const staff=async(action,cid=null,payload={})=>(await db.query('select public.staff_security_onboarding($1,$2,$3) result',[action,cid,JSON.stringify(payload)])).rows[0].result;
 const create={request_id:id(71),template_id:template,contact_id:contact,service_ids:[id(70)],term_months:12,account_type:'residential'};
 await role('authenticated',id(12));await assert.rejects(staff('create',null,create),'Organization membership does not grant onboarding access');
 await role('authenticated',id(1));await assert.rejects(staff('create',null,create),'Portal users cannot create staff agreements');
 assert.equal((await db.query('select count(*) from security_contracts')).rows[0].count,0,'Portal users cannot bypass RPC via staff table policies');
 await role('authenticated',id(11));
 await assert.rejects(staff('create',null,{...create,term_months:18}));
 await assert.rejects(staff('create',null,{...create,service_ids:[id(999)]}));
 let created=await staff('create',null,create);
 assert.equal((await staff('create',null,create)).id,created.id,'Creation retries return the same agreement');
 let view=await staff('get',created.id);assert.equal(view.document.term_months,12);assert.equal(view.document.services[0].service_id,id(70));
 await role('postgres');const printBefore=(await db.query('select (select count(*) from contacts) customers,(select count(*) from security_contracts) contracts')).rows[0];
 await role('authenticated',id(11));
 for (const term of [12,24,36,48,60]) { const blank=await staff('print_form',null,{template_id:template,service_ids:[id(70)],term_months:term});assert.equal(blank.term_months,term);assert.equal(blank.monthly_price,35);assert.equal(blank.dealer.company_logo_url,'https://dealer.example/logo.png');assert.equal(blank.dealer.print_accent_color,'#cc0000');assert.ok(blank.autopay_authorization.includes('provider identified in this agreement')); }
 await assert.rejects(staff('print_form',null,{template_id:template,service_ids:[id(70)],term_months:18}));
 await assert.rejects(staff('print_form',null,{template_id:id(71),service_ids:[id(70)],term_months:36}));
 await role('authenticated',id(12));await assert.rejects(staff('print_form',null,{template_id:template,service_ids:[id(70)],term_months:36}));
 await role('postgres');assert.deepEqual((await db.query('select (select count(*) from contacts) customers,(select count(*) from security_contracts) contracts')).rows[0],printBefore,'Printing creates no customer or agreement');
 await role('authenticated',id(11));
 // A failed service insert must roll back the new customer and agreement.
 await role('postgres');await db.exec(`CREATE FUNCTION fail_staff_service() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF current_setting('test.fail_service',true)='true' THEN RAISE EXCEPTION 'Service unavailable'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_staff_service BEFORE INSERT ON security_contract_services FOR EACH ROW EXECUTE FUNCTION fail_staff_service(); SET test.fail_service='true';`);
 const before=(await db.query('select count(*) from contacts')).rows[0].count;
 await role('authenticated',id(11));await assert.rejects(staff('create',null,{...create,request_id:id(72),contact_id:null,new_contact:{first_name:'Rollback',last_name:'Customer',email:'rollback@example.com'}}));
 await role('postgres');assert.equal((await db.query('select count(*) from contacts')).rows[0].count,before,'Failed service save rolls back customer creation');await db.exec("SET test.fail_service='false'; update security_payment_methods set verified_at=now() where id='"+id(13)+"'");
 await role('authenticated',id(11));
 const newCustomer=await staff('create',null,{...create,request_id:id(91),contact_id:null,new_contact:{first_name:'New',last_name:'Customer',email:'new@example.com'}});
 await role('postgres');
 const addedContact=(await db.query('select ct.* from contacts ct join security_contracts c on c.contact_id=ct.id where c.id=$1',[newCustomer.id])).rows[0];
 assert.equal(addedContact.contact_name,'New Customer');assert.equal(addedContact.full_name,'New Customer');assert.equal(addedContact.office_id,id(90));assert.equal(addedContact.created_by,id(11));assert.ok(addedContact.username);
 await db.exec('update company_offices set is_active=false');
 await role('authenticated',id(11));
 await assert.rejects(staff('create',null,{...create,request_id:id(92),contact_id:null,new_contact:{first_name:'No',last_name:'Office',email:'no-office@example.com'}}),/active company office/);
 await role('postgres');await db.exec('update company_offices set is_active=true');
 await role('authenticated',id(11));
 await staff('edit',newCustomer.id,{...create,contact_id:addedContact.id,contact_edits:{first_name:'Corrected',last_name:'Customer',email:'new@example.com'}});
 await role('postgres');
 assert.equal((await db.query('select contact_name from contacts where id=$1',[addedContact.id])).rows[0].contact_name,'Corrected Customer');
 await db.query("update security_contracts set status='pending_customer' where id=$1",[created.id]);
 await role('authenticated',id(1));
 const originalMandate=(await rpc('get',id(5))).document.autopay_authorization;
 assert.ok(originalMandate.includes('Billing begins when monitoring is activated'),'Existing signed mandate stays intact');
 const customerDoc=(await rpc('get',created.id)).document;
 assert.equal(customerDoc.dealer.company_logo_url,'https://dealer.example/logo.png');assert.equal(customerDoc.dealer.phone,'5551234567');
 assert.equal(customerDoc.monthly_price,35);assert.deepEqual(customerDoc.services,[{name:'Monitoring'}],'Customer receives names and overall price, never service allocation');
 const portalMandate=customerDoc.autopay_authorization;
 assert.ok(portalMandate.includes('Completing this form does not activate monitoring'),'New customer mandate explains staff scheduling');
 await role('authenticated',id(11));
 assert.equal(view.document.autopay_authorization,portalMandate,'Staff and customer entry retain the same recurring-payment mandate');
 const paper={paper_signed:true,autopay_accepted:true,document_version:view.document_version,account_type:'residential',form_data:form};
 await assert.rejects(staff('paper',created.id,{...paper,form_data:{...form,paymentMethodId:'manual_entry'}}),'Manual marker is never a payment credential');
 await assert.rejects(staff('paper',created.id,{...paper,autopay_accepted:false}));
 await assert.rejects(staff('paper',created.id,{...paper,form_data:{...form,propertyInfo:{...form.propertyInfo,zip_code:'bad'}}}));
 await staff('paper',created.id,paper);view=await staff('get',created.id);assert.equal(view.status,'pending_approval');
 assert.equal(view.document.propertyInfo.address_line1,form.propertyInfo.address_line1);
 await assert.rejects(staff('paper',created.id,paper),'Repeated entry cannot overwrite acceptance');
 await assert.rejects(staff('edit',created.id,create));
 await assert.rejects(db.query('update security_contracts set monthly_price=1 where id=$1',[created.id]));
 await assert.rejects(db.query("update security_contracts set status='active' where id=$1",[created.id]),'Activation requires approval');
 await db.query('select public.security_correct_onboarding($1,0,$2,$3)',[created.id,JSON.stringify({monitoring_tax_classification_id:id(20)}),'Tax classification']);
 await staff('approve',created.id,{revision:1});
 await assert.rejects(staff('activate',created.id,{revision:1}),/Set the monitoring start/);
 const activationDates=(await db.query("select ((now() at time zone 'America/Chicago')::date+5)::text start, ((now() at time zone 'America/Chicago')::date+15)::text first")).rows[0];
 await assert.rejects(staff('activate',created.id,{revision:1,monitoring_start_date:'2020-01-01',first_payment_date:activationDates.first}),/more than 31 days/);
 await assert.rejects(staff('activate',created.id,{revision:1,monitoring_start_date:activationDates.first,first_payment_date:activationDates.start}),/cannot precede/);
 await assert.rejects(staff('activate',created.id,{revision:1,monitoring_start_date:activationDates.start,first_payment_date:activationDates.start}),/at least 10 days/);
 await staff('activate',created.id,{revision:1,monitoring_start_date:activationDates.start,first_payment_date:activationDates.first});
 const scheduled=(await staff('get',created.id)).summary;
 assert.equal(scheduled.start_date,activationDates.start);assert.equal(scheduled.first_payment_date,activationDates.first);assert.equal(scheduled.first_payment_made_at,null);
 await assert.rejects(db.query("update security_contracts set first_payment_date=current_date where id=$1",[created.id]),/Activation dates/);
 await assert.rejects(db.query('select public.security_correct_onboarding($1,1,$2,$3)',[created.id,JSON.stringify({first_payment_date:activationDates.first}),'Customer requested date']));
 await role('service_role');
 const generate=async()=>(await db.query("select public.security_recurring_billing('generate',null,'{}') result")).rows[0].result;
 assert.equal((await generate()).generated,1,'Upcoming monitoring period is invoiced in time for advance notice');assert.equal((await generate()).generated,0);
 await role('postgres');
 const invoice=(await db.query('select i.due_date::text due, b.period_start::text start from invoices i join security_billing_cycles b on b.invoice_id=i.id where b.contract_id=$1',[created.id])).rows[0];
 assert.equal(invoice.due,activationDates.first);assert.equal(invoice.start,activationDates.start);
 assert.equal((await db.query('select private.security_contract_summary($1) summary',[created.id])).rows[0].summary.months_remaining,12,'Future start never displays more than the full initial term');
 await role('postgres');
 await db.exec('ALTER TABLE invoice_line_items ENABLE ROW LEVEL SECURITY; GRANT SELECT ON invoice_line_items,invoices,profiles TO authenticated; CREATE POLICY invoice_items_fixture_access ON invoice_line_items FOR SELECT TO authenticated USING(true); ALTER TABLE monitoring_services ENABLE ROW LEVEL SECURITY; GRANT SELECT,UPDATE ON monitoring_services TO authenticated; CREATE POLICY catalog_fixture_access ON monitoring_services TO authenticated USING(true) WITH CHECK(true)');
 await role('authenticated',id(1));
 assert.equal((await db.query('select count(*) from monitoring_services')).rows[0].count,0,'Portal cannot query catalog prices');
 assert.equal((await db.query('update monitoring_services set monthly_price=1 returning id')).rows.length,0,'Portal cannot change service prices');
 assert.equal((await db.query('select count(*) from invoice_line_items l join security_billing_cycles b on b.invoice_id=l.invoice_id where b.contract_id=$1',[created.id])).rows[0].count,0,'Portal cannot query itemized security pricing directly');
 await role('authenticated',id(11));
 assert.ok((await db.query('select count(*) from invoice_line_items l where invoice_id in(select invoice_id from security_billing_cycles where contract_id=$1)',[created.id])).rows[0].count>0,'Staff retains detailed invoice lines');
 await role('postgres');
 const {testItemizedInvoices}=await import('./itemized-invoices.mjs');
 await testItemizedInvoices(db,created.id,generate);
 await db.query("insert into payments(invoice_id,amount,payment_method) select invoice_id,1,'check' from security_billing_cycles where contract_id=$1",[created.id]);
 assert.ok((await db.query('select private.security_contract_summary($1) summary',[created.id])).rows[0].summary.first_payment_made_at,'Manual invoice receipts also supply first confirmed payment date');
 await role('authenticated',id(11));
 // Submitted fields are intentionally editable only through the audited workflow.
 const reviewContract=await staff('create',null,{...create,request_id:id(78)});
 const reviewDoc=await staff('get',reviewContract.id);
 await staff('paper',reviewContract.id,{...paper,document_version:reviewDoc.document_version});
 const correct=async(revision,patch,reason='Customer requested correction')=>(await db.query('select public.security_correct_onboarding($1,$2,$3,$4) result',[reviewContract.id,revision,JSON.stringify(patch),reason])).rows[0].result;
 await role('authenticated',id(12));await assert.rejects(correct(0,{notes:'No permission'}));
 await role('authenticated',id(11));
 await assert.rejects(correct(0,{status:'active'}),'Correction cannot bypass completion state');
 await assert.rejects(correct(0,{propertyInfo:{zip_code:'invalid'}}));
 await assert.rejects(correct(0,{notes:'No reason'},''));
 assert.equal((await correct(0,{service_account_numbers:{alarm_com:'123456',telguard:'TG-1'}})).revision,1);
 await assert.rejects(correct(0,{notes:'Stale tab'}),'Concurrent correction is rejected');
 await correct(1,{personalInfo:{phone:'5559998888'},propertyInfo:{address_line1:'2 Corrected Street'}});
 await correct(2,{monthly_price:45,term_months:24,contract_terms:'Corrected reviewed terms [term].'});
 await correct(3,{emergencyContacts:[{name:'Updated First',phone:'5551111111',password:'new-one',canAuthorize:true},{name:'Updated Second',phone:'5552222222',password:'new-two',canAuthorize:false}]});
 let corrected=(await db.query('select * from security_contracts where id=$1',[reviewContract.id])).rows[0];
 assert.equal(corrected.service_account_numbers.alarm_com,'123456');
 assert.equal(corrected.onboarding_agreement_snapshot.personalInfo.phone,'5559998888');
 assert.equal(corrected.onboarding_agreement_snapshot.propertyInfo.address_line1,'2 Corrected Street');
 assert.equal(corrected.onboarding_original_snapshot.document.monthly_price,35,'Original signed price is retained');
 assert.equal(corrected.onboarding_original_snapshot.document.term_months,12,'Original signed term is retained');
 assert.equal(corrected.onboarding_revision,4);assert.equal(corrected.status,'pending_approval');
 assert.equal((await db.query('select count(*) from security_onboarding_corrections where contract_id=$1',[reviewContract.id])).rows[0].count,4);
 await assert.rejects(db.query("update security_contracts set onboarding_original_snapshot='{}' where id=$1",[reviewContract.id]),'Original submission cannot be overwritten directly');
 await role('postgres');
 await db.exec(await readFile(new URL('../../supabase/migrations/20261004171538_security_onboarding_returned_review.sql',import.meta.url),'utf8'));
 await role('authenticated',id(11));
 await staff('reject',reviewContract.id,{revision:4,reason:'Confirm the customer phone number'});
 await role('postgres');
 await db.query("update security_contracts set magic_link_token=$1,magic_link_expires_at=now()+interval '1 day' where id=$2",[id(89),reviewContract.id]);
 await role('anon');
 const returned=await rpc('get',reviewContract.id,id(89));
 assert.equal(returned.status,'rejected','Returned submission stays accessible through its original invitation');
 assert.equal(returned.signed_snapshot_available,true);assert.equal(returned.draft,null);
 await assert.rejects(rpc('save',reviewContract.id,id(89),{revision:0,current_step:1,form_data:form}),'A returned signed submission cannot be overwritten');
 await assert.rejects(rpc('get',reviewContract.id,id(88)),'A returned submission still requires the correct token');
 await role('postgres');
 await db.exec(await readFile(new URL('../../supabase/migrations/20261004172237_security_onboarding_staff_review_only.sql',import.meta.url),'utf8'));
 assert.equal((await db.query('select status from security_contracts where id=$1',[reviewContract.id])).rows[0].status,'pending_approval');
 await role('authenticated',id(11));
 await assert.rejects(staff('reject',reviewContract.id,{revision:4,reason:'No longer offered'}),/Update the submitted fields/);
 await correct(4,{monitoring_tax_classification_id:id(20)});
 await assert.rejects(staff('approve',reviewContract.id,{revision:4}),'Approval cannot act on a stale reviewed revision');
 await staff('approve',reviewContract.id,{revision:5});
 await correct(5,{notes:'Final account setup'});
 assert.equal((await staff('get',reviewContract.id)).status,'pending_approval','Approved corrections return for review');
 // Even a manager must have the existing Contract Management capability.
 await role('postgres');await db.exec(`CREATE OR REPLACE FUNCTION public.get_user_module_access(p_user uuid,p_module uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT p_user='${id(12)}'::uuid $$;`);
 await role('authenticated',id(12));await correct(6,{account_number:'Manager entered'});
 await role('postgres');await db.exec('CREATE OR REPLACE FUNCTION public.get_user_module_access(p_user uuid,p_module uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;');
 await role('authenticated',id(11));
 await correct(7,{security_billing_mode:'mail'});
 corrected=(await db.query('select * from security_contracts where id=$1',[reviewContract.id])).rows[0];
 assert.equal(Number(corrected.monthly_price),52);assert.equal(Number(corrected.mail_invoice_fee),7);
 assert.equal(corrected.onboarding_agreement_snapshot.autopay_authorization,null);
 assert.equal(Number(corrected.onboarding_agreement_snapshot.monthly_price),52,'Corrected snapshot includes the mailing fee once');
 await assert.rejects(correct(8,{security_billing_mode:'autopay'}),'Removing mail exception requires verified AutoPay');
 await correct(8,{security_billing_mode:'autopay',paymentMethodId:id(13),autopay_accepted:true});
 corrected=(await db.query('select * from security_contracts where id=$1',[reviewContract.id])).rows[0];
 assert.equal(Number(corrected.monthly_price),45);assert.equal(Number(corrected.onboarding_agreement_snapshot.mail_invoice_fee),0);assert.equal(corrected.onboarding_agreement_snapshot.autopay_authorization,portalMandate);
 assert.equal(corrected.onboarding_original_snapshot.document.monthly_price,35);
 // The decorated portal submit still mirrors the accepted property atomically.
 const portalContract=await staff('create',null,{...create,request_id:id(88)});
 await db.query("update security_contracts set status='pending_customer',magic_link_token=$1,magic_link_expires_at=now()+interval '1 day' where id=$2",[id(89),portalContract.id]);
 await role('anon');const portalReview=await rpc('get',portalContract.id,id(89));
 await rpc('submit',portalContract.id,id(89),{revision:0,form_data:form,signature:'data:image/png;base64,aGVsbG8=',accepted:true,autopay_accepted:true,document_version:portalReview.document_version});
 await role('authenticated',id(11));
 assert.equal((await db.query('select property_address from security_contracts where id=$1',[portalContract.id])).rows[0].property_address,form.propertyInfo.address_line1);
 // Invitation preparation does not invalidate the delivered link on provider failure.
 const unsigned=await staff('create',null,{...create,request_id:id(73),contact_id:otherContact});
 await db.query('update security_contracts set magic_link_token=$1 where id=$2',[id(74),unsigned.id]);
 const prepare=async req=>(await db.query('select public.security_prepare_invitation($1,$2) result',[unsigned.id,req])).rows[0].result;
 const attempt=await prepare(id(75));assert.equal((await prepare(id(76))).id,attempt.id,'Uncertain retries reuse the provider idempotency key');
 assert.equal((await db.query('select magic_link_token from security_contracts where id=$1',[unsigned.id])).rows[0].magic_link_token,id(74));
 await assert.rejects(db.query('select public.security_finish_invitation($1,$2)',[attempt.id,'mail-id']),'Staff cannot forge provider acceptance');
 await role('service_role');
 const msg={to:[attempt.recipient],subject:'Original',text:'Original'};
 const frozen=(await db.query('select public.security_invitation_message($1,$2) result',[attempt.id,JSON.stringify(msg)])).rows[0].result;
 const retry=(await db.query('select public.security_invitation_message($1,$2) result',[attempt.id,JSON.stringify({...msg,subject:'Changed'})])).rows[0].result;
 assert.deepEqual(retry,frozen,'Provider payload remains identical after template changes');
 await db.query('select public.security_finish_invitation($1,$2)',[attempt.id,'mail-id']);await db.query('select public.security_finish_invitation($1,$2)',[attempt.id,'mail-id']);
 await role('postgres');assert.equal((await db.query('select magic_link_token from security_contracts where id=$1',[unsigned.id])).rows[0].magic_link_token,attempt.token);
 await role('anon');
 const withSender=await rpc('get',unsigned.id,attempt.token);
 assert.deepEqual(withSender.support_contact,{name:'Sales Rep',email:'rep@example.com'});
 assert.equal(withSender.support_contact.organization_id,undefined);
 const originalVersion=withSender.document_version;
 await role('postgres');
 await db.query('update security_contracts set invitation_sent_by_user_id=$1 where id=$2',[id(1),unsigned.id]);
 await role('anon');
 assert.equal((await rpc('get',unsigned.id,attempt.token)).support_contact.email,'office@example.com','Portal identities never become sender contacts');
 await role('postgres');
 await db.query('update security_contracts set invitation_sent_by_user_id=$1 where id=$2',[id(11),unsigned.id]);
 await db.query('update profiles set is_active=false where id=$1',[id(11)]);
 await role('anon');
 const fallback=await rpc('get',unsigned.id,attempt.token);
 assert.equal(fallback.support_contact.email,'office@example.com');
 assert.equal(fallback.document_version,originalVersion,'Sender contact never changes agreement terms or version');
 await role('postgres');await db.query('update profiles set is_active=true where id=$1',[id(11)]);
 // Exercise the current paper and monitoring activation implementation.
 await db.exec(`CREATE SCHEMA storage;
   CREATE TABLE storage.objects (bucket_id text, name text, owner_id text, metadata jsonb);
   ALTER TABLE security_contracts ADD COLUMN mailed_paper_statements boolean NOT NULL DEFAULT false;`);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261209220000_security_activation_and_paper_evidence.sql',import.meta.url),'utf8'));
 await db.query('update security_payment_methods set verified_at=now() where id=$1',[id(13)]);
 await role('authenticated',id(11));
 const retained=await staff('create',null,{...create,request_id:id(97)});
 const retainedView=await staff('get',retained.id);
 const evidence={...paper,document_version:retainedView.document_version,paper_original_retained:true,
   paper_signature_date:'2026-11-16',mailed_paper_statements:false};
 await assert.rejects(staff('paper',retained.id,{...evidence,paper_original_retained:false}),/paper original is on file/);
 const scanPath=`${org}/${retained.id}/${id(98)}.pdf`;
 await assert.rejects(staff('paper',retained.id,{...evidence,signed_agreement_path:scanPath}),/submitting employee/);
 await staff('paper',retained.id,evidence);
 const retention=(await db.query('select status,onboarding_agreement_snapshot from security_contracts where id=$1',[retained.id])).rows[0];
 assert.equal(retention.status,'pending_approval');
 assert.equal(retention.onboarding_agreement_snapshot.paper_original_retained,true);
 assert.equal(retention.onboarding_agreement_snapshot.paper_entered_by,id(11));
 assert.equal(retention.onboarding_agreement_snapshot.signed_agreement_path,null);
 const correctNewAgreement=(patch)=>db.query('select public.security_correct_onboarding($1,0,$2,$3)',
   [retained.id,JSON.stringify(patch),'Requested change']);
 await assert.rejects(correctNewAgreement({monthly_price:60}),/new agreement for the customer to sign/);
 await assert.rejects(correctNewAgreement({term_months:24}),/new agreement for the customer to sign/);
 const unchanged=(await db.query('select monthly_price,term_months,onboarding_revision from security_contracts where id=$1',[retained.id])).rows[0];
 assert.equal(Number(unchanged.monthly_price),35);
 assert.equal(unchanged.term_months,12);
 assert.equal(unchanged.onboarding_revision,0);
 await db.query('select public.security_correct_onboarding($1,0,$2,$3)',[retained.id,JSON.stringify({monitoring_tax_classification_id:id(20)}),'Tax classification']);
 await staff('approve',retained.id,{revision:1});
 const revisedActivation={revision:1,monitoring_start_date:activationDates.start,first_payment_date:activationDates.first};
 await assert.rejects(staff('activate',retained.id,revisedActivation),/set up and tested/);
 await assert.rejects(staff('activate',retained.id,{...revisedActivation,monitoring_setup_confirmed:'true'}),/set up and tested/);
 await role('authenticated',id(12));
 await assert.rejects(staff('activate',retained.id,{...revisedActivation,monitoring_setup_confirmed:true}),/permission/);
 await role('authenticated',id(11));
 await staff('activate',retained.id,{...revisedActivation,monitoring_setup_confirmed:true});
 const attestation=(await db.query('select activated_at,monitoring_setup_confirmed_at,monitoring_setup_confirmed_by from security_contracts where id=$1',[retained.id])).rows[0];
 assert.equal(attestation.monitoring_setup_confirmed_by,id(11));
 assert.deepEqual(attestation.monitoring_setup_confirmed_at,attestation.activated_at);
 await assert.rejects(db.query('update security_contracts set monitoring_setup_confirmed_by=$1 where id=$2',[id(12),retained.id]),/recorded during activation/);
 await assert.rejects(staff('activate',retained.id,{...revisedActivation,monitoring_setup_confirmed:true}),/Approve the agreement/);
 const scanned=await staff('create',null,{...create,request_id:id(99)});
 const scannedView=await staff('get',scanned.id);
 const ownedScan=`${org}/${scanned.id}/${id(98)}.pdf`;
 await role('postgres');
 await db.query('insert into storage.objects values ($1,$2,$3,$4)',
   ['security-signed-agreements',ownedScan,id(11),JSON.stringify({mimetype:'application/pdf',size:4096})]);
 await role('authenticated',id(11));
 await staff('paper',scanned.id,{...evidence,document_version:scannedView.document_version,signed_agreement_path:ownedScan});
 const savedScan=(await db.query('select onboarding_agreement_snapshot from security_contracts where id=$1',[scanned.id])).rows[0].onboarding_agreement_snapshot;
 assert.equal(savedScan.signed_agreement_path,ownedScan);
 // Scheduling uses the existing contract dates, preserves already-sent payments,
 // and applies queue completion and contract changes in a single transaction.
 await role('postgres');
 await db.exec(`ALTER TABLE security_contracts ADD COLUMN cancellation_requested_at timestamptz,
   ADD COLUMN final_billing_date date, ADD COLUMN cancellation_reason text, ADD COLUMN cancelled_by_user_id uuid;
   CREATE TABLE security_contract_cancellations (id uuid PRIMARY KEY,contract_id uuid,contact_id uuid,organization_id uuid,
    requested_end_date date,cancellation_reason text,custom_reason text,status text,processed_by uuid,processed_at timestamptz);
   GRANT SELECT, UPDATE ON security_contract_cancellations TO authenticated;`);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261209221000_security_cancellation_effective_date.sql',import.meta.url),'utf8'));
 const scheduleCancellation=(contractId,date)=>db.query(
   "update security_contracts set status='cancelled',final_billing_date=$1,cancellation_reason='Requested by customer' where id=$2 returning status,final_billing_date::text,cancelled_by_user_id",
   [date,contractId]);
 const readCancellation=async contractId=>(await db.query('select status,final_billing_date::text,cancelled_by_user_id from security_contracts where id=$1',[contractId])).rows[0];

 await role('authenticated',id(11));
 let scheduledCancellation=(await scheduleCancellation(retained.id,activationDates.first)).rows[0];
 assert.equal(scheduledCancellation.status,'active','A future date leaves monitoring active');
 assert.equal(scheduledCancellation.final_billing_date,activationDates.first);
 assert.equal(scheduledCancellation.cancelled_by_user_id,id(11));
 await assert.rejects(db.query('update security_contracts set final_billing_date=current_date where id=$1',[retained.id]),/Only approved or active monitoring agreements/);

 await role('postgres');
 await db.query("insert into security_contract_cancellations values ($1,$2,$3,$4,$5,'other','Moved','pending',null,null)",[id(101),retained.id,contact,org,activationDates.start]);
 await db.query("insert into security_contract_cancellations values ($1,$2,$3,$4,$5,'other','Moved','pending',null,null)",[id(102),retained.id,otherContact,org,activationDates.start]);
 await role('authenticated',id(12));
 await assert.rejects(db.query("update security_contract_cancellations set status='completed' where id=$1",[id(101)]),/Contract Management permission/);
 await role('authenticated',id(11));
 await assert.rejects(db.query("update security_contract_cancellations set status='completed' where id=$1",[id(102)]),/no matching/);
 assert.equal((await db.query('select status from security_contract_cancellations where id=$1',[id(102)])).rows[0].status,'pending');
 await db.query("update security_contract_cancellations set status='completed' where id=$1",[id(101)]);
 assert.equal((await readCancellation(retained.id)).final_billing_date,activationDates.start);
 assert.equal((await readCancellation(retained.id)).status,'active');

 await role('service_role');
 await generate();
 await role('postgres');
 assert.equal((await db.query('select count(*) from security_billing_cycles where contract_id=$1',[retained.id])).rows[0].count,0,'A period intersecting the cutoff is never auto-invoiced');
 const leasedCycle=(await db.query('select id from security_billing_cycles where contract_id=$1 limit 1',[created.id])).rows[0].id;
 await db.query("update security_billing_cycles set state='ready',notice_sent_at=now()-interval '11 days',debit_after=now()-interval '1 day',lease_token=$1,lease_until=now()+interval '3 minutes' where id=$2",[id(103),leasedCycle]);
 await role('authenticated',id(11));
 await scheduleCancellation(created.id,activationDates.start);
 await role('service_role');
 const claim=(await db.query("select public.security_recurring_billing('charge',$1,$2) result",[leasedCycle,JSON.stringify({lease_token:id(103)})])).rows[0].result;
 assert.equal(claim,null,'An already leased charge is still blocked when its period intersects the cancellation');
 await role('postgres');
 assert.equal((await db.query('select state from security_billing_cycles where id=$1',[leasedCycle])).rows[0].state,'review');

 // Run the normal scheduler after the cutoff in an isolated clock fixture.
 await db.exec("alter table security_contracts disable trigger security_cancellation_guard");
 await db.query("update security_contracts set final_billing_date=(now() at time zone 'America/Chicago')::date where id=$1",[retained.id]);
 await db.exec("alter table security_contracts enable trigger security_cancellation_guard");
 await role('service_role');await generate();
 await role('postgres');
 assert.equal((await readCancellation(retained.id)).status,'cancelled');
 assert.equal((await readCancellation(retained.id)).cancelled_by_user_id,id(11));
 // The approved balance can be reduced or waived by a dealer Admin.
 await db.exec(`ALTER TABLE security_contract_cancellations
   ADD COLUMN buyout_amount numeric(10,2), ADD COLUMN monthly_rate numeric(10,2),
   ADD COLUMN months_remaining integer, ADD COLUMN contract_end_date date, ADD COLUMN is_early_termination boolean;`);
 await db.query(`update security_contract_cancellations set status='pending',buyout_amount=150,monthly_rate=50,
   months_remaining=3,contract_end_date=requested_end_date+90,is_early_termination=true where id=$1`,[id(101)]);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261209225000_security_cancellation_buyout_override.sql',import.meta.url),'utf8'));
 const override=(amount,reason)=>db.query('update security_contract_cancellations set buyout_override_amount=$1,buyout_override_reason=$2 where id=$3',[amount,reason,id(101)]);
 await role('authenticated',id(12));
 await assert.rejects(override(0,'Waived'),/Only a dealer Admin/);
 await role('authenticated',id(11));
 await assert.rejects(override(80,''),/override reason/);
 await assert.rejects(db.query('update security_contract_cancellations set buyout_amount=0 where id=$1',[id(101)]),/original buyout estimate/);
 await override(75,' Courtesy adjustment ');
 await override(0,'Approved waiver');
 const afterOverride=(await db.query('select buyout_amount,buyout_override_amount,buyout_override_reason,buyout_override_by,buyout_override_at from security_contract_cancellations where id=$1',[id(101)])).rows[0];
 assert.equal(Number(afterOverride.buyout_amount),150);
 assert.equal(Number(afterOverride.buyout_override_amount),0);
 assert.equal(afterOverride.buyout_override_reason,'Approved waiver');
 assert.equal(afterOverride.buyout_override_by,id(11));
 assert.ok(afterOverride.buyout_override_at);
 await assert.rejects(db.query('update security_contract_cancellations set requested_end_date=requested_end_date+1 where id=$1',[id(101)]),/must stay the same/);
 // Exercise staff-only form intake and the signed term boundary.
 await role('postgres');
 await db.exec(`ALTER TABLE security_contract_cancellations ALTER COLUMN id SET DEFAULT gen_random_uuid();
   GRANT INSERT ON security_contract_cancellations TO authenticated;
   UPDATE security_contract_cancellations SET status='cancelled';
   SET session_replication_role=replica;`);
 await db.query("update security_contracts set status='active',final_billing_date=null where id=$1",[retained.id]);
 await db.exec('SET session_replication_role=origin');
 await db.exec(await readFile(new URL('../../supabase/migrations/20261209230000_security_cancellation_term_review.sql',import.meta.url),'utf8'));
 const recordForm=async (date)=>(await db.query('select public.record_security_cancellation_form($1,$2,$3) id',
   [retained.id,date,'Customer returned completed form'])).rows[0].id;
 const setRequestStatus=(request,status)=>db.query('update security_contract_cancellations set status=$2 where id=$1',[request,status]);
 const dates=(await db.query(`select private.security_cancellation_term_end(c)::text term_end,
   (private.security_cancellation_term_end(c)-1)::text early from security_contracts c where id=$1`,[retained.id])).rows[0];
 await role('authenticated',id(1));
 const ownCancellationContact=await db.query('select * from public.security_monitoring_cancellation_contact($1)',[contact]);
 assert.deepEqual(ownCancellationContact.rows,[{email:'office@example.com'}]);
 assert.deepEqual((await db.query('select * from public.security_monitoring_cancellation_contact($1)',[otherContact])).rows,[]);
 await assert.rejects(recordForm(dates.early),/Contract Management permission/);
 await assert.rejects(db.query(`insert into security_contract_cancellations
   (contract_id,contact_id,organization_id,requested_end_date,status) values ($1,$2,$3,$4,'approved')`,
   [retained.id,contact,org,dates.early]),/Contract Management permission/);
 await role('authenticated',id(11));
 await assert.rejects(scheduleCancellation(retained.id,dates.early),/recorded cancellation form/);
 const atTerm=await recordForm(dates.term_end);
 assert.equal((await db.query('select buyout_review_required from security_contract_cancellations where id=$1',[atTerm])).rows[0].buyout_review_required,false);
 await setRequestStatus(atTerm,'cancelled');
 const early=await recordForm(dates.early);
 await assert.rejects(recordForm(dates.early),/already has an open/);
 const earlyRequest=(await db.query('select is_early_termination,buyout_review_required,contract_end_date::text from security_contract_cancellations where id=$1',[early])).rows[0];
 assert.deepEqual(earlyRequest,{is_early_termination:true,buyout_review_required:true,contract_end_date:dates.term_end});
 await setRequestStatus(early,'approved');
 await assert.rejects(setRequestStatus(early,'completed'),/confirm or waive/);
 assert.equal((await readCancellation(retained.id)).final_billing_date,null);
 await db.query('update security_contract_cancellations set buyout_override_amount=0,buyout_override_reason=$2 where id=$1',[early,'Approved waiver']);
 await setRequestStatus(early,'completed');
 assert.equal((await readCancellation(retained.id)).final_billing_date,dates.early);
 assert.equal((await readCancellation(retained.id)).status,'active');
 await assert.rejects(setRequestStatus(early,'pending'),/cannot be reopened/);
 // Run the buyout wrapper against the same atomic invoice writer used by Finance.
 await role('postgres');
 await db.exec(`CREATE FUNCTION public.get_user_org_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS
   $$ SELECT organization_id FROM public.profiles WHERE id=auth.uid() $$;
   CREATE FUNCTION public.can_view_all_org_invoices() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
   $$ SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND role IN ('admin','manager','service_manager','finance')) $$;
   ALTER TABLE invoices ALTER COLUMN organization_id SET DEFAULT public.get_user_org_id();
   ALTER TABLE invoices ADD COLUMN project_id uuid,ADD COLUMN sales_order_id uuid,
     ADD COLUMN customer_visible_on_submit boolean,ADD COLUMN tax_amount numeric,ADD COLUMN amount_paid numeric,
     ADD COLUMN tax_rate numeric,ADD COLUMN payment_terms text,ADD COLUMN billing_address_line2 text,
     ADD COLUMN bill_to_contact_id uuid,ADD COLUMN portal_visible boolean,ADD COLUMN manual_tax_verification_required boolean DEFAULT false;
   ALTER TABLE invoice_line_items ADD COLUMN product_id uuid,ADD COLUMN sku text,ADD COLUMN cost numeric,
     ADD COLUMN source_type text,ADD COLUMN notes text,ADD COLUMN notes_visible_on_invoice boolean;
   SET session_replication_role=replica;`);
 await db.query('update security_contracts set final_billing_date=null where id=$1',[retained.id]);
 await db.exec('SET session_replication_role=origin');
 const manualInvoices=await readFile(new URL('../../supabase/migrations/20261119203000_fix_manual_exempt_invoice.sql',import.meta.url),'utf8');
 await db.exec(manualInvoices.slice(manualInvoices.indexOf('CREATE FUNCTION public.create_manual_invoice_atomic')));
 const verifiedTax=await readFile(new URL('../../supabase/migrations/20261120190000_require_verified_manual_invoice_tax.sql',import.meta.url),'utf8');
 await db.exec(verifiedTax.slice(verifiedTax.indexOf('DO $migration$'),verifiedTax.indexOf('REVOKE EXECUTE')));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261209231000_security_buyout_draft_invoice.sql',import.meta.url),'utf8'));
 await db.query('insert into tax_classifications values ($1,$2,true,$3)',[id(999),id(998),'Another dealer']);
 const buyoutInvoice=async (request,taxClass=null,scenario=null,discount=null)=>(await db.query(
   'select public.security_buyout_invoice($1,$2,$3,$4) result',[request,taxClass,scenario,discount])).rows[0].result;
 await role('authenticated',id(11));
 await assert.rejects(buyoutInvoice(early),/positive Admin-confirmed/);
 const payable=await recordForm(dates.early);
 await assert.rejects(buyoutInvoice(payable),/completed cancellation/);
 await db.query('update security_contract_cancellations set buyout_override_amount=82.53,buyout_override_reason=$2 where id=$1',
   [payable,'Confirmed from agreement']);
 await setRequestStatus(payable,'approved');
 await setRequestStatus(payable,'completed');
 await role('postgres');
 const buyoutDraft=(await db.query('select invoice_id from private.security_buyout_invoices where cancellation_id=$1',[payable])).rows[0].invoice_id;
 await role('postgres',id(11));
 await assert.rejects(db.query("update invoices set status='submitted' where id=$1",[buyoutDraft]),/review the buyout tax settings/);
 await role('authenticated',id(1));
 await assert.rejects(buyoutInvoice(payable),/Only a dealer Admin/);
 await role('authenticated',id(11));
 assert.deepEqual(await buyoutInvoice(payable),{invoice_id:buyoutDraft,review_tax:true,discounted:false});
 await assert.rejects(buyoutInvoice(payable,id(999),'security_monitoring'),/active dealer tax classification/);
 assert.deepEqual(await buyoutInvoice(payable,id(20),'security_monitoring'),{invoice_id:buyoutDraft,review_tax:false,discounted:false});
 assert.equal((await buyoutInvoice(payable)).invoice_id,buyoutDraft,'Repeated lookups return the same invoice');
 await role('postgres');
 const buyoutDraftData=(await db.query(`select i.status,i.contact_id,i.subtotal,i.amount_paid,i.manual_tax_verification_required,
   i.tax_project_type,l.amount,l.tax_classification_id,l.quantity from invoices i
   join invoice_line_items l on l.invoice_id=i.id where i.id=$1`,[buyoutDraft])).rows;
 assert.deepEqual(buyoutDraftData,[{status:'draft',contact_id:contact,subtotal:'82.53',amount_paid:'0',
   manual_tax_verification_required:true,tax_project_type:'security_monitoring',amount:'82.53',tax_classification_id:id(20),quantity:'1'}]);
 await role('authenticated',id(11));
 assert.deepEqual(await buyoutInvoice(payable,null,null,'Customer accommodation'),{invoice_id:buyoutDraft,review_tax:false,discounted:true});
 await buyoutInvoice(payable,null,null,'Repeated request');
 await role('postgres');
 assert.deepEqual((await db.query(`select i.status,i.amount_due,b.discount_reason,b.discounted_by,
   (select sum(amount) from invoice_line_items where invoice_id=i.id) as line_total
   from invoices i join private.security_buyout_invoices b on b.invoice_id=i.id where i.id=$1`,[buyoutDraft])).rows[0],
   {status:'void',amount_due:'0',discount_reason:'Customer accommodation',discounted_by:id(11),line_total:'0.00'});
 await role('postgres',id(11));
 await assert.rejects(db.query("update invoices set status='submitted' where id=$1",[buyoutDraft]),/review the buyout tax settings/);
 // Labels use actual billing relationships and remain scoped to the invoice viewer.
 await db.exec(`ALTER TABLE invoices ADD COLUMN work_order_billing_request_id uuid;
   CREATE TABLE recurring_invoices(invoice_id uuid,subscription_id uuid,organization_id uuid);
   CREATE TABLE recurring_subscriptions(id uuid,organization_id uuid,contact_id uuid,plan_id uuid);
   CREATE TABLE recurring_plans(id uuid,organization_id uuid,plan_type text);
   CREATE TABLE work_order_invoice_links(invoice_id uuid,organization_id uuid,work_order_id uuid);
   CREATE TABLE work_orders(id uuid,company_id uuid,work_order_type_id uuid,type text);
   CREATE TABLE work_order_options(id uuid,organization_id uuid,behavior text);
   CREATE TABLE invoice_staff_assignments(invoice_id uuid PRIMARY KEY,invoice_kind text);`);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261209232000_invoice_list_categories.sql',import.meta.url),'utf8'));
 const seedInvoice=async (value,type='standard',taxScenario=null)=>{
   await db.query('insert into invoices(id,organization_id,company_id,contact_id,invoice_type,tax_project_type,created_by) values ($1,$2,$2,$3,$4,$5,$6)',
     [value,org,contact,type,taxScenario,id(11)]);
 };
 await seedInvoice(id(901),'progress');
 await seedInvoice(id(902));
 await seedInvoice(id(903));
 await seedInvoice(id(904),'recurring');
 await seedInvoice(id(905),'recurring','security_monitoring');
 await seedInvoice(id(906));
 await db.query('insert into work_orders values ($1,$2,null,$3)',[id(910),org,'service']);
 await db.query('insert into work_order_invoice_links values ($1,$2,$3)',[id(902),org,id(910)]);
 await db.query('insert into invoice_staff_assignments values ($1,$2)',[id(903),'retail']);
 await db.query('insert into recurring_plans values ($1,$2,$3)',[id(911),org,'vip']);
 await db.query('insert into recurring_subscriptions values ($1,$2,$3,$4)',[id(912),org,contact,id(911)]);
 await db.query('insert into recurring_invoices values ($1,$2,$3)',[id(904),id(912),org]);
 const invoiceCategory=async (value)=>(await db.query('select public.invoice_list_category(i) category from invoices i where id=$1',[value])).rows[0].category;
 assert.deepEqual(await Promise.all([buyoutDraft,id(901),id(902),id(903),id(904),id(905),id(906)].map(invoiceCategory)),
   ['Contract Buyout','Project','Service','Retail','VIP','Monitoring','Standard']);
 await role('postgres',id(1));
 assert.equal(await invoiceCategory(buyoutDraft),null);
 await role('postgres',id(11));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261209233000_require_manual_invoice_designation.sql',import.meta.url),'utf8'));
 const manualHeader={contact_id:contact,total:45,subtotal:45,tax_project_type:'general_installation_repair'};
 const manualLines=[{description:'Manual charge',quantity:1,unit_price:45,amount:45}];
 const createDesignated=(header,designation)=>db.query('select public.create_designated_manual_invoice($1,$2,$3) id',
   [JSON.stringify(header),JSON.stringify(manualLines),designation]);
 const invoiceCount=async ()=>(await db.query('select count(*) from invoices')).rows[0].count;
 const beforeDesignation=await invoiceCount();
 await assert.rejects(createDesignated(manualHeader,null),/Select Retail or Service/);
 assert.equal(await invoiceCount(),beforeDesignation);
 const designated=(await createDesignated(manualHeader,'retail')).rows[0].id;
 assert.equal(await invoiceCategory(designated),'Retail');
 const serviceDraft=(await createDesignated(manualHeader,'service')).rows[0].id;
 assert.equal(await invoiceCategory(serviceDraft),'Service');
 const projectDraft=(await createDesignated({...manualHeader,project_id:id(939)},null)).rows[0].id;
 assert.equal(await invoiceCategory(projectDraft),'Project');
 // Link an issued activation invoice and start recurring service after its covered month.
 await role('postgres');
 await db.exec('SET session_replication_role=replica');
 await db.query(`update security_contracts set status='approved',final_billing_date=null,monitoring_start_date=null,
   first_payment_date=null,security_billing_anchor=null,security_billing_period=0,
   monitoring_setup_confirmed_at=null,monitoring_setup_confirmed_by=null where id=$1`,[retained.id]);
 await db.exec('SET session_replication_role=origin');
 await db.exec(await readFile(new URL('../../supabase/migrations/20261209234000_security_activation_invoice_link.sql',import.meta.url),'utf8'));
 const linkDates=(await db.query(`select ((now() at time zone 'America/Chicago')::date)::text today,
   (date_trunc('month', now() at time zone 'America/Chicago')+interval '1 month')::date::text next_month`)).rows[0];
 await db.exec(await readFile(new URL('../../supabase/migrations/20261209234500_monitoring_account_providers.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261209235000_draft_monitoring_first_invoice.sql',import.meta.url),'utf8'));
 const draftFirst=async (date=null,numbers=null,accounts=null)=>(await db.query('select public.security_first_invoice($1,$2,$3,$4) result',
   [retained.id,date,numbers ? JSON.stringify(numbers) : null,accounts ? JSON.stringify(accounts) : null])).rows[0].result;
 await role('authenticated',id(1));
 await assert.rejects(draftFirst(linkDates.today),/Contract Management access/);
 await role('authenticated',id(11));
 assert.equal(await draftFirst(),null);
 const accountNumbers={primary:' 00123 ',services:{alarm_com:' 00987 ',telguard:''}};
 const autoFirst=await draftFirst(linkDates.today,accountNumbers);
 assert.deepEqual((await db.query('select account_number,service_account_numbers from security_contracts where id=$1',[retained.id])).rows[0],
   {account_number:'00123',service_account_numbers:{alarm_com:'00987'}});
 await assert.rejects(draftFirst(linkDates.today,{primary:'',services:{unlisted:'123'}}),/valid monitoring account numbers/);
 assert.equal(autoFirst.status,'draft');
 assert.deepEqual(await draftFirst(linkDates.today),autoFirst);
 const providers=(await db.query('select * from public.security_monitoring_provider_options($1)',[org])).rows;
 assert.equal(providers.length,8);
 const cms=providers.find(provider=>provider.name==='CMS');
 const alarm=providers.find(provider=>provider.name==='Alarm.com');
 const monitoringAccounts=[{provider_id:cms.id,account_number:'00123',services:['dial_up']},
   {provider_id:alarm.id,account_number:'00987',services:['alarm_com','video_monitoring']}];
 assert.deepEqual(await draftFirst(linkDates.today,null,monitoringAccounts),autoFirst);
 assert.deepEqual((await db.query('select provider_id,account_number,services from security_monitoring_accounts where contract_id=$1 order by position',[retained.id])).rows,monitoringAccounts);
 await assert.rejects(draftFirst(linkDates.today,null,[{...monitoringAccounts[0],provider_id:id(999)}]),/dealer monitoring provider/);
 await db.query('select * from public.security_monitoring_provider_options($1,$2,$3)',[org,cms.id,'CMS Central']);
 assert.equal((await db.query('select name from security_monitoring_providers where id=$1',[cms.id])).rows[0].name,'CMS Central');
 await role('authenticated',id(1));
 await assert.rejects(db.query('select * from public.security_monitoring_provider_options($1)',[org]),/Security Onboarding access/);

 await role('postgres');
 const draftCoverage=(await db.query(`select i.status,i.total,i.manual_tax_verification_required,
   l.description,l.amount,round(((c.onboarding_agreement_snapshot->>'monthly_price')::numeric -
   coalesce((c.onboarding_agreement_snapshot->>'mail_invoice_fee')::numeric,0))
   * ($2::date-$3::date)/($2::date-date_trunc('month',$3::date)::date),2) expected
   from invoices i join invoice_line_items l on l.invoice_id=i.id
   join security_contracts c on c.id=$4 where i.id=$1 order by l.sort_order limit 1`,
   [autoFirst.invoice_id,linkDates.next_month,linkDates.today,retained.id])).rows[0];
 assert.equal(draftCoverage.amount,draftCoverage.expected);
 assert.ok(draftCoverage.description.includes(linkDates.today));
 assert.equal(draftCoverage.manual_tax_verification_required,true);
 assert.equal(draftCoverage.status,'draft');
 await db.query('delete from invoices where id=$1',[autoFirst.invoice_id]);
 await db.query(`insert into invoices(id,organization_id,company_id,contact_id,invoice_type,tax_project_type,status,invoice_date,total,created_by)
   values ($1,$2,$2,$3,'standard','security_monitoring','draft',$4,42,$5)`,[id(930),org,contact,linkDates.today,id(11)]);
 const activationWithInvoice={...revisedActivation,monitoring_start_date:linkDates.today,first_payment_date:linkDates.today,
   activation_invoice_id:id(930),monitoring_setup_confirmed:true};
 await role('authenticated',id(11));
 await assert.rejects(db.query('update security_contracts set activation_invoice_id=$1 where id=$2',[id(930),retained.id]),/during authorized account activation/);
 await assert.rejects(staff('activate',retained.id,activationWithInvoice),/issued monitoring invoice/);
 await role('postgres');
 await db.query("update invoices set status='submitted',contact_id=$2 where id=$1",[id(930),otherContact]);
 await role('authenticated',id(11));
 await assert.rejects(staff('activate',retained.id,activationWithInvoice),/issued monitoring invoice/);
 await role('postgres');
 await db.query('update invoices set contact_id=$2 where id=$1',[id(930),contact]);
 await role('authenticated',id(11));
 await staff('activate',retained.id,activationWithInvoice);
 const linkedSchedule=(await db.query(`select activation_invoice_id,monitoring_start_date::text,first_payment_date::text,
   security_billing_anchor::text,security_billing_period from security_contracts where id=$1`,[retained.id])).rows[0];
 assert.deepEqual(linkedSchedule,{activation_invoice_id:id(930),monitoring_start_date:linkDates.today,
   first_payment_date:linkDates.next_month,security_billing_anchor:linkDates.next_month,security_billing_period:0});
 await assert.rejects(db.query('update security_contracts set activation_invoice_id=null where id=$1',[retained.id]),/during authorized account activation/);
 await role('service_role');
 await generate();
 await role('postgres');
 const overlappingCycles=(await db.query('select count(*) from security_billing_cycles where contract_id=$1 and period_start<$2',
   [retained.id,linkDates.next_month])).rows[0].count;
 assert.equal(overlappingCycles,0,'Scheduler never duplicates the period on the issued activation invoice');
 console.log('Staff onboarding tests passed: module access, atomic creation/rollback/retries, shared form validation, real verified payment, signed entry, immutable terms, approval before activation, audited field corrections, preserved original submission, concurrent edits, manager permissions, and invitation delivery reconciliation.');
}
