begin;
set local lock_timeout = '3s';
set local search_path = '';
lock table public.social_accounts in share row exclusive mode;

do $check$
begin
  if (select relowner from pg_catalog.pg_class where oid = 'public.social_accounts'::regclass)
     <> current_user::regrole then
    raise exception 'ACCOUNT_IDENTITY_OWNER_REQUIRED';
  end if;
end
$check$;

-- Keep an established provider subject across reconnects, including legacy RPCs.
-- An already verified legacy row with no subject can still receive unrelated updates.
create function public.social_accounts_identity_guard() returns trigger
language plpgsql security invoker set search_path = ''
as $guard$
begin
  if old.platform_user_id ~ '[^[:space:]　]' and
     new.platform_user_id is distinct from old.platform_user_id then
    raise exception using errcode = '23514', message = 'ACCOUNT_IDENTITY_IMMUTABLE';
  end if;

  if new.connection_status = 'identity_verified'
     and old.connection_status is distinct from 'identity_verified'
     and coalesce(new.platform_user_id, '') !~ '[^[:space:]　]' then
    raise exception using errcode = '23514', message = 'ACCOUNT_IDENTITY_REQUIRED';
  end if;
  return new;
end
$guard$;

revoke all on function public.social_accounts_identity_guard()
  from public, anon, authenticated, service_role;

create trigger social_accounts_identity_guard
before update on public.social_accounts
for each row execute function public.social_accounts_identity_guard();

commit;
