-- Display credentials are independent of Supabase Auth. Only RPCs can read these tables.
create table public.tv_displays (
  token_hash bytea primary key,
  id uuid not null unique default gen_random_uuid(),
  pairing_code text unique,
  pairing_expires_at timestamptz not null default (now() + interval '10 minutes'),
  organization_id uuid references public.organizations(id) on delete cascade,
  display_name text,
  channel text check (channel in ('sales', 'production')),
  paired_at timestamptz,
  last_seen_at timestamptz,
  enabled boolean not null default true,
  revoked_at timestamptz,
  removed_at timestamptz
);

create table public.tv_pairing_limits (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  window_started_at timestamptz not null,
  attempts integer not null
);

alter table public.tv_displays enable row level security;
alter table public.tv_pairing_limits enable row level security;
revoke all on public.tv_displays, public.tv_pairing_limits from public, anon, authenticated;

create function public.tv_display_status(p_token text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  credential_hash bytea;
  display public.tv_displays%rowtype;
  code text;
  random_bytes bytea;
  random_number integer;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('state', 'invalid');
  end if;
  credential_hash := sha256(convert_to(p_token, 'UTF8'));
  select * into display from public.tv_displays where token_hash = credential_hash;

  if found and display.organization_id is not null then
    if display.revoked_at is not null then return jsonb_build_object('state', 'invalid'); end if;
    if not display.enabled then return jsonb_build_object('state', 'disabled'); end if;

    update public.tv_displays set last_seen_at = now()
    where token_hash = credential_hash and enabled and revoked_at is null
      and (last_seen_at is null or last_seen_at < now() - interval '50 seconds');
    return jsonb_build_object('state', 'paired', 'channel', display.channel, 'name', display.display_name);
  end if;

  if display.pairing_expires_at > now() then
    return jsonb_build_object('state', 'pairing', 'code', display.pairing_code);
  end if;

  -- Serialize allocations and prune expired anonymous rows before allocating a code.
  perform pg_advisory_xact_lock(56174, 1);
  delete from public.tv_displays where organization_id is null and pairing_expires_at <= now();
  select * into display from public.tv_displays where token_hash = credential_hash;
  if found then
    if display.organization_id is not null then return public.tv_display_status(p_token); end if;
    return jsonb_build_object('state', 'pairing', 'code', display.pairing_code);
  end if;
  if (select count(*) from public.tv_displays where organization_id is null) >= 250 then
    return jsonb_build_object('state', 'busy');
  end if;

  loop
    random_bytes := extensions.gen_random_bytes(3);
    random_number := get_byte(random_bytes, 0) * 65536 + get_byte(random_bytes, 1) * 256 + get_byte(random_bytes, 2);
    continue when random_number >= 16000000;
    code := lpad((random_number % 1000000)::text, 6, '0');
    insert into public.tv_displays (token_hash, pairing_code) values (credential_hash, code)
    on conflict (pairing_code) do nothing;
    exit when found;
  end loop;

  return jsonb_build_object('state', 'pairing', 'code', code);
end;
$$;

create function public.tv_admin_organization()
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select organization_id from public.profiles
  where id = auth.uid() and is_active and contact_id is null and role = 'admin';
$$;

create function public.tv_pair_display(p_code text, p_display_name text, p_channel text)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  org uuid := public.tv_admin_organization();
  current_attempts integer;
begin
  if org is null then raise exception 'TV Channels administration required' using errcode = '42501'; end if;
  if p_code is null or p_code !~ '^[0-9]{6}$'
    or p_display_name is null or length(btrim(p_display_name)) not between 1 and 80
    or p_channel is null or p_channel not in ('sales', 'production') then
    raise exception 'Enter a six-digit code, display name, and channel' using errcode = '22023';
  end if;

  insert into public.tv_pairing_limits as limits (organization_id, window_started_at, attempts)
  values (org, now(), 1)
  on conflict (organization_id) do update
    set attempts = case when limits.window_started_at <= now() - interval '10 minutes' then 1
                        else least(limits.attempts + 1, 9) end,
        window_started_at = case when limits.window_started_at <= now() - interval '10 minutes' then now()
                                 else limits.window_started_at end
  returning attempts into current_attempts;

  if current_attempts > 8 then return 'rate_limited'; end if;

  update public.tv_displays
  set organization_id = org, display_name = btrim(p_display_name), channel = p_channel,
      pairing_code = null, paired_at = now()
  where pairing_code = p_code and organization_id is null and pairing_expires_at > now();
  if not found then return 'unavailable'; end if;

  -- Count failed attempts while allowing an administrator to register multiple known displays.
  update public.tv_pairing_limits set attempts = attempts - 1 where organization_id = org;
  return 'paired';
end;
$$;

revoke execute on function public.tv_display_status(text), public.tv_admin_organization(),
  public.tv_pair_display(text, text, text) from public, anon, authenticated;
grant execute on function public.tv_display_status(text) to anon;
grant execute on function public.tv_pair_display(text, text, text) to authenticated;

create function public.tv_list_displays()
returns table (
  id uuid, display_name text, channel text, paired_at timestamptz,
  last_seen_at timestamptz, enabled boolean, revoked_at timestamptz, online boolean
)
language sql stable security definer
set search_path = ''
as $$
  select d.id, d.display_name, d.channel, d.paired_at, d.last_seen_at, d.enabled, d.revoked_at,
         coalesce(d.enabled and d.revoked_at is null and d.last_seen_at > now() - interval '100 seconds', false)
  from public.tv_displays d
  where d.organization_id = public.tv_admin_organization() and d.removed_at is null
  order by d.display_name, d.id;
$$;

create function public.tv_manage_display(
  p_id uuid, p_action text, p_display_name text default null, p_channel text default null,
  p_enabled boolean default null
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  org uuid := public.tv_admin_organization();
begin
  if org is null then raise exception 'TV Channels administration required' using errcode = '42501'; end if;
  if p_action = 'configure' then
    if p_display_name is null or length(btrim(p_display_name)) not between 1 and 80
      or p_channel is null or p_channel not in ('sales', 'production') or p_enabled is null then
      raise exception 'Enter a display name, channel, and enabled setting' using errcode = '22023';
    end if;
    update public.tv_displays
    set display_name = btrim(p_display_name), channel = p_channel, enabled = p_enabled,
        last_seen_at = case when enabled <> p_enabled or channel <> p_channel then null else last_seen_at end
    where id = p_id and organization_id = org and removed_at is null and revoked_at is null;
  elsif p_action in ('revoke', 'remove') then
    update public.tv_displays
    set revoked_at = coalesce(revoked_at, now()), enabled = false,
        removed_at = case when p_action = 'remove' then now() else removed_at end
    where id = p_id and organization_id = org and removed_at is null;
  else
    raise exception 'Unknown display action' using errcode = '22023';
  end if;
  if not found then raise exception 'Display unavailable' using errcode = '42501'; end if;
end;
$$;

revoke execute on function public.tv_list_displays(), public.tv_manage_display(uuid, text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.tv_list_displays(), public.tv_manage_display(uuid, text, text, text, boolean)
  to authenticated;
