create or replace function public.tv_display_status(p_token text)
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
    if display.revoked_at is not null
      or coalesce(display.last_seen_at, display.paired_at) <= now() - interval '365 days' then
      return jsonb_build_object('state', 'invalid');
    end if;
    if not display.enabled then return jsonb_build_object('state', 'disabled'); end if;

    update public.tv_displays set last_seen_at = now()
    where token_hash = credential_hash and enabled and revoked_at is null
      and (last_seen_at is null or last_seen_at < now() - interval '50 seconds');
    return jsonb_build_object('state', 'paired', 'channel', display.channel, 'name', display.display_name, 'displayId', display.id) ||
      case when display.office_id is null then '{}'::jsonb else jsonb_build_object('officeId', display.office_id) end;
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
