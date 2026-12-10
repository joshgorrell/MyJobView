import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const db = new PGlite();
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
 CREATE SCHEMA auth; CREATE SCHEMA storage;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
 CREATE TABLE organizations(id uuid PRIMARY KEY);
 CREATE TABLE profiles(id uuid PRIMARY KEY,organization_id uuid);
 CREATE FUNCTION get_user_org_id() RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$ SELECT organization_id FROM profiles WHERE id=auth.uid() $$;
 CREATE FUNCTION flow_has_module_access(text) RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.access',true),'true')='true' $$;
 CREATE TABLE proposals(id uuid PRIMARY KEY);
 CREATE TABLE review_requests(id uuid PRIMARY KEY,organization_id uuid,review_completed boolean DEFAULT false);
 ALTER TABLE review_requests ENABLE ROW LEVEL SECURITY;
 CREATE POLICY requests ON review_requests FOR ALL TO authenticated USING(organization_id=get_user_org_id()) WITH CHECK(organization_id=get_user_org_id());
 CREATE TABLE notifications(user_id uuid,organization_id uuid,type text,title text,body text,related_id uuid);
 CREATE TABLE storage.objects(bucket_id text,name text);
 ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
 CREATE POLICY broad_legacy_storage ON storage.objects FOR ALL TO authenticated USING(true) WITH CHECK(true);
 GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO authenticated;
 CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 GRANT USAGE ON SCHEMA public,auth,storage TO anon,authenticated,service_role;
 GRANT ALL ON ALL TABLES IN SCHEMA public,storage TO service_role;
 GRANT SELECT,INSERT,UPDATE,DELETE ON review_requests TO authenticated;
 INSERT INTO organizations VALUES('${id(1)}'),('${id(2)}');
 INSERT INTO profiles VALUES('${id(10)}','${id(1)}'),('${id(11)}','${
  id(1)
}'),('${id(12)}','${id(1)}'),('${id(20)}','${id(2)}');
 INSERT INTO review_requests(id,organization_id) VALUES('${id(30)}','${id(1)}');
`);
await db.exec(
  await readFile(
    new URL(
      "../../supabase/migrations/20260930151037_lost_opportunity_reviews.sql",
      import.meta.url,
    ),
    "utf8",
  ),
);
await db.exec(`SET ROLE service_role;
 UPDATE review_requests SET request_type='lost_opportunity';
 INSERT INTO storage.objects VALUES('lost-review-bids','private.pdf');
 INSERT INTO lost_review_owners VALUES('${id(1)}','${id(10)}');
 INSERT INTO lost_review_details(request_id,organization_id,opportunity_name,title) VALUES('${
  id(30)
}','${id(1)}','External home theater','Why did we lose?');
 INSERT INTO lost_review_tokens(request_id,token_hash) VALUES('${
  id(30)
}','secret');
 INSERT INTO lost_review_responses(request_id,message,recoverable) VALUES('${
  id(30)
}','I wanted better follow-up','maybe');
 RESET ROLE;`);
assert.equal(
  (await db.query("SELECT * FROM notifications")).rows[0].user_id,
  id(10),
  "Only owner is notified",
);
assert.equal(
  (await db.query("SELECT review_completed FROM review_requests")).rows[0]
    .review_completed,
  true,
  "Completion is atomic",
);
assert.ok(
  (await db.query("SELECT responded_at FROM lost_review_details")).rows[0]
    .responded_at,
);
async function as(n, role = "authenticated") {
  await db.exec(`RESET ROLE; SET test.uid='${id(n)}'; SET ROLE ${role};`);
}
async function count(table) {
  return (await db.query(`SELECT * FROM ${table}`)).rows.length;
}
await as(10);
assert.equal(
  await count("storage.objects"),
  0,
  "Legacy broad storage policies cannot expose bids",
);
await assert.rejects(
  db.exec(
    "INSERT INTO storage.objects VALUES('lost-review-bids','forged.pdf')",
  ),
  "Direct uploads denied",
);
assert.equal(await count("lost_review_responses"), 1, "Owner sees response");
await assert.rejects(
  db.query("SELECT * FROM lost_review_tokens"),
  "Owner cannot retrieve tokens",
);
await as(11);
assert.equal(await count("lost_review_details"), 1, "Sender sees tracking");
assert.equal(
  await count("lost_review_responses"),
  0,
  "Salesperson cannot see private response",
);
await as(12);
assert.equal(
  await count("lost_review_responses"),
  0,
  "Other admin is not owner",
);
await assert.rejects(
  db.exec(`UPDATE lost_review_details SET shared_at=now()`),
  "Cannot self-share",
);
await assert.rejects(
  db.exec(`INSERT INTO lost_review_owners VALUES('${id(2)}','${id(12)}')`),
  "Cannot designate self as owner directly",
);
await db.exec(`DELETE FROM review_requests WHERE id='${id(30)}'`);
assert.equal(
  await count("lost_review_details"),
  1,
  "Cannot erase owner-only feedback",
);
await as(20);
assert.equal(await count("lost_review_details"), 0);
assert.equal(
  await count("lost_review_responses"),
  0,
  "Cross dealer read denied",
);
await as(99, "anon");
await assert.rejects(
  db.query("SELECT * FROM lost_review_responses"),
  "Anonymous direct reads denied",
);
await db.exec(
  `RESET ROLE; SET ROLE service_role; UPDATE lost_review_details SET reviewed_at=now(),shared_at=now(); RESET ROLE;`,
);
await as(11);
assert.equal(
  await count("lost_review_responses"),
  1,
  "Explicit sharing enables same dealer read",
);
await db.exec(`SET test.access='false'`);
assert.equal(
  await count("lost_review_responses"),
  0,
  "Revoked Reviews permission prevents shared reads",
);
await db.exec(`SET test.access='true'`);
await as(20);
assert.equal(
  await count("lost_review_responses"),
  0,
  "Sharing never crosses dealers",
);
await db.exec("RESET ROLE");
assert.equal(
  (await db.query("SELECT public FROM storage.buckets")).rows[0].public,
  false,
  "Bids remain in private storage",
);
assert.equal(
  (await db.query("SELECT proposal_id FROM lost_review_details")).rows[0]
    .proposal_id,
  null,
  "External proposals require no MJV proposal",
);
await assert.rejects(
  db.exec(
    `INSERT INTO lost_review_responses(request_id,message,recoverable) VALUES('${
      id(30)
    }','duplicate','yes')`,
  ),
  "Repeat submission cannot overwrite feedback",
);
await db.exec(
  `ALTER TABLE profiles ADD COLUMN role text DEFAULT 'sales', ADD COLUMN is_active boolean DEFAULT true, ADD COLUMN email text DEFAULT 'test@example.com', ADD COLUMN full_name text DEFAULT 'Test user', ADD COLUMN role_id uuid;
CREATE TABLE department_modules(id uuid,module_key text,is_active boolean);
CREATE TABLE user_permission_overrides(user_id uuid,module_id uuid,override_type text);
CREATE TABLE role_module_access(role_id uuid,module_id uuid,has_access boolean);
INSERT INTO department_modules VALUES('${id(99)}','reviews',true);
GRANT SELECT ON department_modules,user_permission_overrides,role_module_access TO service_role;
UPDATE profiles SET role='admin' WHERE id='${id(10)}';
UPDATE profiles SET role='manager' WHERE id='${id(12)}';
UPDATE profiles SET role='admin' WHERE id='${id(20)}';
GRANT SELECT,UPDATE ON profiles TO authenticated;`,
);
await db.exec(
  await readFile(
    new URL(
      "../../supabase/migrations/20260930155602_lost_review_user_permissions.sql",
      import.meta.url,
    ),
    "utf8",
  ),
);
await as(11);
assert.equal(
  (await db.query(
    "SELECT can_send_lost_opportunity_reviews FROM profiles WHERE id=$1",
    [id(11)],
  )).rows[0].can_send_lost_opportunity_reviews,
  true,
  "Sales defaults to send",
);
assert.equal(
  await count("lost_review_responses"),
  0,
  "Old sharing does not grant viewing permission",
);
await assert.rejects(
  db.exec(
    `UPDATE profiles SET can_view_lost_opportunity_submissions=true WHERE id='${
      id(11)
    }'`,
  ),
  "Sales cannot self-grant view",
);
await as(12);
assert.equal(
  await count("lost_review_responses"),
  0,
  "Managers require explicit viewing permission",
);
await as(10);
await db.exec(
  `UPDATE profiles SET can_send_lost_opportunity_reviews=false,can_view_lost_opportunity_submissions=true WHERE id='${
    id(12)
  }'`,
);
await as(12);
assert.equal(
  await count("lost_review_responses"),
  1,
  "View-only permission works independently of send",
);
await as(10);
await db.exec(
  `UPDATE profiles SET can_view_lost_opportunity_submissions=false WHERE id='${
    id(12)
  }'`,
);
await as(12);
assert.equal(
  await count("lost_review_responses"),
  0,
  "Revocation hides previously shared responses",
);
await as(20);
assert.equal((await db.query("SELECT can_view_lost_opportunity_submissions FROM profiles WHERE id=$1",[id(20)])).rows[0].can_view_lost_opportunity_submissions,true,"Admins default to viewing permission");
assert.equal(
  await count("lost_review_responses"),
  0,
  "Permission change never crosses tenant",
);
await db.exec(`RESET ROLE; SET ROLE service_role;
UPDATE profiles SET notify_lost_opportunity_submissions=true WHERE id='${
  id(10)
}';
INSERT INTO review_requests(id,organization_id,request_type) VALUES('${
  id(31)
}','${id(1)}','lost_opportunity');
INSERT INTO lost_review_details(request_id,organization_id,opportunity_name,title) VALUES('${
  id(31)
}','${id(1)}','External quote','Tell us why');
INSERT INTO lost_review_responses(request_id,message,recoverable) VALUES('${
  id(31)
}','Thanks','no'); RESET ROLE;`);
const alerts =
  (await db.query("SELECT user_id FROM notifications WHERE related_id=$1", [
    id(31),
  ])).rows;
