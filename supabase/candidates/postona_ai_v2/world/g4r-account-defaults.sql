-- Preserve real provider constraint migration's expected defaults.
alter table public.social_accounts alter column publish_enabled set default false, alter column connection_status set default 'unconnected';
