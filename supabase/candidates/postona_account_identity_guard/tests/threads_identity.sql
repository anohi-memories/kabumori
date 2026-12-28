-- Run in place of the legacy user-change assertion after installing the guard.
do $$
begin
  begin
    update public.social_accounts set platform_user_id=platform_user_id||'0' where id=pg_temp.th(67);
    raise exception 'missing denial';
  exception when check_violation then
    if sqlerrm<>'ACCOUNT_IDENTITY_IMMUTABLE' then raise; end if;
  end;
end $$;
