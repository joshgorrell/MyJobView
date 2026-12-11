import assert from 'node:assert/strict';import{Client}from'pg';
if(!process.env.CUSTOMER_DATABASE_URL)throw new Error('Disposable PostgreSQL connection required');
const id=n=>`10000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const a=new Client({connectionString:process.env.CUSTOMER_DATABASE_URL}),b=new Client({connectionString:process.env.CUSTOMER_DATABASE_URL});await Promise.all([a.connect(),b.connect()]);
try{for(const c of[a,b])await c.query(`select set_config('test.uid','${id(12)}',false);set role authenticated`);
 const sql='select submit_customer_proposal_decision($1,2,$2,\'approve\',\'{"method":"payment"}\') result';
 const results=await Promise.all([a.query(sql,[id(107),id(907)]),b.query(sql,[id(107),id(907)])]);assert.deepEqual(results[0].rows,results[1].rows);
 await a.query('reset role');for(const table of['sales_orders','invoices','private.proposal_customer_decisions'])assert.equal(Number((await a.query(`select count(*) count from ${table} where proposal_id=$1`,[id(107)])).rows[0].count),1);
 assert.equal((await a.query('select deposit_paid from proposals where id=$1',[id(107)])).rows[0].deposit_paid,false);
 // The customer's first access check sees the published row while the
 // employee's transaction holds the proposal lock. The second check must
 // see the offline row after that transaction commits.
 const pid=(await a.query('select pg_backend_pid() pid')).rows[0].pid;
 await b.query('reset role;begin');
 await b.query('update proposals set is_portal_visible=false where id=$1',[id(111)]);
 await a.query('set role authenticated');
 const pending=a.query(sql,[id(111),id(911)]).then(()=>null,e=>e);
 let waiting=false;
 for(let n=0;n<100;n++){
  await b.query('select pg_stat_clear_snapshot()');
  const state=await b.query("select wait_event_type from pg_stat_activity where pid=$1",[pid]);
  if(state.rows[0]?.wait_event_type==='Lock'){waiting=true;break;}
  await new Promise(r=>setTimeout(r,25));
 }
 await b.query('commit');
 assert.equal(waiting,true,'Customer decision was queued behind the staff row lock');
 assert.match((await pending)?.message||'',/no longer available|authorization required/);
 assert.equal(Number((await b.query('select count(*) count from sales_orders where proposal_id=$1',[id(111)])).rows[0].count),0);
 console.log('Concurrent offline transition rejects the stale customer decision without an order.');
 console.log('PostgreSQL concurrent approval retry creates one order, one unpaid invoice and one immutable receipt.');
}finally{await Promise.all([a.end(),b.end()]);}
