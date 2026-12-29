-- H2-30 local candidate only. After 24; independent of 25.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF session_user <> current_user OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) IS DISTINCT FROM false
    OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='public.disconnect_threads_account(text,text)'::regprocedure
        AND prosecdef AND proowner=current_user::regrole AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='7acd9a98b662d43e58854ae8017748d0a4bd7c66ea07a8f7575ea1d1e88bfea7')
    OR to_regprocedure('postona_ai.lock_cleanup_owner_v2(uuid,uuid,uuid,uuid,uuid,text)') IS NULL
    OR public.threads_disconnect_gate_open() IS DISTINCT FROM false
  THEN RAISE EXCEPTION 'META_26_PREDECESSOR'; END IF;
END $$;
CREATE SCHEMA postona_meta;
REVOKE ALL ON SCHEMA postona_meta FROM PUBLIC,anon,authenticated,service_role;
CREATE ROLE postona_meta_callback NOLOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA postona_meta TO postona_meta_callback;
CREATE TABLE postona_meta.receipts (
  action text NOT NULL CHECK(action IN ('stop','erase')),
  event_hash text NOT NULL CHECK(event_hash ~ '^[0-9a-f]{64}$'),
  subject_hash text NOT NULL CHECK(subject_hash ~ '^[0-9a-f]{64}$'),
  generation text CHECK(generation ~ '^[0-9a-f]{64}$'),
  code uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  state text NOT NULL DEFAULT 'received' CHECK(state IN ('received','completed')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(action,event_hash)
);
ALTER TABLE postona_meta.receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON postona_meta.receipts FROM PUBLIC,anon,authenticated,service_role,postona_meta_callback;

-- Extract the locked tail of the pinned self-disconnect function; no JWT impersonation.
CREATE FUNCTION postona_meta.disconnect_locked(v_account public.social_accounts)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  v_workspace text := v_account.brand_id;
  v_withdrawn boolean;
  v_secret uuid;
  v_verifiers uuid[];
BEGIN
  IF v_account.platform IS DISTINCT FROM 'threads' THEN RAISE EXCEPTION 'THREADS_ONLY'; END IF;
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
END;
$$;
REVOKE ALL ON FUNCTION postona_meta.disconnect_locked(public.social_accounts) FROM PUBLIC,anon,authenticated,service_role;
create or replace function public.disconnect_threads_account(p_social_account_id text, p_expected_handle text)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_user uuid := auth.uid();
  v_session uuid := public.threads_manual_publish_session_id();
  v_code text;
  v_workspace text;
  v_role text;
  v_account public.social_accounts%rowtype;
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
  return postona_meta.disconnect_locked(v_account);
exception
  when lock_not_available or deadlock_detected then
    -- Everything above was rolled back: nothing changed.
    return public.threads_manual_publish_refused('BUSY');
  when raise_exception then
    -- A reviewed guard (for example the workspace deletion guard): nothing changed.
    return public.threads_manual_publish_refused('ACCOUNT_LIFECYCLE_BLOCKED');
end;
$$;

CREATE FUNCTION postona_meta.lock_subject(p_subject text)
RETURNS public.social_accounts LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  v_user uuid;
  v_workspace text;
  v_code text;
  a public.social_accounts;
BEGIN
  SELECT s.brand_id INTO v_workspace FROM public.social_accounts s
    WHERE s.platform='threads' AND encode(sha256(convert_to('threads:'||s.platform_user_id,'UTF8')),'hex')=p_subject;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_user:=private.account_lifecycle_brand_owner(v_workspace);
  IF v_user IS NULL THEN RAISE EXCEPTION 'META_OWNER'; END IF;
  v_code := private.account_lifecycle_service_state_refusal(v_user, 'x_autopost');
  if v_code = 'ACCOUNT_LIFECYCLE_BUSY' then raise exception 'CALLBACK_BUSY'; end if;
  if v_code is not null and v_code not in ('SERVICE_NOT_ACTIVE', 'SERVICE_NOT_REGISTERED') then
    raise exception 'CALLBACK_LIFECYCLE';
  end if;

  PERFORM public.social_mobile_account_deletion_workspace_lock(v_workspace);
  SELECT s.* INTO a FROM public.social_accounts s
    WHERE s.brand_id=v_workspace AND s.platform='threads' FOR UPDATE;
  IF a.id IS NULL OR encode(sha256(convert_to('threads:'||a.platform_user_id,'UTF8')),'hex') IS DISTINCT FROM p_subject
     OR private.account_lifecycle_brand_owner(a.brand_id) IS DISTINCT FROM v_user
    THEN RAISE EXCEPTION 'META_CHANGED'; END IF;
  RETURN a;
END $$;

CREATE FUNCTION postona_meta.generation(a public.social_accounts) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT encode(sha256(convert_to(b.connect_proof::text,'UTF8')),'hex')
    FROM postona_threads_binding.bindings b WHERE b.social_account_id=a.id AND b.brand_id=a.brand_id
    AND b.threads_user_id=a.platform_user_id;
$$;

CREATE FUNCTION postona_meta.receive(p_kind text,p_subject text,p_event text,p_issued bigint)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
  a public.social_accounts;
  r postona_meta.receipts;
  g text;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('stop','erase') OR p_subject IS NULL OR p_subject !~ '^[0-9a-f]{64}$'
     OR p_event IS NULL OR p_event !~ '^[0-9a-f]{64}$' OR p_issued IS NULL OR p_issued<0 OR p_issued>extract(epoch FROM clock_timestamp())+600
     OR current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'META_INVALID'; END IF;
  INSERT INTO postona_meta.receipts(action,event_hash,subject_hash) VALUES(p_kind,p_event,p_subject)
    ON CONFLICT(action,event_hash) DO NOTHING RETURNING * INTO r;
  IF NOT FOUND THEN
    SELECT * INTO STRICT r FROM postona_meta.receipts WHERE action=p_kind AND event_hash=p_event;
    IF r.subject_hash IS DISTINCT FROM p_subject THEN RAISE EXCEPTION 'META_EVENT_MISMATCH'; END IF;
    RETURN replace(r.code::text,'-','');
  END IF;
  a:=postona_meta.lock_subject(p_subject);
  IF a.id IS NOT NULL THEN
    g:=postona_meta.generation(a);
    IF g IS NULL OR a.verified_at IS NULL OR NOT isfinite(a.verified_at) THEN RAISE EXCEPTION 'META_NO_GENERATION'; END IF;
    -- Signed seconds cannot order two operations inside one second. Preserve the new binding.
    IF p_issued>floor(extract(epoch FROM a.verified_at)) THEN
      UPDATE postona_meta.receipts SET generation=g WHERE code=r.code;
      UPDATE public.social_accounts SET connection_status='failed',publish_enabled=false,
        last_connection_error_code='THREADS_DEAUTHORIZED',updated_at=clock_timestamp()
        WHERE id=a.id AND platform='threads' AND (connection_status IS DISTINCT FROM 'failed'
          OR last_connection_error_code IS DISTINCT FROM 'THREADS_DEAUTHORIZED' OR publish_enabled);
      IF NOT EXISTS(SELECT FROM public.social_accounts s WHERE s.id=a.id AND s.platform='threads'
             AND s.connection_status='failed' AND NOT s.publish_enabled
             AND s.last_connection_error_code='THREADS_DEAUTHORIZED')
      THEN RAISE EXCEPTION 'META_STOP_READBACK'; END IF;
      DELETE FROM public.social_account_manual_publish_permissions WHERE social_account_id=a.id;
      -- Invalidate OAuth attempts begun before the stop. Do not destroy evidence of this connection.
      UPDATE public.social_account_oauth_states SET consumed_at=clock_timestamp()
        WHERE social_account_id=a.id AND consumed_at IS NULL;
      -- A planned row cannot survive the stop and then publish under a new connection.
      UPDATE postona_threads_resv.reservations SET status='cancelled',updated_at=clock_timestamp()
        WHERE social_account_id=a.id AND status='planned';
    END IF;
  END IF;
  RETURN replace(r.code::text,'-','');
END $$;

-- Keep the send ledger in its owner's schema. Reservations can be gone before a late result.
GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g3_owner;
SET LOCAL ROLE postona_ai_g3_owner;
CREATE FUNCTION postona_ai.threads_send_unresolved_v26(p_account text) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
  SELECT EXISTS(SELECT 1 FROM postona_ai.daily_starts_v2 s
    WHERE s.social_account_id=p_account AND s.provider='threads'
      AND s.outcome IN ('started','unknown') AND (s.late_outcome IS NULL OR s.late_outcome='uncertain'));
$$;
REVOKE ALL ON FUNCTION postona_ai.threads_send_unresolved_v26(text) FROM PUBLIC,anon,authenticated,service_role,postona_meta_callback;
GRANT EXECUTE ON FUNCTION postona_ai.threads_send_unresolved_v26(text) TO SESSION_USER;
RESET ROLE;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g3_owner;
REVOKE postona_ai_g3_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;

-- Resume only by the DB-issued receipt. An unavailable/uncertain result stays received.
CREATE FUNCTION postona_meta.resume(p_code uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
  r postona_meta.receipts;
  a public.social_accounts;
  answer jsonb;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'META_ISOLATION'; END IF;
  SELECT * INTO STRICT r FROM postona_meta.receipts WHERE action='erase' AND code=p_code FOR UPDATE;
  IF r.state='completed' OR r.generation IS NULL THEN RETURN r.state; END IF;
  a:=postona_meta.lock_subject(r.subject_hash);
  IF a.id IS NULL THEN RETURN 'received'; END IF;
  IF postona_meta.generation(a) IS DISTINCT FROM r.generation OR a.connection_status IS DISTINCT FROM 'failed'
     OR a.last_connection_error_code IS DISTINCT FROM 'THREADS_DEAUTHORIZED' THEN RETURN 'received'; END IF;
  IF EXISTS(SELECT FROM postona_threads_resv.reservations q WHERE q.social_account_id=a.id AND q.status IN ('claimed','uncertain'))
     OR postona_ai.threads_send_unresolved_v26(a.id)
     OR EXISTS(SELECT FROM postona_ai.threads_refresh_ops_v2 o WHERE o.social_account_id=a.id AND o.outcome IN ('started','uncertain'))
     OR EXISTS(SELECT FROM public.threads_manual_publish_attempts t WHERE t.social_account_id=a.id
        AND t.status NOT IN ('published','published_unidentified','failed'))
     OR a.vault_refresh_token_secret_id IS NOT NULL
     OR EXISTS(SELECT FROM public.social_account_oauth_states own_state
       WHERE own_state.social_account_id=a.id AND own_state.code_verifier_vault_secret_id IS NOT NULL
         AND (EXISTS(SELECT FROM public.social_account_oauth_states sibling
              WHERE sibling.social_account_id<>a.id AND sibling.code_verifier_vault_secret_id=own_state.code_verifier_vault_secret_id)
           OR EXISTS(SELECT FROM public.social_accounts other
              WHERE own_state.code_verifier_vault_secret_id IN (other.vault_access_token_secret_id,other.vault_refresh_token_secret_id))))
     OR EXISTS(SELECT FROM public.social_account_oauth_states s WHERE s.code_verifier_vault_secret_id=a.vault_access_token_secret_id)
  THEN RETURN 'received'; END IF;
  answer:=postona_meta.disconnect_locked(a);
  IF answer->>'local_credentials' IS DISTINCT FROM 'removed' THEN RETURN 'received'; END IF;
  IF EXISTS(SELECT FROM public.social_accounts s WHERE s.platform='threads'
    AND encode(sha256(convert_to('threads:'||s.platform_user_id,'UTF8')),'hex')=r.subject_hash)
  THEN RETURN 'received'; END IF;
  UPDATE postona_meta.receipts SET state='completed' WHERE code=r.code;
  IF NOT FOUND THEN RAISE EXCEPTION 'META_NOT_RECORDED'; END IF;
  RETURN 'completed';
END $$;
CREATE FUNCTION postona_meta.lookup(p_code uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT state FROM postona_meta.receipts WHERE action='erase' AND code=p_code;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA postona_meta FROM PUBLIC,anon,authenticated,service_role,postona_meta_callback;
GRANT EXECUTE ON FUNCTION postona_meta.receive(text,text,text,bigint),postona_meta.resume(uuid),postona_meta.lookup(uuid)
  TO postona_meta_callback;
COMMIT;
