-- POSTONA M2 v2.4 M2e SOURCE CANDIDATE ONLY. Disposable PG17 only.
BEGIN;
SET LOCAL search_path = '';
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user) IS DISTINCT FROM false
     OR session_user IS DISTINCT FROM current_user
     OR (SELECT relowner FROM pg_catalog.pg_class WHERE oid = 'postona_x_resv.reservations'::regclass)
        IS DISTINCT FROM current_user::regrole::oid THEN
    RAISE EXCEPTION 'POSTONA_AI_V2_WORLD_OWNER_REQUIRED';
  END IF;
END;
$$;

-- Verify exact predecessor bodies and their owner before any change.
DO $$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc
      WHERE oid=to_regprocedure('postona_x_resv.pre_publish_check(uuid,uuid)') AND proowner=current_user::regrole::oid)
       IS DISTINCT FROM 'db4f69a903f3e0fb82d770b2ae1c6bec'
     OR (SELECT md5(prosrc) FROM pg_catalog.pg_proc
      WHERE oid=to_regprocedure('postona_x_resv.post_now_begin(text,uuid,text,text)') AND proowner=current_user::regrole::oid)
       IS DISTINCT FROM 'c55d3df54373e67c4330af9240f78f4c' THEN
    RAISE EXCEPTION 'POSTONA_M2E_PREDECESSOR_MISMATCH';
  END IF;
END;
$$;

GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
GRANT CREATE ON SCHEMA postona_ai TO postona_ai_g3_owner;
CREATE FUNCTION postona_ai.x_quota_full_v2(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
  SELECT count(*)>=5 FROM postona_ai.x_daily_quota_v2
    WHERE user_id=p_user AND jst_date=(statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date AND released_at IS NULL;
$$;
REVOKE ALL ON FUNCTION postona_ai.x_quota_full_v2(uuid) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION postona_ai.x_quota_full_v2(uuid) OWNER TO postona_ai_g3_owner;
REVOKE CREATE ON SCHEMA postona_ai FROM postona_ai_g3_owner;
SET LOCAL ROLE postona_ai_g3_owner;
GRANT EXECUTE ON FUNCTION postona_ai.x_quota_full_v2(uuid),postona_ai.x_quota_claim_v2(uuid,uuid,text) TO SESSION_USER;
RESET ROLE;
REVOKE postona_ai_g3_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;

create or replace function postona_x_resv.pre_publish_check(p_reservation_id uuid, p_lease_token uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare v_peek postona_x_resv.reservations%rowtype; v_row postona_x_resv.reservations%rowtype; v_quota text;
begin
  select r.* into v_peek from postona_x_resv.reservations r where r.id = p_reservation_id;
  if not found or v_peek.status <> 'claimed' or v_peek.lease_token is distinct from p_lease_token or v_peek.ai_run_id is not null then
    return 'LEASE_LOST';
  end if;
  begin
    perform postona_x_resv.g5_x_autopost_allowed(v_peek.user_id);
  exception when others then
    if sqlerrm <> 'POSTONA_RESV_SERVICE_BUSY' then
      raise;
    end if;
    -- A lifecycle step holds the fence: nothing is sent; the row goes back to 'planned' (never 'uncertain').
    return case when postona_x_resv.release_claim(p_reservation_id, p_lease_token, 'SERVICE_BUSY') then 'RELEASED' else 'LEASE_LOST' end;
  end;
  select r.* into v_row from postona_x_resv.reservations r where r.id = p_reservation_id for update;
  if not found or v_row.status <> 'claimed' or v_row.lease_token is distinct from p_lease_token or v_row.ai_run_id is not null then
    return 'LEASE_LOST';
  end if;
  if v_row.lease_expires_at <= pg_catalog.clock_timestamp() then
    -- Still ours, and this check runs before any send: hand it back instead of letting it age into 'uncertain'.
    return case when postona_x_resv.release_claim(p_reservation_id, p_lease_token, 'LEASE_EXPIRED_BEFORE_SEND') then 'RELEASED' else 'LEASE_LOST' end;
  end if;
  -- G3-32 C2: too little lease left for one provider call (X timeout 20 s, x_publisher.ts) plus the finish: a send now could
  -- succeed after the deadline and be fenced to 'uncertain'. Nothing has been sent yet: hand it back.
  if v_row.lease_expires_at - pg_catalog.clock_timestamp() < interval '25 seconds' then
    return case when postona_x_resv.release_claim(p_reservation_id, p_lease_token, 'LEASE_TOO_SHORT_BEFORE_SEND') then 'RELEASED' else 'LEASE_LOST' end;
  end if;
  if not postona_x_resv.row_publishable(v_row) then
    update postona_x_resv.reservations r set status = 'failed', outcome_code = 'NOT_PUBLISHABLE_AT_SEND', updated_at = pg_catalog.now()
    where r.id = v_row.id;
    return 'NOT_PUBLISHABLE';
  end if;
  -- All existing fences passed. Allocate once, at the final pre-send check.
  v_quota := postona_ai.x_quota_claim_v2(v_row.user_id, v_row.id,
    case when v_row.draft_id ~ '^single:' then 'manual_now' else 'manual_scheduled' end) ->> 'code';
  if v_quota = 'PLAN_X_DAILY_LIMIT' then
    update postona_x_resv.reservations r set status = 'failed', outcome_code = 'PLAN_X_DAILY_LIMIT', updated_at = pg_catalog.now()
    where r.id = v_row.id;
    return 'NOT_PUBLISHABLE';
  elsif v_quota is distinct from 'ok' then
    return case when postona_x_resv.release_claim(p_reservation_id, p_lease_token, 'QUOTA_BUSY') then 'RELEASED' else 'LEASE_LOST' end;
  end if;
  return 'OK';
end $$;

create or replace function postona_x_resv.post_now_begin(p_social_account_id text, p_client_request_id uuid, p_text text, p_content_sha256 text)
returns table (reservation_id uuid, lease_token uuid, state text, provider_post_id text, outcome_code text)
language plpgsql volatile security definer set search_path = '' as $$
-- SINGLE_POST_LIVE_FENCE_V1 (F3 2026-10-18): 005's begin + the credential generation bound for this attempt.
declare v_user uuid := postona_x_resv.caller(); v_brand text; v_sha text; v_batch postona_x_resv.batches%rowtype;
        v_epoch bigint; v_lifecycle bigint;
        v_row postona_x_resv.reservations%rowtype; v_token uuid := gen_random_uuid(); v_batch_id uuid := gen_random_uuid();
        v_now timestamptz := pg_catalog.now(); v_gate text;
begin
  if p_social_account_id is null or p_client_request_id is null or p_text is null or p_content_sha256 is null then
    raise exception 'POSTONA_RESV_REQUEST_INVALID' using errcode = 'P0001';
  end if;
  if pg_catalog.length(p_text) = 0 or pg_catalog.length(p_text) > 2000 or p_text ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]'
     or postona_x_resv.x_weighted_length(p_text) > 280 then
    raise exception 'POSTONA_RESV_TEXT_INVALID' using errcode = 'P0001';
  end if;
  v_sha := postona_x_resv.sha256_hex(p_text);
  if p_content_sha256 is distinct from v_sha then
    raise exception 'POSTONA_RESV_CONSENT_REQUIRED' using errcode = 'P0001';
  end if;
  begin
    v_brand := postona_x_resv.single_post_fence(v_user, p_social_account_id);
  exception when sqlstate 'P0001' then
    if sqlerrm = 'POSTONA_RESV_X_ACCOUNT_NOT_VERIFIED'
       and exists (select 1 from public.x_account_refresh_state_v2 r
                   where r.social_account_id=p_social_account_id and r.status='refreshing') then
      raise exception 'POSTONA_RESV_SERVICE_BUSY' using errcode = 'P0001';
    end if;
    raise;
  end;
  -- G3-38: G5 R1 read now; only an allow with a well-formed owner-epoch token is bound (the pre-send check re-checks it with W1).
  select b.owner_epoch, b.lifecycle_version into v_epoch, v_lifecycle from postona_x_resv.g5_r1_bound(v_brand) b;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('postona_x_resv:' || p_social_account_id, 0));
  select b.* into v_batch from postona_x_resv.batches b
   where b.user_id = v_user and b.social_account_id = p_social_account_id and b.client_batch_id = p_client_request_id and b.revision = 1;
  if found then
    select r.* into v_row from postona_x_resv.reservations r where r.batch_id = v_batch.id and r.position = 0 for update;
    if not found or v_row.draft_id !~ '^single:' or v_batch.payload_sha256 is distinct from v_sha then
      raise exception 'POSTONA_RESV_IDEMPOTENCY_CONFLICT' using errcode = 'P0001';
    end if;
    if v_row.status = 'claimed' and v_row.lease_expires_at > pg_catalog.clock_timestamp() then
      reservation_id := v_row.id; state := 'in_progress'; return next; return;
    end if;
    if v_row.status = 'claimed' then  -- its sender's lease ran out: the X outcome is unknown, never re-sent
      update postona_x_resv.reservations r set status = 'uncertain', outcome_code = 'LEASE_EXPIRED', updated_at = pg_catalog.now() where r.id = v_row.id;
      reservation_id := v_row.id; state := 'uncertain'; outcome_code := 'LEASE_EXPIRED'; return next; return;
    end if;
    if v_row.status in ('planned', 'expired') then  -- provably never sent: re-arm for this request
      v_gate := postona_ai.x_access_gate_v2(p_social_account_id);
      if v_gate = 'busy' then raise exception 'POSTONA_RESV_SERVICE_BUSY' using errcode = 'P0001'; end if;
      if v_gate = 'refresh' then raise exception 'POSTONA_RESV_X_REFRESH_REQUIRED' using errcode = 'P0001'; end if;
      update postona_x_resv.reservations r
      set status = 'claimed', lease_token = v_token, claimed_by = 'single_post',
          lease_expires_at = pg_catalog.clock_timestamp() + interval '60 seconds', updated_at = pg_catalog.now()
      where r.id = v_row.id;
      insert into postona_x_resv.single_post_bindings (reservation_id, owner_user_id, brand_id, credential_generation)
      values (v_row.id, v_user, v_brand, postona_x_resv.x_credential_generation(p_social_account_id))
      on conflict on constraint single_post_bindings_pkey do update
        set owner_user_id = excluded.owner_user_id, brand_id = excluded.brand_id, credential_generation = excluded.credential_generation,
            transport = null, after_freeze = null, bound_at = pg_catalog.now(), recorded_at = null;
      insert into postona_x_resv.audit (user_id, batch_id, reservation_id, action, detail)
      values (v_user, v_batch.id, v_row.id, 'single_post_rearm', '{}'::jsonb);
      reservation_id := v_row.id; lease_token := v_token; state := 'claimed'; return next; return;
    end if;
    reservation_id := v_row.id;
    state := case v_row.status when 'published' then 'sent' when 'uncertain' then 'uncertain' else 'failed' end;
    provider_post_id := v_row.provider_post_id; outcome_code := v_row.outcome_code;
    return next; return;
  end if;
  -- Preserve all existing same-request cases above. A fresh request
  -- cannot create a reservation or an audit row when today's quota is full.
  v_gate := postona_ai.x_access_gate_v2(p_social_account_id);
  if v_gate = 'busy' then raise exception 'POSTONA_RESV_SERVICE_BUSY' using errcode = 'P0001'; end if;
  if v_gate = 'refresh' then raise exception 'POSTONA_RESV_X_REFRESH_REQUIRED' using errcode = 'P0001'; end if;
  if postona_ai.x_quota_full_v2(v_user) then
    raise exception 'POSTONA_RESV_X_DAILY_LIMIT' using errcode = 'P0001';
  end if;
  insert into postona_x_resv.batches (id, user_id, brand_id, social_account_id, client_batch_id, revision, mode, origin, time_zone, band, payload_sha256)
  values (v_batch_id, v_user, v_brand, p_social_account_id, p_client_request_id, 1, 'manual_exact', 'user_authored', 'Asia/Tokyo', null, v_sha);
  insert into postona_x_resv.reservations (batch_id, user_id, brand_id, social_account_id, draft_id, position, origin, mode, body, content_sha256,
    scheduled_at, fixed, status, revision, consent_state, consent_sha256, consent_scheduled_at, consent_revision, consent_at, expires_at,
    lease_token, lease_expires_at, claimed_by, bound_owner_epoch, bound_lifecycle_version)
  values (v_batch_id, v_user, v_brand, p_social_account_id, 'single:' || pg_catalog.replace(p_client_request_id::text, '-', ''), 0, 'user_authored',
    'manual_exact', p_text, v_sha, v_now, true, 'claimed', 1, 'confirmed', v_sha, v_now, 1, v_now, v_now,
    v_token, pg_catalog.clock_timestamp() + interval '60 seconds', 'single_post', v_epoch, v_lifecycle)
  returning * into v_row;
  insert into postona_x_resv.single_post_bindings (reservation_id, owner_user_id, brand_id, credential_generation)
  values (v_row.id, v_user, v_brand, postona_x_resv.x_credential_generation(p_social_account_id));
  insert into postona_x_resv.audit (user_id, batch_id, reservation_id, action, detail)
  values (v_user, v_batch_id, v_row.id, 'single_post_begin', '{}'::jsonb);
  reservation_id := v_row.id; lease_token := v_token; state := 'claimed';
  return next;
end $$;
COMMIT;
