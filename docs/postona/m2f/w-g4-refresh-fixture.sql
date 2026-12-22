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

-- W-G4: the existing refresh table has an access expiration timestamp (core migration L61).
alter table public.x_account_refresh_state_v2 add column access_expires_at timestamptz;
-- Explicit mock of the optional authority table only; no production setter/RPC.
-- Shape follows migration 20261006160200_x_account_publish_authority.sql:68-84.
create table public.x_account_publish_authority (
  social_account_id text primary key references public.social_accounts(id),
  state text not null check (state in ('enabled','off','revoked')),
  starts_at timestamptz,
  expires_at timestamptz,
  reason_code text not null check (reason_code ~ '^[A-Z][A-Z0-9_]{1,99}$'),
  updated_at timestamptz not null default now(),
  constraint x_account_publish_authority_window check (
    (starts_at is null) = (expires_at is null)
    and (expires_at is null or (expires_at > starts_at and expires_at <= starts_at + interval '30 days'))),
  constraint x_account_publish_authority_enabled_window check (state <> 'enabled' or expires_at is not null)
);
alter table public.x_account_publish_authority enable row level security;
revoke all on public.x_account_publish_authority from public,anon,authenticated,service_role;
grant select on public.x_account_publish_authority to service_role;
