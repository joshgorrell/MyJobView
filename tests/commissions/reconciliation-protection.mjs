import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const db=new PGlite();
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA private;
CREATE TABLE invoices(id uuid PRIMARY KEY,organization_id uuid,total numeric,amount_paid numeric);
CREATE TABLE commission_records(id integer PRIMARY KEY,invoice_id uuid,organization_id uuid,total_potential_commission numeric,amount_collected numeric,amount_earned numeric,amount_paid numeric,status text,approval_status text,updated_at timestamptz);
CREATE TABLE payments(id integer PRIMARY KEY,invoice_id uuid,organization_id uuid);
`);
await db.exec(await readFile('supabase/migrations/20261202130000_protect_paid_commission_reconciliation.sql','utf8'));
const i='00000000-0000-0000-0000-000000000001',o='00000000-0000-0000-0000-000000000002',other='00000000-0000-0000-0000-000000000003';
await db.exec(`CREATE TRIGGER invoice_update AFTER UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION private.security_invoice_commission_update();
CREATE TRIGGER payment_update AFTER INSERT OR UPDATE OR DELETE ON payments FOR EACH ROW EXECUTE FUNCTION public.update_commission_on_payment();
INSERT INTO invoices VALUES ('${i}','${o}',1000,0);
INSERT INTO commission_records VALUES
(1,'${i}','${o}',60,0,0,0,'pending','pending_approval',now()),
(2,'${i}','${o}',60,1000,60,60,'paid','approved',now()),
(3,'${i}','${o}',60,1000,60,0,'ready_to_pay','approved',now()),
(4,'${i}','${other}',60,0,0,0,'pending','pending_approval',now()),
(5,'${i}','${o}',60,500,30,10,'accruing','pending_approval',now());
UPDATE invoices SET amount_paid=500;
INSERT INTO payments VALUES(1,'${i}','${o}');
`);
async function rows(){return (await db.query('SELECT id,status,amount_earned::float8 AS earned FROM commission_records ORDER BY id')).rows;}
assert.deepEqual(await rows(),[{id:1,status:'accruing',earned:30},{id:2,status:'paid',earned:60},{id:3,status:'ready_to_pay',earned:60},{id:4,status:'pending',earned:0},{id:5,status:'accruing',earned:30}]);
await db.exec('UPDATE invoices SET amount_paid=-10; DELETE FROM payments;');
assert.equal((await rows())[0].earned,0);
assert.equal((await rows())[1].status,'paid');
await db.close();
console.log('Commission reconciliation protection passed');
