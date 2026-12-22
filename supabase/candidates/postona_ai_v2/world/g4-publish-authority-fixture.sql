-- Synthetic W-G4 table/ACL excerpt from pinned 20261006160200.
create table public.x_account_publish_authority (
  social_account_id text primary key references public.social_accounts (id),
  state text not null check (state in ('enabled', 'off', 'revoked')),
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
revoke all on public.x_account_publish_authority from public, anon, authenticated, service_role;
grant select on public.x_account_publish_authority to service_role;
