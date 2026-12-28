-- Only after all reservation components have been removed. Keep on OAuth rollback.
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

do $check$
begin
  if not exists (
    select 1 from pg_catalog.pg_trigger
    where tgrelid = 'public.social_accounts'::regclass
      and tgname = 'social_accounts_identity_guard'
      and tgfoid = 'public.social_accounts_identity_guard()'::regprocedure
      and not tgisinternal
  ) then
    raise exception 'ACCOUNT_IDENTITY_GUARD_MISMATCH';
  end if;
end
$check$;

drop trigger social_accounts_identity_guard on public.social_accounts;
drop function public.social_accounts_identity_guard();
commit;
