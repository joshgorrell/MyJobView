import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const sql=readFileSync('supabase/migrations/20261203191000_tell_us_worker_schedule.sql','utf8');
test('both workers scheduled with private dispatch',()=>{
 for(const name of ['tell-us-investigation-worker','tell-us-notification-worker']) {
 assert.ok(sql.includes("cron.schedule('"+name+"','* * * * *'"));
 const worker=readFileSync('supabase/functions/'+name+'/index.ts','utf8');
 assert.match(worker,/SUPABASE_SERVICE_ROLE_KEY/);
 assert.match(worker,/status:\s*403/);
 }
 assert.match(sql,/revoke all on function public.tell_us_dispatch_worker\(text\) from public,anon,authenticated/);
 assert.match(sql,/vault\.decrypted_secrets/);
});

test('canonical scheduler retires legacy jobs and requires explicit opt-in',()=>{
 const final=readFileSync('supabase/migrations/20261203210000_tell_us_scheduler.sql','utf8');
 assert.match(final,/cron\.unschedule\(jobid\)/);
 assert.match(final,/jobname in \('tell-us-investigation-worker','tell-us-notification-worker'\)/);
 assert.match(final,/revoke execute on function public\.tell_us_dispatch_worker\(text\) from service_role/);
 assert.match(final,/enabled is distinct from 'true'/);
 assert.ok(final.indexOf('cron.unschedule')<final.indexOf("cron.schedule('tell-us-background-worker'"));
});
