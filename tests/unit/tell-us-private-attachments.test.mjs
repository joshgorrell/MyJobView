import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const sql=readFileSync('supabase/migrations/20261202212500_tell_us_private_attachments.sql','utf8');
test('attachment intake is private and atomic',()=>{assert.match(sql,/revoke all on function[\s\S]*from public,anon,authenticated/);assert.match(sql,/insert into public.tell_us_submissions[\s\S]*attachments,investigation_deadline/);assert.match(sql,/organization_id is not distinct from p_organization_id/);});
