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

DROP TRIGGER postona_ai_v2_row_guard ON postona_x_resv.reservations;
DROP TRIGGER postona_ai_v2_row_guard ON postona_threads_resv.reservations;
DROP FUNCTION postona_ai.ai_row_guard_v2();
GRANT postona_ai_g3_owner TO CURRENT_USER WITH INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
SET LOCAL ROLE postona_ai_g3_owner;
DROP FUNCTION postona_ai.sweep_v2(timestamptz);
DROP FUNCTION postona_ai.credential_finish_v2(uuid,uuid,text);
DROP FUNCTION postona_ai.credential_begin_v2(uuid,uuid);
DROP FUNCTION postona_ai.x_quota_claim_v2(uuid,uuid,text);
DROP FUNCTION postona_ai.complete_v2(uuid,uuid,text,text,text);
DROP FUNCTION postona_ai.start_v2(uuid,uuid);
DROP FUNCTION postona_ai.insert_reservation_v2(uuid,text,text,text,uuid,uuid,timestamptz,text,bigint);
DROP TABLE postona_ai.x_daily_quota_v2;
DROP TABLE postona_ai.daily_starts_v2;
RESET ROLE;
REVOKE postona_ai_g3_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
-- Refuse rollback while v2 reservation data exists; dropping ai_run_id
-- must never convert generated reservations into ordinary worker targets.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM postona_x_resv.reservations WHERE ai_run_id IS NOT NULL)
    OR EXISTS (SELECT 1 FROM postona_threads_resv.reservations WHERE ai_run_id IS NOT NULL)
    THEN RAISE EXCEPTION 'POSTONA_AI_V2_ROLLBACK_LIVE_ROWS'; END IF;
END $$;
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
      where r.status = 'planned' and r.scheduled_at <= pg_catalog.now() and r.expires_at > pg_catalog.now()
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
    where r.status = 'planned' and r.scheduled_at <= pg_catalog.now() and r.expires_at > pg_catalog.now()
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
    where r.status = 'planned' and r.scheduled_at <= pg_catalog.now()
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
ALTER TABLE postona_threads_resv.reservations DROP COLUMN ai_run_id;
ALTER TABLE postona_x_resv.reservations DROP CONSTRAINT reservations_ai_v2_origin, DROP COLUMN ai_run_id;
COMMIT;
