-- Quiesce the closed entry. Losing even completed receipts would re-enable replays.
BEGIN;
SET LOCAL search_path='';
SET LOCAL lock_timeout='3s';
LOCK TABLE postona_meta.receipts IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF current_user<>session_user OR EXISTS (SELECT FROM postona_meta.receipts) THEN RAISE EXCEPTION 'META_RECEIPTS_EXIST'; END IF;
END $$;
create or replace function public.disconnect_threads_account(p_social_account_id text, p_expected_handle text)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_user uuid := auth.uid();
  v_session uuid := public.threads_manual_publish_session_id();
  v_code text;
  v_workspace text;
  v_role text;
  v_account public.social_accounts%rowtype;
  v_withdrawn boolean;
  v_secret uuid;
  v_verifiers uuid[];
begin
  if not public.threads_disconnect_gate_open() then return public.threads_manual_publish_refused('DISCONNECT_DISABLED'); end if;
  if v_user is null or v_session is null then return public.threads_manual_publish_refused('AUTH_REQUIRED'); end if;
  if p_social_account_id is null or p_social_account_id !~ '^[a-z][a-z0-9_]{1,80}$'
     or p_expected_handle is null or pg_catalog.char_length(p_expected_handle) not between 1 and 64
     or p_expected_handle ~ '[[:cntrl:][:space:]]' then
    return public.threads_manual_publish_refused('REQUEST_INVALID');
  end if;
  -- G5 lifecycle first (Phase 4 decision, I1 locks held to COMMIT), under the REMOVAL policy: a suspended,
  -- ended or never-registered POSTONA may still remove its Threads credential; a deletion of this person
  -- (whole account, or POSTONA) owns the removal under its lease and is never raced; a locked or unknown
  -- account changes nothing.
  v_code := private.account_lifecycle_service_state_refusal(v_user, 'x_autopost');
  if v_code = 'ACCOUNT_LIFECYCLE_BUSY' then return public.threads_manual_publish_refused('BUSY'); end if;
  if v_code is not null and v_code not in ('SERVICE_NOT_ACTIVE', 'SERVICE_NOT_REGISTERED') then
    return public.threads_manual_publish_refused('ACCOUNT_LIFECYCLE_BLOCKED');
  end if;
  -- The person is still signed in on this session. FOR SHARE: a sign-out or expiry UPDATE waits for us.
  perform 1 from auth.sessions s
   where s.id = v_session and s.user_id = v_user and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
   for share;
  if not found then return public.threads_manual_publish_refused('AUTH_REQUIRED'); end if;
  -- Only the caller's own self-service workspace, whoever else is a member anywhere. Serializes with
  -- connection (PR #124), workspace deletion and the provider cleanup.
  v_workspace := public.social_mobile_account_deletion_workspace(v_user);
  perform public.social_mobile_account_deletion_workspace_lock(v_workspace);
  perform 1 from public.brands b where b.id = v_workspace and b.code_profile_key = 'social_mobile_user_v1' for share;
  if not found then return public.threads_manual_publish_refused('ACCOUNT_NOT_FOUND'); end if;
  select m.role into v_role from public.brand_memberships m where m.brand_id = v_workspace and m.user_id = v_user for share;
  if v_role is null then return public.threads_manual_publish_refused('ACCOUNT_NOT_FOUND'); end if;
  if v_role not in ('owner', 'admin') then return public.threads_manual_publish_refused('DISCONNECT_FORBIDDEN'); end if;
  -- FOR UPDATE: waits for a publish release that holds the account FOR SHARE, then sees its committed step.
  select a.* into v_account from public.social_accounts a
   where a.brand_id = v_workspace and a.platform = 'threads' for update;
  if v_account.id is null then
    -- Nothing is connected (a previous disconnect, or never): the same answer every time.
    return public.threads_disconnect_answer('not_connected', 'ALREADY_REMOVED', false, 'none');
  end if;
  if v_account.id is distinct from p_social_account_id then return public.threads_manual_publish_refused('ACCOUNT_NOT_FOUND'); end if;
  -- The account the person confirmed on screen: a reconnection in between makes the tap stale.
  if pg_catalog.ltrim(v_account.handle, '@') is distinct from pg_catalog.ltrim(p_expected_handle, '@') then
    return public.threads_manual_publish_refused('ACCOUNT_CHANGED');
  end if;
  -- 1. Publishing stops first, whatever happens to the credential below.
  delete from public.social_account_manual_publish_permissions p where p.social_account_id = v_account.id;
  v_withdrawn := found;
  -- 2. A post that may exist is never turned into "not posted": the credential stays for reconciliation.
  if exists (select 1 from public.threads_manual_publish_attempts t
             where t.social_account_id = v_account.id
               and t.status in ('creating_container', 'publishing', 'publish_returned', 'uncertain')) then
    return public.threads_disconnect_answer('stopped', 'PUBLISH_IN_FLIGHT', v_withdrawn, 'kept');
  end if;
  v_secret := v_account.vault_access_token_secret_id;
  -- 3. Never another row's secret.
  if v_secret is not null and exists (
       select 1 from public.social_accounts o
       where o.id <> v_account.id and (o.vault_access_token_secret_id = v_secret or o.vault_refresh_token_secret_id = v_secret)) then
    return public.threads_disconnect_answer('stopped', 'SECRET_SHARED', v_withdrawn, 'kept');
  end if;
  -- 4. The removal, read back. On any failure only this block rolls back; publishing stays stopped.
  begin
    -- The connection's own OAuth states (PR #124 keeps them, consumed or pending): they reference the row
    -- without a cascade, as the POSTONA deletion removes them first. A verifier secret goes with its state.
    select coalesce(pg_catalog.array_agg(s.code_verifier_vault_secret_id), '{}') into v_verifiers
      from public.social_account_oauth_states s
     where s.social_account_id = v_account.id and s.code_verifier_vault_secret_id is not null;
    delete from public.social_account_oauth_states s where s.social_account_id = v_account.id;
    if v_secret is not null then
      delete from vault.secrets s where s.id = v_secret;
    end if;
    -- Cascades: attempts (and their nonces), credential custody.
    delete from public.social_accounts a where a.id = v_account.id;
    delete from vault.secrets s where s.id = any (v_verifiers)
       and not exists (select 1 from public.social_account_oauth_states o where o.code_verifier_vault_secret_id = s.id)
       and not exists (select 1 from public.social_accounts o where o.vault_access_token_secret_id = s.id or o.vault_refresh_token_secret_id = s.id);
    if exists (select 1 from public.social_accounts a where a.id = v_account.id)
       or exists (select 1 from public.social_account_oauth_states s where s.social_account_id = v_account.id)
       or exists (select 1 from public.social_accounts a where a.brand_id = v_workspace and a.platform = 'threads')
       or exists (select 1 from public.threads_manual_publish_attempts t where t.social_account_id = v_account.id)
       or exists (select 1 from public.social_account_manual_publish_permissions p where p.social_account_id = v_account.id)
       or exists (select 1 from public.threads_account_credential_custody c where c.social_account_id = v_account.id)
       or (v_secret is not null and exists (select 1 from vault.secrets s where s.id = v_secret)) then
      raise exception 'THREADS_DISCONNECT_READBACK_FAILED';
    end if;
  exception
    when lock_not_available or deadlock_detected then
      raise;
    when others then
      return public.threads_disconnect_answer('stopped', 'DISCONNECT_FAILED', v_withdrawn, 'kept');
  end;
  return public.threads_disconnect_answer('disconnected', 'LOCAL_REMOVED', v_withdrawn, 'removed');
exception
  when lock_not_available or deadlock_detected then
    -- Everything above was rolled back: nothing changed.
    return public.threads_manual_publish_refused('BUSY');
  when raise_exception then
    -- A reviewed guard (for example the workspace deletion guard): nothing changed.
    return public.threads_manual_publish_refused('ACCOUNT_LIFECYCLE_BLOCKED');
end;
$$;
DROP FUNCTION postona_meta.receive(text,text,text,bigint),postona_meta.resume(uuid),postona_meta.lookup(uuid);
DROP FUNCTION postona_meta.generation(public.social_accounts),postona_meta.lock_subject(text),postona_meta.disconnect_locked(public.social_accounts);
GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_g3_owner;
DROP FUNCTION postona_ai.threads_send_unresolved_v26(text);
RESET ROLE;
REVOKE postona_ai_g3_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
DROP TABLE postona_meta.receipts;
REVOKE USAGE ON SCHEMA postona_meta FROM postona_meta_callback;
DROP SCHEMA postona_meta;
DROP ROLE postona_meta_callback;
COMMIT;