assert.deepEqual(
  alerts.map((v) => v.user_id),
  [id(10)],
  "Only permitted viewers receive alerts",
);
console.log(
  "Independent permissions, defaults, self-grant protection, revocation and legacy sharing tests passed.",
);
await db.exec(await readFile(new URL('../../supabase/migrations/20261001160418_lost_review_viewed_audit.sql', import.meta.url), 'utf8'));
await db.exec(`SET ROLE service_role; UPDATE lost_review_details SET reviewed_by='${id(10)}' WHERE request_id='${id(30)}'; RESET ROLE;`);
assert.equal((await db.query('SELECT reviewed_by FROM lost_review_details WHERE request_id=$1', [id(30)])).rows[0].reviewed_by, id(10), 'First reviewer can be recorded');
await as(11);
await assert.rejects(db.exec(`UPDATE lost_review_details SET reviewed_by='${id(11)}'`), 'Employees cannot forge review audit directly');
await db.exec('RESET ROLE');
await db.exec(await readFile(new URL('../../supabase/migrations/20261001162100_lost_review_office_bid_formats.sql', import.meta.url), 'utf8'));
const bucket = (await db.query("SELECT public,allowed_mime_types FROM storage.buckets WHERE id='lost-review-bids'")).rows[0];
assert.equal(bucket.public, false, 'Office bids retain private storage');
for (const type of ['application/msword','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']) assert.ok(bucket.allowed_mime_types.includes(type), 'Office type accepted by bucket: ' + type);
await db.exec(await readFile(new URL('../../supabase/migrations/20261001164956_lost_job_admin_assessments.sql', import.meta.url), 'utf8'));
await db.exec(`SET ROLE service_role; INSERT INTO lost_review_assessments(request_id,organization_id,primary_reason,preventability,attention_rating,created_by,updated_by) VALUES('${id(30)}','${id(1)}','lowest_price','no',5,'${id(10)}','${id(10)}'); RESET ROLE;`);
await as(10);
assert.equal(await count('lost_review_assessments'),1,'Same-company admin sees assessment');
await assert.rejects(db.exec(`UPDATE lost_review_assessments SET attention_rating=1`),'Direct assessment writes denied');
await db.exec("SET test.access='false'");
assert.equal(await count('lost_review_assessments'),0,'Revoked Reviews module hides assessments');
await db.exec("SET test.access='true'");
await as(11);
assert.equal(await count('lost_review_assessments'),0,'Sales cannot read admin coaching');
await as(20);
assert.equal(await count('lost_review_assessments'),0,'Other-company admin cannot read coaching');
await db.exec('RESET ROLE; SET ROLE anon');
await assert.rejects(db.query('SELECT * FROM lost_review_assessments'),'Public cannot read assessments');
await db.exec('RESET ROLE');
await assert.rejects(db.exec('UPDATE lost_review_assessments SET attention_rating=6'),'Out-of-range ratings rejected');
await assert.rejects(db.exec("UPDATE lost_review_assessments SET contributing_reasons=ARRAY['invalid']"),'Invalid reasons rejected');
console.log('Admin assessment privacy, write protection, tenant boundaries and rating constraints passed.');
await db.close();
console.log(
  "Lost opportunity review privacy, sharing, completion, owner notification, external proposal and tenant tests passed.",
);

 // Isolated feedback timeline ledger regression: no live producers or email.
 const ledgerDb = new PGlite();
 await ledgerDb.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
 CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
 CREATE TABLE organizations(id uuid PRIMARY KEY);
 CREATE TABLE profiles(id uuid PRIMARY KEY, organization_id uuid, role text);
 GRANT USAGE ON SCHEMA auth,public TO authenticated,service_role,anon;
 GRANT SELECT ON profiles TO authenticated;
 INSERT INTO organizations VALUES('${id(1)}'),('${id(2)}');
 INSERT INTO profiles VALUES('${id(10)}','${id(1)}','admin'),('${id(11)}','${id(1)}','sales'),('${id(20)}','${id(2)}','owner');
 `);
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128135000_feedback_timeline_event_foundation.sql', import.meta.url),'utf8'));
 const insertEvent = `INSERT INTO feedback_timeline_events(organization_id,timeline_key,source_id,occurrence_key,occurred_at) VALUES('${id(1)}','service_completion','${id(30)}','resolution-1',now())`;
 await ledgerDb.exec('SET ROLE service_role');
 await ledgerDb.exec(insertEvent);
 await assert.rejects(ledgerDb.exec(insertEvent), 'Duplicate occurrence rejected');
 await ledgerDb.exec(insertEvent.replace('resolution-1','resolution-2'));
 await assert.rejects(ledgerDb.exec("UPDATE feedback_timeline_events SET cancelled_at=now()"), 'Cancellation reason required');
 await ledgerDb.exec("UPDATE feedback_timeline_events SET cancelled_at=now(), cancellation_reason='reopened' WHERE occurrence_key='resolution-1'");
 for (const [user, expected] of [[10,2],[11,0],[20,0]]) {
   await ledgerDb.exec(`RESET ROLE; SET test.uid='${id(user)}'; SET ROLE authenticated;`);
   assert.equal((await ledgerDb.query('SELECT * FROM feedback_timeline_events')).rows.length, expected);
   await assert.rejects(ledgerDb.exec(insertEvent), 'Staff cannot forge events');
   await assert.rejects(ledgerDb.exec('DELETE FROM feedback_timeline_events'), 'Staff cannot erase audit history');
 }
 await ledgerDb.exec('RESET ROLE; SET ROLE anon');
 await assert.rejects(ledgerDb.query('SELECT * FROM feedback_timeline_events'));
 await ledgerDb.exec('RESET ROLE');
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128141500_feedback_service_resolution_transition.sql', import.meta.url),'utf8'));
 for (const [before, after, expected] of [
   ['in_progress','closed','record'], ['scheduled','closed','record'],
   ['closed','closed',null], ['closed','open','cancel'],
   ['closed','cancelled','cancel'], ['cancelled','closed',null],
   ['open','in_progress',null], [null,'closed',null]
 ]) {
   const result = await ledgerDb.query('SELECT public.feedback_service_resolution_transition($1,$2) AS action',[before,after]);
   assert.equal(result.rows[0].action,expected);
 }
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128142000_feedback_service_ledger_adapter.sql', import.meta.url),'utf8'));
 await ledgerDb.exec(`
 CREATE TABLE service_requests(id uuid PRIMARY KEY, organization_id uuid, status text);
 CREATE TRIGGER test_service_resolution AFTER UPDATE ON service_requests
 FOR EACH ROW EXECUTE FUNCTION public.capture_feedback_service_resolution();
 INSERT INTO service_requests VALUES('${id(40)}','${id(1)}','closed'),('${id(41)}','${id(1)}','open');
 UPDATE service_requests SET status='closed' WHERE id='${id(41)}';
 UPDATE service_requests SET status='closed' WHERE id='${id(41)}';
 UPDATE service_requests SET status='open' WHERE id='${id(41)}';
 UPDATE service_requests SET status='closed' WHERE id='${id(41)}';
 `);
 const captured = (await ledgerDb.query("SELECT source_id,cancelled_at FROM feedback_timeline_events WHERE source_id IN ($1,$2)",[id(40),id(41)])).rows;
 assert.equal(captured.length,2,'Only actual closure transitions captured');
 assert.ok(captured.every(row => row.source_id===id(41)));
 assert.equal(captured.filter(row => row.cancelled_at!==null).length,1,'Reopening cancels prior occurrence');
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128142500_feedback_project_milestone_transition.sql', import.meta.url),'utf8'));
 for (const [before,after,expected] of [
   [null,'2026-11-28','record'], [null,'2026-11-29',null],
   ['2026-11-28','2026-11-28',null], ['2026-11-28',null,'cancel'],
   ['2026-11-28','2026-11-29','cancel'], ['2026-11-27','2026-11-28','correct'],
   ['2026-11-29','2026-11-28','record'], [null,'infinity',null]
 ]) {
   const result=await ledgerDb.query("SELECT public.feedback_project_milestone_transition($1::date,$2::date,'2026-11-28'::date) AS action",[before,after]);
   assert.equal(result.rows[0].action,expected);
 }
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128143000_feedback_project_ledger_adapter.sql', import.meta.url),'utf8'));
 await ledgerDb.exec(`
 CREATE TABLE projects(id uuid PRIMARY KEY, organization_id uuid, substantial_completion_date date);
 CREATE TRIGGER test_project_completion AFTER UPDATE ON projects
 FOR EACH ROW EXECUTE FUNCTION public.capture_feedback_project_completion();
 INSERT INTO projects VALUES('${id(50)}','${id(1)}',CURRENT_DATE-10),('${id(51)}','${id(1)}',NULL);
 UPDATE projects SET substantial_completion_date=CURRENT_DATE-9 WHERE id='${id(50)}';
 UPDATE projects SET substantial_completion_date=CURRENT_DATE WHERE id='${id(51)}';
 UPDATE projects SET substantial_completion_date=CURRENT_DATE-1 WHERE id='${id(51)}';
 `);
 const projectEvents=()=>ledgerDb.query("SELECT id,source_id,occurred_at,cancelled_at FROM feedback_timeline_events WHERE timeline_key='job_completion'");
 const initial=(await projectEvents()).rows;
 assert.equal(initial.length,1,'Historical correction does not enroll');
 assert.equal(initial[0].source_id,id(51));
 assert.equal(new Date(initial[0].occurred_at).toISOString().slice(0,10),(await ledgerDb.query("SELECT (CURRENT_DATE-1)::text AS day")).rows[0].day);
 await ledgerDb.exec(`UPDATE projects SET substantial_completion_date=CURRENT_DATE+1 WHERE id='${id(51)}'`);
 assert.ok((await projectEvents()).rows[0].cancelled_at);
 await ledgerDb.exec(`UPDATE projects SET substantial_completion_date=CURRENT_DATE WHERE id='${id(51)}'`);
 assert.equal((await projectEvents()).rows.length,2);
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128144500_feedback_support_resolution_adapter.sql', import.meta.url),'utf8'));
 await ledgerDb.exec(`
 CREATE TABLE tasks(id uuid PRIMARY KEY, organization_id uuid, status text, is_support_request boolean, contact_id uuid, completed_at timestamptz);
 CREATE TRIGGER test_support_resolution AFTER UPDATE ON tasks
 FOR EACH ROW EXECUTE FUNCTION public.capture_feedback_support_resolution();
 INSERT INTO tasks VALUES('${id(70)}','${id(1)}','pending',false,'${id(80)}',NULL),
 ('${id(71)}','${id(1)}','pending',true,'${id(80)}',NULL),
 ('${id(72)}','${id(1)}','pending',true,NULL,NULL),
 ('${id(73)}','${id(1)}','completed',true,'${id(80)}',now());
 UPDATE tasks SET status='completed',completed_at=now();
 UPDATE tasks SET status='completed' WHERE id='${id(71)}';
 `);
 const supportEvents=()=>ledgerDb.query("SELECT source_id,cancelled_at FROM feedback_timeline_events WHERE timeline_key='support_completion'");
 assert.equal((await supportEvents()).rows.length,1,'Only newly resolved customer support qualifies');
 assert.equal((await supportEvents()).rows[0].source_id,id(71));
 await ledgerDb.exec(`UPDATE tasks SET status='pending',completed_at=NULL WHERE id='${id(71)}'; UPDATE tasks SET status='completed',completed_at=now() WHERE id='${id(71)}';`);
 const supportRows=(await supportEvents()).rows;
 assert.equal(supportRows.length,2);
 assert.equal(supportRows.filter(row=>row.cancelled_at!==null).length,1);
 await ledgerDb.exec(`UPDATE tasks SET contact_id='${id(81)}' WHERE id='${id(71)}'`);
 assert.ok((await supportEvents()).rows.every(row=>row.cancelled_at!==null));
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128145000_feedback_proposal_event_adapter.sql', import.meta.url),'utf8'));
 await ledgerDb.exec(`
 CREATE TABLE proposals(id uuid PRIMARY KEY, organization_id uuid, status text, sent_at timestamptz);
 CREATE TRIGGER test_proposal_transition AFTER UPDATE ON proposals
 FOR EACH ROW EXECUTE FUNCTION public.capture_feedback_proposal_transition();
 INSERT INTO proposals VALUES('${id(90)}','${id(1)}','draft',NULL),('${id(91)}','${id(1)}','sent',now());
 UPDATE proposals SET status='sent',sent_at='2026-11-28T12:00:00Z' WHERE id='${id(90)}';
 UPDATE proposals SET status='sent' WHERE id='${id(90)}';
 UPDATE proposals SET status='viewed' WHERE id='${id(90)}';
 UPDATE proposals SET status='declined' WHERE id='${id(90)}';
 `);
 const proposalEvents=()=>ledgerDb.query("SELECT timeline_key,source_id,cancelled_at FROM feedback_timeline_events WHERE timeline_key IN ('proposal_check','lost_opportunity')");
 const proposalRows=(await proposalEvents()).rows;
 assert.equal(proposalRows.length,2);
 assert.ok(proposalRows.every(row=>row.source_id===id(90)));
 assert.ok(proposalRows.find(row=>row.timeline_key==='proposal_check').cancelled_at);
 assert.equal(proposalRows.find(row=>row.timeline_key==='lost_opportunity').cancelled_at,null);
 await ledgerDb.exec(`UPDATE proposals SET status='sent',sent_at='2026-11-28T13:00:00Z' WHERE id='${id(90)}'; UPDATE proposals SET status='approved' WHERE id='${id(90)}'`);
 assert.equal((await proposalEvents()).rows.length,3);
 assert.ok((await proposalEvents()).rows.every(row=>row.cancelled_at!==null));
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128145500_feedback_future_milestone_dates.sql', import.meta.url),'utf8'));
 for (const [key,completion,end,expected] of [
 ['test_tune','2026-01-01','2026-04-05','2026-04-05'],
 ['test_tune','2026-01-01',null,null],
 ['one_year','2024-02-29','2024-06-01','2025-02-28'],
 ['one_year','2025-11-28',null,'2026-11-28'],
 ['one_year',null,'2026-11-28',null],
 ['one_year','infinity',null,null],
 ['job_completion','2026-11-28',null,null]
 ]) {
 const result=await ledgerDb.query("SELECT public.feedback_future_milestone_date($1,$2::date,$3::date)::text AS day",[key,completion,end]);
 assert.equal(result.rows[0].day,expected);
 }
 for (const [day,activation,today,window,expected] of [
 ['2026-11-28','2026-11-01','2026-11-28',7,true],
 ['2026-11-21','2026-11-01','2026-11-28',7,true],
 ['2026-11-20','2026-11-01','2026-11-28',7,false],
 ['2026-11-21','2026-11-22','2026-11-28',7,false],
 ['2026-11-29','2026-11-01','2026-11-28',7,false],
 ['2026-11-28',null,'2026-11-28',7,false],
 ['2026-11-28','2026-11-01','2026-11-28',31,false]
 ]) {
 const result=await ledgerDb.query("SELECT public.feedback_milestone_due($1::date,$2::date,$3::date,$4) AS due",[day,activation,today,window]);
 assert.equal(result.rows[0].due,expected);
 }
 await ledgerDb.exec(`
 CREATE TABLE feedback_timeline_drafts(organization_id uuid,timeline_key text,steps jsonb);
 INSERT INTO feedback_timeline_drafts VALUES ('${id(1)}','service_completion','[{"delay_days":0,"template_key":"example"},{"delay_days":2,"template_key":"example"}]'),('${id(2)}','service_completion','[{"delay_days":0,"template_key":"other"}]');
 INSERT INTO feedback_timeline_events(organization_id,timeline_key,source_id,occurrence_key,occurred_at,recorded_at)
 VALUES ('${id(1)}','service_completion','${id(95)}','preview','2026-11-27T12:00Z','2026-11-27T12:00Z'),
 ('${id(2)}','service_completion','${id(96)}','preview','2026-11-27T12:00Z','2026-11-27T12:00Z'),
 ('${id(1)}','service_completion','${id(97)}','old','2026-10-01T12:00Z','2026-11-27T12:00Z');
 `);
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128150000_feedback_dry_run_planner.sql', import.meta.url),'utf8'));
 const preview=()=>ledgerDb.query("SELECT * FROM public.preview_feedback_timeline_steps($1,'2026-11-28T12:00Z','2026-11-26T12:00Z',100)",[id(1)]);
 const previewRows=(await preview()).rows;
 assert.equal(previewRows.length,1);
 assert.equal(previewRows[0].template_key,'example');
 await ledgerDb.exec(`UPDATE feedback_timeline_events SET cancelled_at=now(),cancellation_reason='test' WHERE source_id='${id(95)}'`);
 assert.equal((await preview()).rows.length,0);
 await ledgerDb.exec(`
 ALTER TABLE proposals ADD COLUMN decline_reason text, ADD COLUMN declined_by text;
 CREATE TABLE proposal_check_emails(id uuid,organization_id uuid,proposal_id uuid,status text);
 CREATE TABLE proposal_check_events(email_id uuid,organization_id uuid,created_at timestamptz,kind text,suspected_automated boolean);
 CREATE TABLE proposal_loss_feedback(organization_id uuid,proposal_id uuid,source text);
 CREATE TABLE lost_review_details(organization_id uuid,proposal_id uuid,responded_at timestamptz);
 INSERT INTO proposals(id,organization_id,status) VALUES('${id(98)}','${id(1)}','sent');
 INSERT INTO proposal_check_emails VALUES('${id(99)}','${id(1)}','${id(98)}','sent');
 INSERT INTO proposal_check_events VALUES('${id(99)}','${id(1)}','2026-11-28T12:00Z','link_visit',false);
 `);
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128150500_feedback_proposal_response_suppression.sql', import.meta.url),'utf8'));
 const suppression=async(key,org=id(1))=>(await ledgerDb.query("SELECT public.feedback_proposal_suppression($1,$2,$3,'2026-11-27T12:00Z') AS reason",[org,id(98),key])).rows[0].reason;
 assert.equal(await suppression('proposal_check'),null);
 assert.equal(await suppression('proposal_check',id(2)),'missing_source');
 await ledgerDb.exec(`INSERT INTO proposal_check_events VALUES('${id(99)}','${id(1)}','2026-11-28T12:00Z','interaction',true)`);
 assert.equal(await suppression('proposal_check'),null);
 await ledgerDb.exec(`INSERT INTO proposal_check_events VALUES('${id(99)}','${id(1)}','2026-11-28T12:00Z','message',false)`);
 assert.equal(await suppression('proposal_check'),'customer_responded');
 await ledgerDb.exec(`UPDATE proposals SET status='declined' WHERE id='${id(98)}'; INSERT INTO proposal_loss_feedback VALUES('${id(1)}','${id(98)}','staff_assessment')`);
 assert.equal(await suppression('lost_opportunity'),null);
 await ledgerDb.exec(`INSERT INTO proposal_loss_feedback VALUES('${id(1)}','${id(98)}','phone')`);
 assert.equal(await suppression('lost_opportunity'),'customer_responded');
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128151000_feedback_delivery_ledger.sql', import.meta.url),'utf8'));
 const deliveryEvent=(await ledgerDb.query("SELECT id FROM feedback_timeline_events WHERE organization_id=$1 AND source_id=$2 LIMIT 1",[id(1),id(95)])).rows[0].id;
 const deliveryInsert=`INSERT INTO feedback_timeline_deliveries(organization_id,event_id,step_number,template_key,due_at) VALUES('${id(1)}','${deliveryEvent}',1,'example',now())`;
 await ledgerDb.exec(deliveryInsert);
 await assert.rejects(ledgerDb.exec(deliveryInsert),'Duplicate step rejected');
 await assert.rejects(ledgerDb.exec(deliveryInsert.replace(id(1),id(2))),'Cross-tenant event rejected');
 await assert.rejects(ledgerDb.exec("UPDATE feedback_timeline_deliveries SET status='sent'"),'Sent requires provider receipt');
 await assert.rejects(ledgerDb.exec("UPDATE feedback_timeline_deliveries SET status='uncertain'"),'Uncertain requires reason');
 for (const [user,expected] of [[10,1],[11,0],[20,0]]) {
 await ledgerDb.exec(`RESET ROLE; SET test.uid='${id(user)}'; SET ROLE authenticated;`);
 assert.equal((await ledgerDb.query('SELECT * FROM feedback_timeline_deliveries')).rows.length,expected);
 await assert.rejects(ledgerDb.exec(deliveryInsert));
 }
 await ledgerDb.exec('RESET ROLE; SET ROLE service_role');
 await assert.rejects(ledgerDb.exec(deliveryInsert.replace(",1,'example'",",2,'example'")),'Runtime cannot enroll');
 await ledgerDb.exec('RESET ROLE');
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128151500_feedback_delivery_claims.sql', import.meta.url),'utf8'));
 const deliveryId=(await ledgerDb.query('SELECT id FROM feedback_timeline_deliveries')).rows[0].id;
 const claim=async(org=id(1))=>(await ledgerDb.query('SELECT public.claim_feedback_delivery($1,$2) AS token',[org,deliveryId])).rows[0].token;
 assert.equal(await claim(),null,'Cancelled event cannot be claimed');
 await ledgerDb.exec(`UPDATE feedback_timeline_events SET cancelled_at=NULL,cancellation_reason=NULL WHERE id='${deliveryEvent}'`);
 assert.equal(await claim(id(2)),null,'Cross tenant claim denied');
 const token=await claim();
 assert.ok(token);
 assert.equal(await claim(),null,'Second claim denied');
 const finish=async(t,status,receipt,reason)=>(await ledgerDb.query('SELECT public.finish_feedback_delivery($1,$2,$3,$4,$5,$6) AS ok',[id(1),deliveryId,t,status,receipt,reason])).rows[0].ok;
 assert.equal(await finish(id(123),'sent','receipt',null),false);
 assert.equal(await finish(token,'uncertain',null,'provider timeout'),true);
 assert.equal(await claim(),null,'Uncertain outcome cannot automatically retry');
 await ledgerDb.exec('SET ROLE service_role');
 await assert.rejects(claim(),'Runtime claim function disabled');
 await ledgerDb.exec('RESET ROLE');
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128152000_feedback_stale_claim_recovery.sql', import.meta.url),'utf8'));
 const providerKey=(await ledgerDb.query('SELECT provider_idempotency_key FROM feedback_timeline_deliveries')).rows[0].provider_idempotency_key;
 assert.equal(providerKey,'mjv-feedback-'+deliveryId);
 await ledgerDb.exec(`UPDATE feedback_timeline_deliveries SET status='claimed',claim_token='${token}',claimed_at=now()-interval '31 minutes' WHERE id='${deliveryId}'`);
 const quarantine=async(org,limit)=>(await ledgerDb.query('SELECT public.quarantine_stale_feedback_claims($1,$2) AS count',[org,limit])).rows[0].count;
 assert.equal(await quarantine(id(2),100),0);
 assert.equal(await quarantine(id(1),0),0);
 assert.equal(await quarantine(id(1),100),1);
 assert.equal(await quarantine(id(1),100),0);
 assert.equal(await finish(token,'sent','late receipt',null),false);
 assert.equal(await claim(),null);
 assert.equal((await ledgerDb.query('SELECT provider_idempotency_key FROM feedback_timeline_deliveries')).rows[0].provider_idempotency_key,providerKey);
 await ledgerDb.exec('SET ROLE service_role');
 await assert.rejects(quarantine(id(1),100));
 await ledgerDb.exec('RESET ROLE');
 await ledgerDb.exec(`
 CREATE TABLE customer_satisfaction(organization_id uuid,project_id uuid,survey_type text,rating text);
 INSERT INTO customer_satisfaction VALUES('${id(1)}','${id(51)}','job_completion',NULL),('${id(1)}','${id(51)}','post_test_tune','good');
 `);
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128152500_feedback_lifecycle_suppression.sql', import.meta.url),'utf8'));
 const legacyGuard=async(key,org=id(1))=>(await ledgerDb.query('SELECT public.feedback_project_legacy_suppression($1,$2,$3) AS reason',[org,id(51),key])).rows[0].reason;
 assert.equal(await legacyGuard('job_completion'),'legacy_survey_exists');
 assert.equal(await legacyGuard('test_tune'),'customer_responded');
 assert.equal(await legacyGuard('one_year'),null);
 assert.equal(await legacyGuard('one_year',id(2)),'missing_source');
 assert.equal(await legacyGuard('support_completion'),'invalid_candidate');
 await ledgerDb.exec(`
 ALTER TABLE service_requests ADD COLUMN request_type text DEFAULT 'service', ADD COLUMN contact_id uuid;
 UPDATE service_requests SET contact_id='${id(80)}';
 `);
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128153000_feedback_service_scope.sql', import.meta.url),'utf8'));
 await ledgerDb.exec(`
 INSERT INTO service_requests(id,organization_id,status,request_type,contact_id) VALUES
 ('${id(140)}','${id(1)}','open','project','${id(80)}'),
 ('${id(141)}','${id(1)}','open','service',NULL),
 ('${id(142)}','${id(1)}','open','service','${id(80)}');
 UPDATE service_requests SET status='closed' WHERE id IN ('${id(140)}','${id(141)}','${id(142)}');
 `);
 const scopedService=()=>ledgerDb.query("SELECT source_id,cancelled_at FROM feedback_timeline_events WHERE source_id IN ($1,$2,$3)",[id(140),id(141),id(142)]);
 assert.equal((await scopedService()).rows.length,1);
 assert.equal((await scopedService()).rows[0].source_id,id(142));
 await ledgerDb.exec(`UPDATE service_requests SET request_type='project' WHERE id='${id(142)}'`);
 assert.ok((await scopedService()).rows[0].cancelled_at);
 await ledgerDb.exec(`
 ALTER TABLE service_requests ADD COLUMN work_order_id uuid;
 CREATE TABLE work_orders(id uuid PRIMARY KEY,organization_id uuid,feedback_email_sent boolean);
 INSERT INTO work_orders VALUES('${id(143)}','${id(1)}',true);
 INSERT INTO service_requests(id,organization_id,status,request_type,contact_id,work_order_id) VALUES
 ('${id(144)}','${id(1)}','closed','service','${id(80)}','${id(143)}'),
 ('${id(145)}','${id(1)}','closed','service','${id(80)}',NULL);
 INSERT INTO tasks(id,organization_id,status,is_support_request,contact_id,completed_at) VALUES
 ('${id(146)}','${id(1)}','completed',true,'${id(80)}',now()),
 ('${id(147)}','${id(1)}','completed',false,'${id(80)}',now());
 `);
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128153500_feedback_resolution_eligibility.sql', import.meta.url),'utf8'));
 const resolutionGuard=async(source,key,org=id(1))=>(await ledgerDb.query('SELECT public.feedback_resolution_suppression($1,$2,$3) AS reason',[org,id(source),key])).rows[0].reason;
 assert.equal(await resolutionGuard(144,'service_completion'),'legacy_work_order_feedback_exists');
 assert.equal(await resolutionGuard(145,'service_completion'),null);
 assert.equal(await resolutionGuard(142,'service_completion'),'service_ineligible');
 assert.equal(await resolutionGuard(146,'support_completion'),null);
 assert.equal(await resolutionGuard(147,'support_completion'),'support_ineligible');
 assert.equal(await resolutionGuard(146,'support_completion',id(2)),'missing_source');
 await ledgerDb.exec(`UPDATE tasks SET status='pending',completed_at=NULL WHERE id='${id(146)}'`);
 assert.equal(await resolutionGuard(146,'support_completion'),'support_ineligible');
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128154000_feedback_template_contract.sql', import.meta.url),'utf8'));
 for (const key of ['proposal_check','lost_opportunity','job_completion','service_completion','support_completion','test_tune','one_year']) {
 const compatible=async(template)=>(await ledgerDb.query('SELECT public.feedback_template_compatible($1,$2) AS ok',[key,template])).rows[0].ok;
 assert.equal(await compatible('feedback_'+key),true);
 assert.equal(await compatible('invoice_sent'),false);
 assert.equal(await compatible(null),false);
 }
 await ledgerDb.exec(`
 CREATE TABLE email_templates(organization_id uuid REFERENCES organizations(id),template_type text,subject text,body text,is_active boolean,UNIQUE(organization_id,template_type));
 `);
 const defaults=await readFile(new URL('../../supabase/migrations/20261128154500_feedback_template_defaults.sql',import.meta.url),'utf8');
 await ledgerDb.exec(defaults);
 await ledgerDb.exec(`UPDATE email_templates SET subject='Custom subject' WHERE organization_id='${id(1)}' AND template_type='feedback_proposal_check'`);
 await ledgerDb.exec(defaults);
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261128155000_feedback_new_dealer_templates.sql',import.meta.url),'utf8'));
 await ledgerDb.exec(`INSERT INTO organizations(id) VALUES('${id(150)}')`);
 assert.equal((await ledgerDb.query('SELECT * FROM email_templates WHERE organization_id=$1',[id(150)])).rows.length,7);
 assert.equal((await ledgerDb.query("SELECT subject FROM email_templates WHERE organization_id=$1 AND template_type='feedback_proposal_check'",[id(1)])).rows[0].subject,'Custom subject');
 assert.equal((await ledgerDb.query('SELECT * FROM feedback_timeline_events WHERE organization_id=$1',[id(150)])).rows.length,0);
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261130214500_feedback_proposal_viewed_transition.sql', import.meta.url),'utf8'));
 await ledgerDb.exec(`
 INSERT INTO proposals(id,organization_id,status) VALUES('${id(160)}','${id(1)}','draft');
 UPDATE proposals SET status='sent',sent_at='2026-11-30T12:00Z' WHERE id='${id(160)}';
 UPDATE proposals SET status='viewed' WHERE id='${id(160)}';
 UPDATE proposals SET status='sent' WHERE id='${id(160)}';
 `);
 const publicationRows=async()=>(await ledgerDb.query("SELECT occurrence_key,cancelled_at FROM feedback_timeline_events WHERE source_id=$1 AND timeline_key='proposal_check'",[id(160)])).rows;
 assert.equal((await publicationRows()).length,1);
 assert.equal((await publicationRows())[0].cancelled_at,null,'Viewed to sent without republication preserves event');
 await ledgerDb.exec(`UPDATE proposals SET status='viewed' WHERE id='${id(160)}'; UPDATE proposals SET status='sent',sent_at='2026-11-30T13:00Z' WHERE id='${id(160)}';`);
 assert.equal((await publicationRows()).length,2);
 assert.equal((await publicationRows()).filter(row=>row.cancelled_at===null).length,1,'Actual republication replaces event');
 await ledgerDb.exec(`
 ALTER TABLE proposal_check_emails ADD COLUMN sent_at timestamptz, ADD COLUMN created_at timestamptz DEFAULT now();
 ALTER TABLE lost_review_details ADD COLUMN delivery_status text;
 INSERT INTO proposals(id,organization_id,status) VALUES('${id(170)}','${id(1)}','sent');
 INSERT INTO proposal_check_emails(id,organization_id,proposal_id,status,sent_at) VALUES('${id(171)}','${id(1)}','${id(170)}','sent','2026-11-30T12:00Z');
 `);
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261130215000_feedback_proposal_legacy_guard.sql', import.meta.url),'utf8'));
 const duplicateGuard=async(key,at='2026-11-30T11:00Z')=>(await ledgerDb.query('SELECT public.feedback_proposal_suppression($1,$2,$3,$4) AS reason',[id(1),id(170),key,at])).rows[0].reason;
 assert.equal(await duplicateGuard('proposal_check'),'legacy_proposal_check_exists');
 assert.equal(await duplicateGuard('proposal_check','2026-11-30T13:00Z'),null);
 await ledgerDb.exec(`UPDATE proposal_check_emails SET status='failed' WHERE id='${id(171)}'`);
 assert.equal(await duplicateGuard('proposal_check'),null);
 await ledgerDb.exec(`UPDATE proposals SET status='declined' WHERE id='${id(170)}'; INSERT INTO lost_review_details(organization_id,proposal_id,delivery_status) VALUES('${id(1)}','${id(170)}','sent')`);
 assert.equal(await duplicateGuard('lost_opportunity'),'legacy_lost_review_exists');
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261130220000_feedback_candidate_safety.sql',import.meta.url),'utf8'));
 await ledgerDb.exec(`
 INSERT INTO feedback_timeline_events(organization_id,timeline_key,source_id,occurrence_key,occurred_at)
 VALUES('${id(1)}','service_completion','${id(144)}','candidate-test',now()),
 ('${id(1)}','service_completion','${id(145)}','candidate-test',now());
 `);
 const candidate=async(source,template='feedback_service_completion',org=id(1))=>{
 const event=(await ledgerDb.query("SELECT id FROM feedback_timeline_events WHERE source_id=$1 AND occurrence_key='candidate-test'",[id(source)])).rows[0].id;
 return (await ledgerDb.query('SELECT public.feedback_candidate_suppression($1,$2,$3) AS reason',[org,event,template])).rows[0].reason;
 };
 assert.equal(await candidate(144),'legacy_work_order_feedback_exists');
 assert.equal(await candidate(145),null);
 assert.equal(await candidate(145,'invoice_sent'),'incompatible_template');
 assert.equal(await candidate(145,'feedback_service_completion',id(2)),'missing_event');
 await ledgerDb.exec(`UPDATE email_templates SET is_active=false WHERE organization_id='${id(1)}' AND template_type='feedback_service_completion'`);
 assert.equal(await candidate(145),'unavailable_template');
 await ledgerDb.exec(`UPDATE feedback_timeline_events SET cancelled_at=now(),cancellation_reason='test' WHERE source_id='${id(145)}' AND occurrence_key='candidate-test'`);
 assert.equal(await candidate(145),'cancelled_event');

 // Existing drafts are preserved on migration. Subsequent writes require the
 // active dedicated template from the draft's own dealer.
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261205163500_feedback_draft_active_template.sql', import.meta.url),'utf8'));
 const draftSteps = async (template) => ledgerDb.query(
   'UPDATE feedback_timeline_drafts SET steps=$1::jsonb WHERE organization_id=$2 AND timeline_key=$3 RETURNING steps',
   [JSON.stringify(template ? [{delay_days:0, template_key:template}] : []), id(1), 'service_completion'],
 );
 const serviceTemplate = 'feedback_service_completion';
 const readServiceDraft = async () => (await ledgerDb.query(
   "SELECT steps FROM feedback_timeline_drafts WHERE organization_id=$1 AND timeline_key='service_completion'", [id(1)],
 )).rows[0].steps;
 assert.equal((await readServiceDraft())[0].template_key, 'example');
 await assert.rejects(draftSteps(serviceTemplate), /Choose an active template for this dealer/);
 await assert.rejects(draftSteps('feedback_job_completion'), /Choose a dedicated template/);
 assert.equal((await readServiceDraft())[0].template_key, 'example', 'Invalid writes preserve the previous draft');
 await ledgerDb.query('UPDATE email_templates SET is_active=true WHERE organization_id=$1 AND template_type=$2', [id(1), serviceTemplate]);
 assert.equal((await draftSteps(serviceTemplate)).rows[0].steps[0].template_key, serviceTemplate);
 await ledgerDb.query('DELETE FROM email_templates WHERE organization_id=$1 AND template_type=$2', [id(1), serviceTemplate]);
 await assert.rejects(draftSteps(serviceTemplate), /Choose an active template for this dealer/);
 assert.deepEqual((await draftSteps(null)).rows[0].steps, [], 'An unavailable template does not prevent clearing the draft');

 await ledgerDb.exec(defaults);
 await draftSteps(serviceTemplate);
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261205165000_feedback_dry_run_suppression.sql', import.meta.url),'utf8'));
 await ledgerDb.exec(`
 INSERT INTO feedback_timeline_events(organization_id,timeline_key,source_id,occurrence_key,occurred_at,recorded_at)
 VALUES
 ('${id(1)}','service_completion','${id(144)}','dry-run','2026-12-01T10:00Z','2026-12-01T11:00Z'),
 ('${id(1)}','service_completion','${id(145)}','dry-run','2026-12-01T12:00Z','2026-12-01T13:00Z'),
 ('${id(1)}','service_completion','${id(146)}','dry-run','2026-12-01T14:00Z','2026-12-01T15:00Z');
 UPDATE feedback_timeline_events SET cancelled_at='2026-12-01T16:00Z', cancellation_reason='test'
 WHERE source_id='${id(146)}' AND occurrence_key='dry-run';
 `);
 const inspect = async (org=id(1), limit=100, floor='2026-12-01T00:00Z') => (await ledgerDb.query(
   "SELECT * FROM public.inspect_feedback_timeline_candidates($1,'2026-12-02T00:00Z',$2,$3)", [org,floor,limit],
 )).rows;
 const previewLedgerCount = async () => (await ledgerDb.query('SELECT count(*)::integer AS count FROM feedback_timeline_deliveries')).rows[0].count;
 const beforeInspection = await previewLedgerCount();
 const dryCandidates = await inspect();
 assert.deepEqual(dryCandidates.map(row=>row.suppression_reason), ['legacy_work_order_feedback_exists',null]);
 assert.deepEqual(dryCandidates.map(row=>row.delivery_status), [null,null]);
 assert.equal((await inspect(id(1),1)).length,1);
 assert.equal((await inspect(id(2))).length,0);
 assert.equal((await inspect(id(1),100,'2026-12-03T00:00Z')).length,0);
 assert.equal(await previewLedgerCount(),beforeInspection,'Inspection never creates deliveries');

 await ledgerDb.query(
   "INSERT INTO feedback_timeline_deliveries(organization_id,event_id,step_number,template_key,due_at) VALUES($1,$2,1,$3,$4)",
   [id(1),dryCandidates[1].event_id,serviceTemplate,dryCandidates[1].due_at],
 );
 assert.equal((await inspect())[1].suppression_reason,'delivery_already_recorded');
 assert.equal((await inspect())[1].delivery_status,'planned');
 await ledgerDb.query('UPDATE email_templates SET is_active=false WHERE organization_id=$1 AND template_type=$2', [id(1),serviceTemplate]);
 assert.equal((await inspect())[0].suppression_reason,'unavailable_template');
 assert.equal((await inspect())[1].suppression_reason,'delivery_already_recorded');
 assert.equal(await previewLedgerCount(),beforeInspection+1,'Inspection never mutates the delivery ledger');
 const inspectionSignature='public.inspect_feedback_timeline_candidates(uuid,timestamptz,timestamptz,integer)';
 for (const [role,allowed] of [['anon',false],['authenticated',false],['service_role',true]]) {
   const privilege = await ledgerDb.query("SELECT has_function_privilege($1,$2,'EXECUTE') AS allowed",[role,inspectionSignature]);
   assert.equal(privilege.rows[0].allowed,allowed);
 }
 await ledgerDb.exec('SET ROLE authenticated');
 await assert.rejects(inspect(), /permission denied for function/);
 await ledgerDb.exec('RESET ROLE; GRANT SELECT ON email_templates TO service_role; SET ROLE service_role');
 assert.deepEqual((await inspect()).map(row=>row.suppression_reason), ['unavailable_template','delivery_already_recorded']);
 await ledgerDb.exec('RESET ROLE');

 await ledgerDb.exec(`
 ALTER TABLE profiles ADD COLUMN is_active boolean DEFAULT true;
 UPDATE feedback_timeline_events
 SET occurred_at=now()-interval '2 days', recorded_at=now()-interval '1 day'
 WHERE occurrence_key='dry-run' AND cancelled_at IS NULL;
 `);
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261205170500_feedback_admin_dry_run.sql', import.meta.url),'utf8'));
 const summary = async org => (await ledgerDb.query(
   'SELECT * FROM public.preview_feedback_timeline_summary($1)', [org],
 )).rows;
 await ledgerDb.exec(`SET test.uid='${id(10)}'; SET ROLE authenticated`);
 await assert.rejects(summary(id(2)), /requires dealer administrator access/);
 const adminSummary = await summary(id(1));
 assert.ok(adminSummary.some(row=>row.timeline_key==='service_completion' && row.suppression_reason==='delivery_already_recorded' && row.step_count===1));
 assert.ok(adminSummary.some(row=>row.suppression_reason==='unavailable_template' && row.step_count>0));
 assert.ok(adminSummary.every(row=>Object.keys(row).length===3 && !('event_id' in row)));
 await ledgerDb.exec(`RESET ROLE; SET test.uid='${id(11)}'; SET ROLE authenticated`);
 await assert.rejects(summary(id(1)), /requires dealer administrator access/);
 await ledgerDb.exec(`RESET ROLE; UPDATE profiles SET is_active=false WHERE id='${id(10)}'; SET test.uid='${id(10)}'; SET ROLE authenticated`);
 await assert.rejects(summary(id(1)), /requires dealer administrator access/);
 await ledgerDb.exec('RESET ROLE; SET ROLE anon');
 await assert.rejects(summary(id(1)), /permission denied for function/);
 await ledgerDb.exec('RESET ROLE');
 assert.equal(await previewLedgerCount(),beforeInspection+1,'The administrator dry run does not schedule emails');

 // The dry run uses the same recipient and explicit-consent rules as future delivery.
 await ledgerDb.exec(`
 CREATE TABLE contacts(id uuid PRIMARY KEY, organization_id uuid NOT NULL, email text);
 ALTER TABLE proposals ADD COLUMN contact_id uuid;
 ALTER TABLE projects ADD COLUMN contact_id uuid;
 INSERT INTO contacts VALUES ('${id(80)}','${id(2)}','test@example.test');
 `);
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261130221000_feedback_recipient_preferences.sql', import.meta.url),'utf8'));
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261205172500_feedback_dry_run_recipient_checks.sql', import.meta.url),'utf8'));
 await ledgerDb.query('UPDATE email_templates SET is_active=true WHERE organization_id=$1 AND template_type=$2', [id(1),serviceTemplate]);
 const recipientEvent = (await ledgerDb.query(`
   INSERT INTO feedback_timeline_events(organization_id,timeline_key,source_id,occurrence_key,occurred_at,recorded_at)
   VALUES($1,'service_completion',$2,'recipient-dry-run','2026-12-01T15:00Z','2026-12-01T16:00Z') RETURNING id
 `, [id(1),id(145)])).rows[0].id;
 const recipientReason = async (org=id(1)) => (await ledgerDb.query(
   'SELECT public.feedback_recipient_suppression($1,$2) AS reason', [org,recipientEvent],
 )).rows[0].reason;
 const dryRunReason = async () => (await inspect()).find(row=>row.event_id===recipientEvent)?.suppression_reason;
 assert.equal(await recipientReason(id(2)),'event_ineligible');
 assert.equal(await dryRunReason(),'missing_contact','Another dealer cannot supply the contact');
 const noContactEvent = (await ledgerDb.query(`
   INSERT INTO feedback_timeline_events(organization_id,timeline_key,source_id,occurrence_key,occurred_at,recorded_at)
   VALUES($1,'service_completion',$2,'recipient-no-contact','2026-11-01T15:00Z','2026-11-01T16:00Z') RETURNING id
 `, [id(1), id(141)])).rows[0].id;
 assert.equal((await ledgerDb.query(
   'SELECT public.feedback_recipient_suppression($1,$2) AS reason', [id(1),noContactEvent],
 )).rows[0].reason,'missing_source_contact');
 await ledgerDb.query('UPDATE contacts SET organization_id=$1,email=$2 WHERE id=$3', [id(1),'wrong-address',id(80)]);
 assert.equal(await dryRunReason(),'invalid_recipient');
 await ledgerDb.query('UPDATE contacts SET email=$1 WHERE id=$2', ['  test@example.test  ',id(80)]);
 assert.equal(await dryRunReason(),'recipient_consent_unverified');
 await ledgerDb.query(`
   INSERT INTO feedback_recipient_preferences(organization_id,contact_id,opted_out) VALUES($1,$2,true)
 `, [id(1),id(80)]);
 assert.equal(await dryRunReason(),'recipient_opted_out');
 await ledgerDb.query('UPDATE feedback_recipient_preferences SET opted_out=false WHERE organization_id=$1 AND contact_id=$2', [id(1),id(80)]);
 assert.equal(await dryRunReason(),null,'Explicit consent and a valid address pass the recipient gate');
 assert.equal(await previewLedgerCount(),beforeInspection+1,'Recipient inspection remains read-only');

 await ledgerDb.exec(`
 CREATE TABLE punchlist_access_grants(
   id uuid PRIMARY KEY, organization_id uuid, project_id uuid, contact_id uuid,
   access_type text, status text, expiration_date date, created_at timestamptz
 );
 INSERT INTO projects(id,organization_id,substantial_completion_date,contact_id)
 VALUES('${id(180)}','${id(1)}','2025-12-01','${id(80)}');
 INSERT INTO feedback_timeline_drafts(organization_id,timeline_key,steps) VALUES
 ('${id(1)}','one_year','[{"delay_days":0,"template_key":"feedback_one_year"}]'),
 ('${id(1)}','test_tune','[{"delay_days":0,"template_key":"feedback_test_tune"}]');
 INSERT INTO feedback_timeline_events(organization_id,timeline_key,source_id,occurrence_key,occurred_at,recorded_at) VALUES
 ('${id(1)}','job_completion','${id(180)}','milestone-preview','2025-12-01T00:00Z','2025-12-01T00:00Z'),
 ('${id(1)}','one_year','${id(180)}','milestone-preview','2026-12-01T00:00Z','2026-12-01T01:00Z'),
 ('${id(1)}','test_tune','${id(180)}','milestone-preview','2026-12-01T00:00Z','2026-12-01T01:00Z');
 INSERT INTO punchlist_access_grants VALUES
 ('${id(181)}','${id(2)}','${id(180)}','${id(80)}','test_and_tune','expired','2026-12-01','2026-11-01'),
 ('${id(182)}','${id(1)}','${id(180)}','${id(80)}','vip_trial','active','2026-12-01','2026-11-02');
 `);
 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261205174500_feedback_current_project_milestones.sql', import.meta.url),'utf8'));
 const projectReasons = async () => Object.fromEntries(
   (await inspect()).filter(row=>['one_year','test_tune'].includes(row.timeline_key)).map(row=>[row.timeline_key,row.suppression_reason]),
 );
 assert.deepEqual(await projectReasons(),{one_year:null,test_tune:'test_tune_access_unavailable'});
 const jobEvent = (await ledgerDb.query(
   "SELECT id FROM feedback_timeline_events WHERE source_id=$1 AND timeline_key='job_completion' AND occurrence_key='milestone-preview'",[id(180)],
 )).rows[0].id;
 const jobReason = async () => (await ledgerDb.query(
   "SELECT public.feedback_project_milestone_suppression($1,$2,'job_completion') AS reason",[id(1),jobEvent],
 )).rows[0].reason;
 assert.equal(await jobReason(),null);
 await ledgerDb.exec(`
   INSERT INTO punchlist_access_grants VALUES
   ('${id(183)}','${id(1)}','${id(180)}','${id(80)}','test_and_tune','expired','2026-12-01','2026-11-03');
 `);
 assert.deepEqual(await projectReasons(),{one_year:null,test_tune:null});
 await ledgerDb.query("UPDATE projects SET substantial_completion_date='2025-12-03' WHERE id=$1",[id(180)]);
 await ledgerDb.query("UPDATE punchlist_access_grants SET expiration_date='2026-12-03' WHERE id=$1",[id(183)]);
 assert.deepEqual(await projectReasons(),{one_year:'project_milestone_changed',test_tune:'project_milestone_changed'});
 await ledgerDb.query("UPDATE punchlist_access_grants SET status='suspended' WHERE id=$1",[id(183)]);
 assert.equal((await projectReasons()).test_tune,'test_tune_access_unavailable');
 await ledgerDb.query('UPDATE projects SET substantial_completion_date=NULL WHERE id=$1',[id(180)]);
 assert.equal((await projectReasons()).one_year,'project_milestone_unavailable');
 assert.equal(await previewLedgerCount(),beforeInspection+1,'Milestone inspection does not mutate deliveries');

 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261205181500_feedback_record_project_milestones.sql', import.meta.url),'utf8'));
 await ledgerDb.exec(`
 INSERT INTO projects(id,organization_id,substantial_completion_date,contact_id)
 VALUES('${id(190)}','${id(1)}','2025-12-01','${id(80)}'),
 ('${id(192)}','${id(1)}','2025-11-25','${id(80)}');
 INSERT INTO punchlist_access_grants VALUES
 ('${id(191)}','${id(1)}','${id(190)}','${id(80)}','test_and_tune','active','2026-12-01','2026-11-03'),
 ('${id(193)}','${id(1)}','${id(192)}','${id(80)}','test_and_tune','active','9999-12-31','2026-11-03');
 GRANT SELECT ON projects, punchlist_access_grants TO service_role;
 `);
 const recordMilestone = async (timeline='one_year',org=id(1),project=id(190),floor='2026-12-01',asOf='2026-12-05') => (await ledgerDb.query(
   'SELECT public.record_feedback_project_milestone($1,$2,$3,$4::date,$5::date) AS event_id',
   [org,project,timeline,floor,asOf],
 )).rows[0].event_id;
 await ledgerDb.exec('SET ROLE authenticated');
 await assert.rejects(recordMilestone(), /permission denied for function/);
 await ledgerDb.exec('RESET ROLE; SET ROLE service_role');
 assert.equal(await recordMilestone('one_year',id(2)),null,'No cross-dealer source lookup');
 assert.equal(await recordMilestone('job_completion'),null,'Existing completion adapter owns that timeline');
 assert.equal(await recordMilestone('one_year',id(1),id(190),'2026-12-02'),null,'No events before the supplied floor');
 assert.equal(await recordMilestone('test_tune',id(1),id(192),'9999-12-30','9999-12-31'),null,'A future as-of date cannot record events');
 assert.equal(await recordMilestone('one_year',id(1),id(192),'2026-11-20'),null,'An old milestone cannot be backfilled');
 assert.equal(await recordMilestone('one_year',id(1),id(180)),null,'An existing occurrence is not duplicated');
 assert.equal(await recordMilestone('test_tune',id(1),id(180)),null,'Suspended access is ineligible');
 const annualRecorded = await recordMilestone();
 const tuneRecorded = await recordMilestone('test_tune');
 assert.ok(annualRecorded && tuneRecorded && annualRecorded!==tuneRecorded);
 assert.equal(await recordMilestone(),null,'Annual retry does not create another event');
 assert.equal(await recordMilestone('test_tune'),null,'Test & Tune retry does not create another event');
 const recordedMilestones = (await ledgerDb.query(
   "SELECT timeline_key,(occurred_at AT TIME ZONE 'UTC')::date::text AS date FROM feedback_timeline_events WHERE organization_id=$1 AND source_id=$2 ORDER BY timeline_key",
   [id(1),id(190)],
 )).rows;
 assert.deepEqual(recordedMilestones,[{timeline_key:'one_year',date:'2026-12-01'},{timeline_key:'test_tune',date:'2026-12-01'}]);
 await ledgerDb.exec('RESET ROLE');
 assert.equal(await previewLedgerCount(),beforeInspection+1,'Recording milestone events never schedules deliveries');

 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261205183000_feedback_project_milestone_batches.sql', import.meta.url),'utf8'));
 await ledgerDb.exec(`
 INSERT INTO projects(id,organization_id,substantial_completion_date,contact_id) VALUES
 ('${id(200)}','${id(1)}','2024-01-01','${id(80)}'),
 ('${id(201)}','${id(2)}','2025-12-01',NULL),
 ('${id(202)}','${id(1)}','2025-12-01','${id(80)}');
 INSERT INTO punchlist_access_grants VALUES
 ('${id(203)}','${id(1)}','${id(202)}','${id(80)}','test_and_tune','expired','2026-12-01','2026-11-03');
 `);
 const milestoneBatch = async (after=id(199),limit=1,floor='2026-12-01') => (await ledgerDb.query(
   'SELECT * FROM public.record_feedback_project_milestone_batch($1,$2::date,$3::date,$4,$5)',
   [id(1),floor,'2026-12-05',after,limit],
 )).rows[0];
 await ledgerDb.exec('SET ROLE authenticated');
 await assert.rejects(milestoneBatch(), /permission denied for function/);
 await ledgerDb.exec('RESET ROLE; SET ROLE service_role');
 await assert.rejects(milestoneBatch(id(199),101), /valid milestone date window and a batch size/);
 await assert.rejects(milestoneBatch(id(199),1,'2026-12-06'), /valid milestone date window and a batch size/);
 const emptyBatch = await milestoneBatch();
 assert.deepEqual(emptyBatch,{
   projects_examined:1,test_tune_recorded:0,annual_check_in_recorded:0,next_after:id(200),
 },'An ineligible page still advances the cursor');
 assert.deepEqual(await milestoneBatch(emptyBatch.next_after),{
   projects_examined:1,test_tune_recorded:1,annual_check_in_recorded:1,next_after:null,
 },'The batch skips foreign projects and finishes after the last project');
 assert.deepEqual(await milestoneBatch(emptyBatch.next_after),{
   projects_examined:1,test_tune_recorded:0,annual_check_in_recorded:0,next_after:null,
 },'Replaying a page does not record duplicate events');
 assert.deepEqual(await milestoneBatch(id(202)),{
   projects_examined:0,test_tune_recorded:0,annual_check_in_recorded:0,next_after:null,
 });
 const pageMilestones = (await ledgerDb.query(
   "SELECT source_id,timeline_key FROM feedback_timeline_events WHERE source_id IN ($1,$2,$3) ORDER BY source_id,timeline_key",
   [id(200),id(201),id(202)],
 )).rows;
 assert.deepEqual(pageMilestones,[{source_id:id(202),timeline_key:'one_year'},{source_id:id(202),timeline_key:'test_tune'}]);
 await ledgerDb.exec('RESET ROLE');
 assert.equal(await previewLedgerCount(),beforeInspection+1,'Batch recording never creates deliveries');

 await ledgerDb.exec(await readFile(new URL('../../supabase/migrations/20261205185000_feedback_admin_record_today.sql', import.meta.url),'utf8'));
 await ledgerDb.exec(`
 UPDATE profiles SET is_active=true WHERE id='${id(10)}';
 INSERT INTO projects(id,organization_id,contact_id) VALUES
 ('${id(210)}','${id(1)}','${id(80)}'),
 ('${id(211)}','${id(1)}','${id(80)}'),
 ('${id(212)}','${id(2)}','${id(80)}');
 INSERT INTO punchlist_access_grants VALUES
 ('${id(213)}','${id(1)}','${id(210)}','${id(80)}','test_and_tune','active',(now() AT TIME ZONE 'UTC')::date,now()),
 ('${id(214)}','${id(1)}','${id(211)}','${id(80)}','test_and_tune','expired',(now() AT TIME ZONE 'UTC')::date-1,now()),
 ('${id(215)}','${id(2)}','${id(212)}','${id(80)}','test_and_tune','active',(now() AT TIME ZONE 'UTC')::date,now());
 `);
 const todayUtc = (await ledgerDb.query("SELECT (now() AT TIME ZONE 'UTC')::date::text AS day")).rows[0].day;
 const recordToday = async (org=id(1),day=todayUtc) => (await ledgerDb.query(
   'SELECT run_date::text, projects_examined, test_tune_recorded, annual_check_in_recorded, next_after FROM public.record_today_feedback_project_milestones($1,$2,$3::date)',
   [org,id(209),day],
 )).rows[0];
 await ledgerDb.exec(`SET test.uid='${id(11)}'; SET ROLE authenticated`);
 await assert.rejects(recordToday(), /requires dealer administrator access/);
 await ledgerDb.exec(`RESET ROLE; SET test.uid='${id(10)}'; SET ROLE authenticated`);
 await assert.rejects(recordToday(id(2)), /requires dealer administrator access/);
 await assert.rejects(recordToday(id(1),null), /Start a new milestone check/);
 await assert.rejects(recordToday(id(1),'2000-01-01'), /Start a new milestone check/);
 assert.deepEqual(await recordToday(),{
   run_date:todayUtc,projects_examined:2,test_tune_recorded:1,annual_check_in_recorded:0,next_after:null,
 });
 assert.equal((await recordToday()).test_tune_recorded,0,'Retry does not add a duplicate');
 await ledgerDb.exec('RESET ROLE');
 const todayEvents = (await ledgerDb.query(
   'SELECT source_id FROM feedback_timeline_events WHERE source_id IN ($1,$2,$3)',
   [id(210),id(211),id(212)],
 )).rows;
 assert.deepEqual(todayEvents,[{source_id:id(210)}],'Manual recording does not backfill yesterday or cross dealers');
 assert.equal(await previewLedgerCount(),beforeInspection+1,'Manual recording never creates deliveries');

 // Reproduce the missing support flag and the production UUID decline actor.
 await ledgerDb.exec(`
   ALTER TABLE tasks DROP COLUMN is_support_request;
   ALTER TABLE proposals ALTER COLUMN declined_by TYPE uuid USING declined_by::uuid;
   ALTER TABLE contacts ADD COLUMN portal_user_id uuid;
   UPDATE contacts SET portal_user_id='${id(220)}' WHERE id='${id(80)}';
   INSERT INTO contacts(id,organization_id,email,portal_user_id)
   VALUES('${id(221)}','${id(2)}','foreign@example.test','${id(222)}');
   INSERT INTO proposals(id,organization_id,status,decline_reason,declined_by,contact_id) VALUES
     ('${id(223)}','${id(1)}','declined','budget','${id(220)}','${id(80)}'),
     ('${id(224)}','${id(1)}','declined','budget','${id(10)}','${id(80)}'),
     ('${id(225)}','${id(1)}','declined','budget','${id(222)}','${id(221)}'),
     ('${id(226)}','${id(1)}','declined','no_response','${id(220)}','${id(80)}');
 `);
 const liveCompatibility = await readFile(new URL('../../supabase/migrations/20261205194000_feedback_live_source_compatibility.sql', import.meta.url),'utf8');
 await ledgerDb.exec(liveCompatibility);
 const proposalReason = async proposal => (await ledgerDb.query(
   "SELECT public.feedback_proposal_suppression($1,$2,'lost_opportunity',now()) AS reason",
   [id(1),id(proposal)],
 )).rows[0].reason;
 assert.equal(await proposalReason(223),'customer_responded','The proposal contact’s verified portal user supplied a reason');
 assert.equal(await proposalReason(224),null,'A staff decline does not count as a customer response');
 assert.equal(await proposalReason(225),null,'Another dealer’s portal identity does not count');
 assert.equal(await proposalReason(226),null,'No response is not customer feedback');
 assert.equal((await ledgerDb.query('SELECT is_support_request FROM tasks WHERE id=$1',[id(146)])).rows[0].is_support_request,false);
 await ledgerDb.query("UPDATE tasks SET is_support_request=true,status='completed',completed_at=now() WHERE id=$1",[id(146)]);
 await ledgerDb.exec(liveCompatibility);
 assert.equal(await resolutionGuard(146,'support_completion'),null,'The existing support path recognizes tasks marked by the form');
 assert.equal((await ledgerDb.query('SELECT is_support_request FROM tasks WHERE id=$1',[id(146)])).rows[0].is_support_request,true,'Replay preserves request classification');
 await ledgerDb.close();
 console.log('Feedback event ledger isolation, duplicate and cancellation checks passed.');

const repairedDraftDb = new PGlite();
try {
  await repairedDraftDb.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$
      SELECT nullif(current_setting('test.uid', true), '')::uuid
    $$;
    GRANT USAGE ON SCHEMA auth TO authenticated;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY, organization_id uuid, role text);
    GRANT SELECT ON public.profiles TO authenticated;
    CREATE TABLE public.email_templates(organization_id uuid, template_type text, is_active boolean);
    GRANT SELECT ON public.email_templates TO authenticated;
    CREATE TABLE public.feedback_timeline_events(timeline_key text);
    INSERT INTO public.profiles VALUES
      ('${id(10)}','${id(1)}','admin'), ('${id(11)}','${id(1)}','sales'), ('${id(20)}','${id(2)}','admin');
    INSERT INTO public.email_templates VALUES
      ('${id(1)}','feedback_service_completion',true), ('${id(1)}','legacy_security',true),
      ('${id(2)}','feedback_service_completion',true);
  `);
  const paths = [
    '20261127180000_feedback_timeline_draft_settings.sql',
    '20261128013000_feedback_timeline_validate_draft_steps.sql',
    '20261128134500_feedback_draft_template_scope.sql',
    '20261128144000_feedback_remove_security_onboarding.sql',
    '20261128154000_feedback_template_contract.sql',
  ];
  const scripts = await Promise.all(paths.map(path=>readFile(new URL('../../supabase/migrations/'+path, import.meta.url),'utf8')));
  for (const sql of scripts.slice(0,3)) await repairedDraftDb.exec(sql);
  await repairedDraftDb.exec(`
    INSERT INTO public.feedback_timeline_drafts(organization_id,timeline_key,steps) VALUES
      ('${id(1)}','service_completion','[{"delay_days":2,"template_key":"feedback_service_completion"}]'),
      ('${id(1)}','security_onboarding','[{"delay_days":1,"template_key":"legacy_security"}]'),
      ('${id(2)}','service_completion','[{"delay_days":3,"template_key":"feedback_service_completion"}]');
  `);
  for (const sql of scripts.slice(3)) await repairedDraftDb.exec(sql);

  // The production draft repair used a singular constraint name.
  await repairedDraftDb.exec(`
    ALTER TABLE public.feedback_timeline_drafts
    RENAME CONSTRAINT feedback_drafts_no_security_onboarding TO feedback_draft_no_security_onboarding;
  `);
  const rows = () => repairedDraftDb.query(
    'SELECT * FROM public.feedback_timeline_drafts ORDER BY organization_id,timeline_key',
  );
  const before = (await rows()).rows;
  for (const sql of scripts) await repairedDraftDb.exec(sql);
  assert.deepEqual((await rows()).rows,before,'Replay preserves existing and retired drafts');
  const [constraint] = (await repairedDraftDb.query(`
    SELECT count(*)::integer AS count FROM pg_constraint
    WHERE conrelid='public.feedback_timeline_drafts'::regclass
      AND conname IN ('feedback_draft_no_security_onboarding','feedback_drafts_no_security_onboarding')
  `)).rows;
  assert.equal(constraint.count,1,'Replay does not duplicate the existing security-onboarding restriction');

  await repairedDraftDb.exec(`SET test.uid='${id(10)}'; SET ROLE authenticated`);
  assert.deepEqual((await rows()).rows.map(row=>row.organization_id),[id(1),id(1)]);
  await assert.rejects(repairedDraftDb.query(`
    UPDATE public.feedback_timeline_drafts
    SET steps='[{"delay_days":2,"template_key":"legacy_security"}]' WHERE timeline_key='service_completion'
  `), /Choose a dedicated template/);
  await assert.rejects(repairedDraftDb.query(`
    UPDATE public.feedback_timeline_drafts SET steps='[]' WHERE timeline_key='security_onboarding'
  `));
  await repairedDraftDb.exec(`RESET ROLE; SET test.uid='${id(11)}'; SET ROLE authenticated`);
  assert.deepEqual((await rows()).rows,[],'Staff cannot read dealer timeline drafts');
  console.log('Feedback draft migration replay preserves data and validation.');
} finally {
  await repairedDraftDb.close();
}
