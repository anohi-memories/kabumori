-- POSTONA M2 v2.2 SOURCE CANDIDATE ONLY. Disposable PG17 only.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user) IS DISTINCT FROM false
     OR (SELECT relowner FROM pg_catalog.pg_class WHERE oid = 'postona_x_resv.reservations'::regclass)
        IS DISTINCT FROM current_user::regrole::oid THEN
    RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED';
  END IF;
END;
$$;

GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g3_owner;

ALTER TABLE postona_x_resv.reservations ADD COLUMN ai_run_id uuid UNIQUE,
  ADD CONSTRAINT reservations_ai_v2_origin CHECK (ai_run_id IS NULL OR origin='ai_generated');
ALTER TABLE postona_threads_resv.reservations ADD COLUMN ai_run_id uuid UNIQUE;

-- §13.5.10, exact original definitions in down. Only selection predicates
-- change; old expiry sweeps and existing API/worker ACLs are kept.
create or replace function postona_x_resv.claim_due(p_worker text, p_lease_seconds integer, p_limit integer)
returns table (reservation_id uuid, lease_token uuid, social_account_id text, body text, scheduled_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare v_user uuid; v_allowed uuid[] := '{}'; v_row postona_x_resv.reservations%rowtype; v_token uuid; v_count integer := 0; v_bound text;
begin
  if p_worker is null or p_worker !~ '^[a-z0-9_-]{1,40}$' or p_lease_seconds not between 30 and 900 or p_limit not between 1 and 50 then
    raise exception 'POSTONA_RESV_REQUEST_INVALID' using errcode = 'P0001';
  end if;
  for v_user in
    select o.user_id from (
      select r.user_id, min(r.scheduled_at) as first_due from postona_x_resv.reservations r
      where r.ai_run_id is null and r.status = 'planned' and r.scheduled_at <= pg_catalog.now() and r.expires_at > pg_catalog.now()
      group by r.user_id order by first_due, r.user_id limit p_limit) o
    order by o.user_id
  loop
    begin
      if postona_x_resv.g5_x_autopost_allowed(v_user) is true then
        v_allowed := v_allowed || v_user;
      end if;
    exception when others then
      if sqlerrm <> 'POSTONA_RESV_SERVICE_BUSY' then
        raise;
      end if;  -- that owner's fence is busy: none of their rows this round
    end;
  end loop;
  update postona_x_resv.reservations r set status = 'expired', updated_at = pg_catalog.now()
  where r.status = 'planned' and r.expires_at <= pg_catalog.now();
  update postona_x_resv.reservations r set status = 'uncertain', outcome_code = 'LEASE_EXPIRED', updated_at = pg_catalog.now()
  where r.status = 'claimed' and r.lease_expires_at <= pg_catalog.now();
  for v_row in
    select r.* from postona_x_resv.reservations r
    where r.ai_run_id is null and r.status = 'planned' and r.scheduled_at <= pg_catalog.now() and r.expires_at > pg_catalog.now()
      and r.user_id = any (v_allowed)
    order by r.scheduled_at, r.id
    for update skip locked
  loop
    exit when v_count >= p_limit;
    -- G3-38: a row made under another owner epoch / lifecycle version (A -> B -> A, a restarted service) or before binding existed is
    -- never sent: it is closed as failed with G5 W1's answer and an audit row (no text), not left to be claimed later.
    v_bound := postona_x_resv.g5_bound_state(v_row);
    if v_bound is distinct from 'active' then
      update postona_x_resv.reservations r
      set status = 'failed', outcome_code = case when v_bound ~ '^[A-Z][A-Z0-9_]{1,63}$' then v_bound else 'SERVICE_STATE_UNKNOWN' end,
          updated_at = pg_catalog.now()
      where r.id = v_row.id;
      insert into postona_x_resv.audit (user_id, reservation_id, action, detail)
      values (v_row.user_id, v_row.id, 'claim_refused', pg_catalog.jsonb_build_object('g5_bound_state', v_bound));
      continue;
    end if;
    continue when not postona_x_resv.row_publishable(v_row);
    v_token := gen_random_uuid();
    update postona_x_resv.reservations r
    set status = 'claimed', lease_token = v_token, claimed_by = p_worker,
        lease_expires_at = pg_catalog.now() + pg_catalog.make_interval(secs => p_lease_seconds), updated_at = pg_catalog.now()
    where r.id = v_row.id;
    insert into postona_x_resv.audit (user_id, reservation_id, action, detail)
    values (v_row.user_id, v_row.id, 'claim', pg_catalog.jsonb_build_object('worker', p_worker));
    reservation_id := v_row.id; lease_token := v_token; social_account_id := v_row.social_account_id;
    body := v_row.body; scheduled_at := v_row.scheduled_at;
    v_count := v_count + 1;
    return next;
  end loop;
end $$;

create or replace function postona_threads_resv.claim_due(p_worker text, p_lease_seconds integer, p_limit integer)
returns table (reservation_id uuid, lease_token uuid, provider text, social_account_id text, body text)
language plpgsql volatile security definer set search_path = '' as $$
declare v_row postona_threads_resv.reservations%rowtype; v_token uuid; v_g5 text;
begin
  if p_worker is null or p_worker !~ '^[a-z0-9_-]{1,40}$' or p_lease_seconds is null or p_lease_seconds not between 30 and 300
     or p_limit is null or p_limit not between 1 and 50 then
    raise exception 'POSTONA_THREADS_RESV_REQUEST_INVALID' using errcode = 'P0001';
  end if;
  -- An expired lease may have reached Threads: fenced to uncertain, never claimed again.
  update postona_threads_resv.reservations r set status = 'uncertain', outcome_code = 'LEASE_EXPIRED', lease_token = null,
         lease_expires_at = null, updated_at = pg_catalog.now()
  where r.status = 'claimed' and r.lease_expires_at <= pg_catalog.clock_timestamp();
  for v_row in
    select r.* from postona_threads_resv.reservations r
    where r.ai_run_id is null and r.status = 'planned' and r.scheduled_at <= pg_catalog.now()
    order by r.scheduled_at, r.id
    limit p_limit
    for update skip locked
  loop
    -- G5 W1 with the pair bound at create: anything but 'active' stops the row here (never claimed, never sent).
    v_g5 := postona_threads_resv.g5_bound_state(v_row);
    if v_g5 is distinct from 'active' then
      update postona_threads_resv.reservations r set status = 'failed',
             outcome_code = case when v_g5 ~ '^[A-Z][A-Z0-9_]{1,63}$' then v_g5 else 'SERVICE_STATE_UNKNOWN' end, updated_at = pg_catalog.now()
      where r.id = v_row.id;
      continue;
    end if;
    v_token := gen_random_uuid();
    update postona_threads_resv.reservations r
    set status = 'claimed', lease_token = v_token, lease_expires_at = pg_catalog.clock_timestamp() + pg_catalog.make_interval(secs => p_lease_seconds),
        claimed_by = p_worker, bound_generation = postona_threads_resv.threads_credential_generation(v_row.social_account_id), updated_at = pg_catalog.now()
    where r.id = v_row.id;
    reservation_id := v_row.id; lease_token := v_token; provider := 'threads'; social_account_id := v_row.social_account_id; body := v_row.body;
    return next;
  end loop;
end $$;

CREATE TABLE postona_ai.daily_starts_v2 (
  reservation_id uuid PRIMARY KEY,
  provider text NOT NULL CHECK (provider IN ('x','threads')),
  ai_run_id uuid UNIQUE NOT NULL,
  user_id uuid NOT NULL,
  brand_id text NOT NULL,
  social_account_id text NOT NULL,
  attempt_token uuid NOT NULL,
  stop_epoch_all bigint NOT NULL,
  stop_epoch_provider bigint NOT NULL,
  consent_id uuid NOT NULL,
  consent_generation bigint NOT NULL,
  credential_generation text NOT NULL CHECK (credential_generation ~ '^[0-9a-f]{64}$'),
  started_xid xid8 NOT NULL,
  started_at timestamptz NOT NULL,
  lease_expires_at timestamptz NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('started','sent_confirmed','send_failed','not_sent','unknown')),
  provider_post_id text,
  outcome_code text,
  completed_at timestamptz,
  CHECK ((outcome='sent_confirmed')=(provider_post_id IS NOT NULL))
);
CREATE TABLE postona_ai.x_daily_quota_v2 (
  user_id uuid NOT NULL,
  jst_date date NOT NULL,
  reservation_id uuid NOT NULL,
  origin text NOT NULL CHECK (origin IN ('ai_generated','manual_scheduled','manual_now')),
  claimed_at timestamptz NOT NULL,
  released_at timestamptz,
  release_reason text,
  PRIMARY KEY(user_id,jst_date,reservation_id),
  UNIQUE(reservation_id),
  CHECK ((released_at IS NULL)=(release_reason IS NULL))
);
ALTER TABLE postona_ai.daily_starts_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE postona_ai.x_daily_quota_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON postona_ai.daily_starts_v2,postona_ai.x_daily_quota_v2 FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE postona_ai.daily_starts_v2 OWNER TO postona_ai_g3_owner;
ALTER TABLE postona_ai.x_daily_quota_v2 OWNER TO postona_ai_g3_owner;

