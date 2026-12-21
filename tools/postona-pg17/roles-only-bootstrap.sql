-- Synthetic prerequisites where the trusted legacy fixture creates auth/vault.
-- Database ownership is deliberately local to this disposable cluster.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE ROLE authenticator LOGIN NOINHERIT;
CREATE ROLE supabase_admin NOLOGIN;
GRANT anon, authenticated, service_role TO authenticator WITH INHERIT FALSE;
CREATE ROLE m2_prereq_owner NOLOGIN NOSUPERUSER NOINHERIT CREATEROLE;
ALTER DATABASE postgres OWNER TO m2_prereq_owner;
