-- Claim only recent, unanswered escalation notifications. Shared attempt ledger prevents duplicates.
create function public.claim_website_chat_backup_push(p_limit integer default 100)
returns table(organization_id uuid,conversation_id uuid,user_id uuid)
language sql security definer set search_path='' as $claim$
 with eligible as (
 select n.id,n.organization_id,n.related_id,n.user_id
 from public.notifications n
 join public.website_chat_conversations c on c.id=n.related_id and c.organization_id=n.organization_id
 join public.website_widget_settings w on w.id=c.widget_id and w.organization_id=c.organization_id
 join public.website_chat_escalations e on e.conversation_id=c.id
 join public.profiles p on p.id=n.user_id and p.organization_id=n.organization_id
 where n.type='message' and n.title='Website chat awaiting reply' and not n.is_read
 and c.status='open' and w.enabled and w.kind='chat' and e.escalated_at>now()-interval '15 minutes'
 and p.is_active and p.contact_id is null
 and not exists(select 1 from public.website_chat_messages m where m.conversation_id=c.id and m.sender='staff')
 and not exists(select 1 from public.website_chat_push_attempts a where a.notification_id=n.id)
 order by e.escalated_at,n.id limit greatest(1,least(100,coalesce(p_limit,100)))
 ), claimed as (
 insert into public.website_chat_push_attempts(notification_id) select id from eligible
 on conflict do nothing returning notification_id
 ) select e.organization_id,e.related_id,e.user_id from eligible e join claimed a on a.notification_id=e.id;
$claim$;
revoke all on function public.claim_website_chat_backup_push(integer) from public,anon,authenticated;
grant execute on function public.claim_website_chat_backup_push(integer) to service_role;
