-- Email-bound course licenses.
-- This migration is prepared on feature/email-license-access only.
-- It is intentionally NOT applied to the production database.

alter table public.course_licenses
  add column if not exists user_id uuid references auth.users(id) on delete set null;

create unique index if not exists course_licenses_user_course_uidx
  on public.course_licenses (user_id, course_slug)
  where user_id is not null;

create index if not exists course_licenses_user_id_idx
  on public.course_licenses (user_id)
  where user_id is not null;

create or replace function public.redeem_course_access_for_user(
  p_code text,
  p_user_id uuid,
  p_ip_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $function$
declare
  v_hash text;
  v_license public.course_licenses%rowtype;
  v_attempts integer;
begin
  if p_code is null or length(trim(p_code)) < 8 or p_user_id is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid_input');
  end if;

  select count(*) into v_attempts
  from public.course_license_attempts
  where ip_hash = coalesce(nullif(p_ip_hash, ''), 'unknown')
    and attempted_at > now() - interval '15 minutes';

  if v_attempts >= 12 then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;

  v_hash := encode(
    extensions.digest(
      upper(regexp_replace(trim(p_code), '[^A-Z0-9]', '', 'g')),
      'sha256'
    ),
    'hex'
  );

  select * into v_license
  from public.course_licenses
  where code_hash = v_hash
    and course_slug = 'iskusstvo-peregovorov'
  for update;

  if not found then
    insert into public.course_license_attempts(ip_hash, succeeded)
    values (coalesce(nullif(p_ip_hash, ''), 'unknown'), false);
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  if v_license.status = 'revoked' then
    insert into public.course_license_attempts(ip_hash, succeeded)
    values (coalesce(nullif(p_ip_hash, ''), 'unknown'), false);
    return jsonb_build_object('ok', false, 'reason', 'revoked');
  end if;

  if v_license.user_id is not null and v_license.user_id <> p_user_id then
    insert into public.course_license_attempts(ip_hash, succeeded)
    values (coalesce(nullif(p_ip_hash, ''), 'unknown'), false);
    return jsonb_build_object('ok', false, 'reason', 'already_assigned');
  end if;

  if v_license.status = 'issued' then
    update public.course_licenses
      set status = 'active',
          user_id = p_user_id,
          activated_at = now(),
          expires_at = now() + interval '3 months',
          device_hash = null,
          last_checked_at = now(),
          updated_at = now()
      where id = v_license.id
      returning * into v_license;
  elsif v_license.user_id = p_user_id then
    if v_license.expires_at is null or v_license.expires_at <= now() then
      insert into public.course_license_attempts(ip_hash, succeeded)
      values (coalesce(nullif(p_ip_hash, ''), 'unknown'), false);
      return jsonb_build_object(
        'ok', false,
        'reason', 'expired',
        'expires_at', v_license.expires_at
      );
    end if;

    update public.course_licenses
      set last_checked_at = now(), updated_at = now()
      where id = v_license.id
      returning * into v_license;
  else
    -- Previously activated device-bound licenses cannot silently be claimed
    -- by a new email account. An administrator must issue a fresh code.
    insert into public.course_license_attempts(ip_hash, succeeded)
    values (coalesce(nullif(p_ip_hash, ''), 'unknown'), false);
    return jsonb_build_object('ok', false, 'reason', 'legacy_license');
  end if;

  insert into public.course_license_attempts(ip_hash, succeeded)
  values (coalesce(nullif(p_ip_hash, ''), 'unknown'), true);

  return jsonb_build_object(
    'ok', true,
    'license_id', v_license.id,
    'activated_at', v_license.activated_at,
    'expires_at', v_license.expires_at,
    'status', v_license.status
  );
end;
$function$;

create or replace function public.check_course_access_for_user(
  p_user_id uuid,
  p_course_slug text default 'iskusstvo-peregovorov'
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $function$
declare
  v_license public.course_licenses%rowtype;
begin
  if p_user_id is null then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized');
  end if;

  select * into v_license
  from public.course_licenses
  where user_id = p_user_id
    and course_slug = p_course_slug
  order by activated_at desc nulls last
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_license');
  end if;

  if v_license.status = 'revoked' then
    return jsonb_build_object('ok', false, 'reason', 'revoked');
  end if;

  if v_license.expires_at is null or v_license.expires_at <= now() then
    return jsonb_build_object(
      'ok', false,
      'reason', 'expired',
      'expires_at', v_license.expires_at
    );
  end if;

  update public.course_licenses
    set last_checked_at = now()
    where id = v_license.id;

  return jsonb_build_object(
    'ok', true,
    'license_id', v_license.id,
    'activated_at', v_license.activated_at,
    'expires_at', v_license.expires_at,
    'status', v_license.status
  );
end;
$function$;

-- Only the trusted Edge Functions (service role) may execute these RPCs.
revoke all on function public.redeem_course_access_for_user(text, uuid, text) from public, anon, authenticated;
revoke all on function public.check_course_access_for_user(uuid, text) from public, anon, authenticated;
grant execute on function public.redeem_course_access_for_user(text, uuid, text) to service_role;
grant execute on function public.check_course_access_for_user(uuid, text) to service_role;