-- G3-owned internal insert entry. G5 passes the exact validated run and
-- reservation IDs, and never receives direct INSERT on reservation tables.
CREATE FUNCTION postona_ai.insert_reservation_v2(p_user uuid,p_brand text,p_provider text,p_social_account_id text,
  p_run_id uuid,p_reservation_id uuid,p_slot_at timestamptz,p_body text,p_lifecycle_version bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE v_batch uuid; v_sha text:=encode(sha256(convert_to(p_body,'UTF8')),'hex');
BEGIN
  IF p_run_id IS NULL OR p_reservation_id IS NULL OR p_run_id=p_reservation_id THEN RAISE EXCEPTION 'AI_RESERVATION_BINDING_INVALID'; END IF;
  IF p_provider='x' THEN
    INSERT INTO postona_x_resv.batches(user_id,brand_id,social_account_id,client_batch_id,revision,mode,origin,time_zone,payload_sha256)
      VALUES(p_user,p_brand,p_social_account_id,p_run_id,1,'ai_flexible','ai_generated','Asia/Tokyo',v_sha) RETURNING id INTO v_batch;
    INSERT INTO postona_x_resv.reservations(id,batch_id,user_id,brand_id,social_account_id,draft_id,position,origin,mode,scheduled_at,fixed,
      consent_state,expires_at,bound_lifecycle_version,ai_run_id)
      VALUES(p_reservation_id,v_batch,p_user,p_brand,p_social_account_id,'ai:'||p_run_id::text,0,'ai_generated','ai_flexible',p_slot_at,false,
       'ai_owner_opt_in',p_slot_at+interval '6 hours',p_lifecycle_version,p_run_id);
  ELSIF p_provider='threads' THEN
    INSERT INTO postona_threads_resv.reservations(id,user_id,brand_id,social_account_id,client_request_id,body,content_sha256,scheduled_at,
      bound_lifecycle_version,ai_run_id)
      VALUES(p_reservation_id,p_user,p_brand,p_social_account_id,p_run_id,p_body,v_sha,p_slot_at,p_lifecycle_version,p_run_id);
  ELSE RAISE EXCEPTION 'AI_RESERVATION_PROVIDER_INVALID'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.insert_reservation_v2(uuid,text,text,text,uuid,uuid,timestamptz,text,bigint) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.insert_reservation_v2(uuid,text,text,text,uuid,uuid,timestamptz,text,bigint) OWNER TO postona_ai_g3_owner;

-- Read-only, G5-owned run body is accessed via the context contract rather
-- than granting G3 table access. The return is bound to the original run.
CREATE FUNCTION postona_ai.start_v2(p_run_id uuid,p_attempt_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_context jsonb;
  v_id uuid;
  v_user uuid;
  v_provider text;
  v_brand text;
  v_social text;
  v_status text;
  v_slot timestamptz;
  v_expires timestamptz;
  v_row_run uuid;
  v_existing postona_ai.daily_starts_v2;
  v_now timestamptz;
  v_xid xid8;
  v_quota jsonb;
BEGIN
  IF p_run_id IS NULL OR p_attempt_token IS NULL THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  v_context:=postona_ai.lock_context_v2(p_run_id);
  IF v_context->>'code' IS DISTINCT FROM 'ok' THEN RETURN v_context; END IF;
  v_id:=(v_context->>'reservationId')::uuid; v_user:=(v_context->>'userId')::uuid;
  v_provider:=v_context->>'provider'; v_brand:=v_context->>'brandId'; v_social:=v_context->>'socialAccountId';
  IF v_provider='x' THEN
    SELECT status,scheduled_at,expires_at,ai_run_id INTO v_status,v_slot,v_expires,v_row_run FROM postona_x_resv.reservations
      WHERE id=v_id AND user_id=v_user AND brand_id=v_brand AND social_account_id=v_social AND origin='ai_generated' FOR UPDATE;
  ELSE
    SELECT status,scheduled_at,scheduled_at+interval '6 hours',ai_run_id INTO v_status,v_slot,v_expires,v_row_run FROM postona_threads_resv.reservations
      WHERE id=v_id AND user_id=v_user AND brand_id=v_brand AND social_account_id=v_social FOR UPDATE;
  END IF;
  IF v_row_run IS DISTINCT FROM p_run_id THEN RETURN jsonb_build_object('code','RESERVATION_NOT_PLANNED'); END IF;
  SELECT * INTO v_existing FROM postona_ai.daily_starts_v2 WHERE reservation_id=v_id;
  IF FOUND THEN RETURN jsonb_build_object('code','ALREADY_STARTED'); END IF;
  IF v_status IS DISTINCT FROM 'planned' THEN RETURN jsonb_build_object('code','RESERVATION_NOT_PLANNED'); END IF;
  v_now:=clock_timestamp();
  IF v_now<v_slot OR v_now>=v_expires THEN RETURN jsonb_build_object('code','OUTSIDE_WINDOW'); END IF;
  v_xid:=pg_current_xact_id();
  INSERT INTO postona_ai.daily_starts_v2(reservation_id,provider,ai_run_id,user_id,brand_id,social_account_id,attempt_token,
    stop_epoch_all,stop_epoch_provider,consent_id,consent_generation,credential_generation,started_xid,started_at,lease_expires_at,outcome)
    VALUES(v_id,v_provider,p_run_id,v_user,v_brand,v_social,p_attempt_token,(v_context->>'epochAll')::bigint,(v_context->>'epochProvider')::bigint,
      (v_context->>'consentId')::uuid,(v_context->>'consentGeneration')::bigint,v_context->>'credentialGeneration',v_xid,v_now,v_now+interval '120 seconds','started');
  IF v_provider='x' THEN
    v_quota:=postona_ai.x_quota_claim_v2(v_user,v_id,'ai_generated');
    IF v_quota->>'code' IS DISTINCT FROM 'ok' THEN RAISE SQLSTATE 'P2204'; END IF;
    UPDATE postona_x_resv.reservations SET status='claimed',lease_token=p_attempt_token,lease_expires_at=v_now+interval '120 seconds',
      claimed_by='postona_ai_v2',updated_at=v_now WHERE id=v_id;
  ELSE
    UPDATE postona_threads_resv.reservations SET status='claimed',lease_token=p_attempt_token,lease_expires_at=v_now+interval '120 seconds',
      claimed_by='postona_ai_v2',bound_generation=v_context->>'credentialGeneration',updated_at=v_now WHERE id=v_id;
  END IF;
  RETURN jsonb_build_object('code','ok','reservationId',v_id,'startedXid',v_xid::text,'epochAll',v_context->'epochAll',
    'epochProvider',v_context->'epochProvider','body',v_context->'body','bodySha256',v_context->'bodySha256');
EXCEPTION WHEN SQLSTATE 'P2204' THEN RETURN v_quota;
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.start_v2(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.start_v2(uuid,uuid) OWNER TO postona_ai_g3_owner;

CREATE FUNCTION postona_ai.complete_v2(p_reservation_id uuid,p_attempt_token uuid,p_outcome text,p_provider_post_id text,p_outcome_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE v_start postona_ai.daily_starts_v2; v_status text; v_lease uuid; v_expiry timestamptz;
  v_state text; v_code text;
BEGIN
  IF p_reservation_id IS NULL OR p_attempt_token IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('published','failed','uncertain')
     OR (p_outcome='published') IS DISTINCT FROM (p_provider_post_id IS NOT NULL)
     OR (p_provider_post_id IS NOT NULL AND p_provider_post_id !~ '^[1-9][0-9]{0,29}$')
     OR (p_outcome_code IS NOT NULL AND p_outcome_code !~ '^[A-Z][A-Z0-9_]{1,63}$')
     THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  SELECT * INTO v_start FROM postona_ai.daily_starts_v2 WHERE reservation_id=p_reservation_id;
  IF NOT FOUND OR v_start.attempt_token IS DISTINCT FROM p_attempt_token THEN RETURN jsonb_build_object('code','CONFLICT'); END IF;
  IF v_start.provider='x' THEN
    SELECT status,lease_token,lease_expires_at INTO v_status,v_lease,v_expiry FROM postona_x_resv.reservations
      WHERE id=p_reservation_id AND ai_run_id=v_start.ai_run_id FOR UPDATE;
  ELSE
    SELECT status,lease_token,lease_expires_at INTO v_status,v_lease,v_expiry FROM postona_threads_resv.reservations
      WHERE id=p_reservation_id AND ai_run_id=v_start.ai_run_id FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','CONFLICT'); END IF;
  SELECT * INTO v_start FROM postona_ai.daily_starts_v2 WHERE reservation_id=p_reservation_id FOR UPDATE;
  IF v_start.attempt_token IS DISTINCT FROM p_attempt_token THEN RETURN jsonb_build_object('code','CONFLICT'); END IF;
  v_state:=CASE p_outcome WHEN 'published' THEN 'sent_confirmed' WHEN 'failed' THEN 'send_failed' ELSE 'unknown' END;
  v_code:=coalesce(p_outcome_code,upper(p_outcome));
  IF v_start.outcome<>'started' THEN
    IF v_status=p_outcome AND v_start.outcome=v_state AND v_start.provider_post_id IS NOT DISTINCT FROM p_provider_post_id
      AND v_start.outcome_code IS NOT DISTINCT FROM v_code THEN RETURN jsonb_build_object('code','ok'); END IF;
    RETURN jsonb_build_object('code','CONFLICT');
  END IF;
  IF v_status IS DISTINCT FROM 'claimed' OR v_lease IS DISTINCT FROM p_attempt_token OR v_expiry<=clock_timestamp() THEN
    RETURN jsonb_build_object('code','CONFLICT'); END IF;
  IF v_start.provider='x' THEN
    UPDATE postona_x_resv.reservations SET status=p_outcome,provider_post_id=p_provider_post_id,outcome_code=v_code,
      updated_at=clock_timestamp() WHERE id=p_reservation_id;
  ELSE
    UPDATE postona_threads_resv.reservations SET status=p_outcome,provider_post_id=p_provider_post_id,outcome_code=v_code,
       lease_token=NULL,lease_expires_at=NULL,transport='simulated',updated_at=clock_timestamp() WHERE id=p_reservation_id;
  END IF;
  UPDATE postona_ai.daily_starts_v2 SET outcome=v_state,provider_post_id=p_provider_post_id,outcome_code=v_code,completed_at=clock_timestamp()
    WHERE reservation_id=p_reservation_id;
  RETURN jsonb_build_object('code','ok');
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.complete_v2(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.complete_v2(uuid,uuid,text,text,text) OWNER TO postona_ai_g3_owner;

CREATE FUNCTION postona_ai.sweep_v2(p_now timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE v_ids uuid[]:='{}'; v_id uuid; v_count integer;
BEGIN
  IF p_now IS NULL OR NOT isfinite(p_now) THEN RETURN jsonb_build_object('code','INVALID_ARGUMENT'); END IF;
  -- Lock all X rows before Threads rows, then all ledger rows. A legacy
  -- sweep may already have set uncertain; reconcile those too, never resend.
  FOR v_id IN SELECT r.id FROM postona_x_resv.reservations r WHERE r.ai_run_id IS NOT NULL AND
     (r.status='uncertain' OR (r.status='claimed' AND r.lease_expires_at<=p_now)) ORDER BY r.id FOR UPDATE LOOP
    UPDATE postona_x_resv.reservations SET status='uncertain',outcome_code='LEASE_EXPIRED',updated_at=clock_timestamp()
      WHERE id=v_id AND status='claimed'; v_ids:=array_append(v_ids,v_id);
  END LOOP;
  FOR v_id IN SELECT r.id FROM postona_threads_resv.reservations r WHERE r.ai_run_id IS NOT NULL AND
     (r.status='uncertain' OR (r.status='claimed' AND r.lease_expires_at<=p_now)) ORDER BY r.id FOR UPDATE LOOP
    UPDATE postona_threads_resv.reservations SET status='uncertain',outcome_code='LEASE_EXPIRED',lease_token=NULL,lease_expires_at=NULL,
      updated_at=clock_timestamp() WHERE id=v_id AND status='claimed'; v_ids:=array_append(v_ids,v_id);
  END LOOP;
  PERFORM 1 FROM postona_ai.daily_starts_v2 WHERE reservation_id=ANY(v_ids) ORDER BY reservation_id FOR UPDATE;
  UPDATE postona_ai.daily_starts_v2 SET outcome='unknown',outcome_code='LEASE_EXPIRED',completed_at=clock_timestamp()
    WHERE reservation_id=ANY(v_ids) AND outcome='started';
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN jsonb_build_object('code','ok','processed',v_count);
END;
$$;
REVOKE ALL ON FUNCTION postona_ai.sweep_v2(timestamptz) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.sweep_v2(timestamptz) OWNER TO postona_ai_g3_owner;

REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g3_owner;
REVOKE postona_ai_g3_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
COMMIT;
