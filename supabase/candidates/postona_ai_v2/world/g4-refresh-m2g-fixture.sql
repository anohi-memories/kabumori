-- Synthetic legacy fixture alignment, from postona_g4_threads_person_session_run.sh.
alter table public.social_accounts alter column publish_enabled set default false, alter column connection_status set default 'unconnected';
alter table public.x_account_refresh_state_v2 add column last_error_code text check(last_error_code is null or last_error_code ~ '^[A-Z][A-Z0-9_]{1,99}$');
create function public.x_account_refresh_reset_on_reconnect() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.x_account_refresh_state_v2 st
  set status = 'idle', last_error_code = null
  where st.social_account_id = new.id and st.status in ('uncertain', 'reauth_required');
  return null;
end;
$$;
create trigger social_accounts_x_refresh_reset_on_reconnect
after update of verified_at on public.social_accounts
for each row when (new.connection_status = 'identity_verified' and new.verified_at is distinct from old.verified_at)
execute function public.x_account_refresh_reset_on_reconnect();
revoke all on function public.x_account_refresh_reset_on_reconnect() from public,anon,authenticated,service_role;

-- Same nullable type as 20260925140000 refresh core.
alter table public.x_account_refresh_state_v2 add column access_expires_at timestamptz;

ALTER TABLE public.x_account_refresh_state_v2 ADD COLUMN last_refreshed_at timestamptz DEFAULT now();
