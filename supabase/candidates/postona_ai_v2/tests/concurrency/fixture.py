"""W-IR12 synthetic actors and data for design v2.3."""
import hashlib
import contextlib
import json
import uuid

from acl import lit

WORLD_OWNER = 'kb_postona_rb41_owner'
PERSON = 'h3_m2_person'
API = 'h3_m2_api'
WORKER = 'h3_m2_worker'
DAILY = 'h3_m2_daily'
RECOVERY = 'h3_m2_recovery'
SERVICE = 'h3_m2_service'
ACTORS = {PERSON:'authenticated', API:'postona_resv_api', WORKER:'postona_resv_worker',
          DAILY:'postona_ai_daily_runner', RECOVERY:None, SERVICE:'service_role'}
TERMS = 'a'*64
SETTINGS = json.dumps({'theme':'synthetic theme','tone':'plain'})


def install_actors(db):
    for role, group in ACTORS.items():
        db.query(f'CREATE ROLE {role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;')
        if group:
            db.query(f'GRANT {group} TO {role};')


def cleanup_actors(db):
    for role in reversed(list(ACTORS)):
        db.query(f'DROP ROLE {role};')


def seed_identity(owner, user, session):
    # Same fixture helpers and G5 start RPC as the original IR12 tests.
    brand='u_'+hashlib.md5(user.encode()).hexdigest()[:24]
    x='sa_'+hashlib.md5((brand+':x').encode()).hexdigest()[:24]
    threads='th_'+user.replace('-','')
    prefix='m2_'+user.replace('-','')
    owner.query(f"SELECT public.fixture_user_with_workspace({lit(user)}::uuid,{lit(prefix)});"
                f"SELECT public.fixture_login({lit(user)}::uuid);"
                f"INSERT INTO auth.sessions(id,user_id) VALUES ({lit(session)}::uuid,{lit(user)}::uuid);")
    return brand,x,threads


def claims(user, session):
    return "SET request.jwt.claims = "+lit(json.dumps({
        'sub':user,'role':'authenticated','session_id':session,'is_anonymous':False}))+";"


def seed_providers(owner,user,brand,x,threads):
    owner.query(f"""
UPDATE public.brands SET code_profile_key='social_mobile_user_v1' WHERE id={lit(brand)};
UPDATE public.social_accounts SET connection_status='identity_verified', verified_at=now(),
  last_connection_error_code=NULL,publish_enabled=true WHERE id={lit(x)};
INSERT INTO public.social_accounts(id,brand_id,platform,handle,platform_user_id,publish_enabled,connection_status,verified_at,vault_access_token_secret_id)
VALUES ({lit(threads)},{lit(brand)},'threads','fake-threads',{lit('fake-'+user)},true,'identity_verified',now(),
  vault.create_secret('synthetic-threads-access'));
INSERT INTO public.threads_account_credential_custody(social_account_id,vault_secret_id,expires_at,recorded_by)
SELECT id,vault_access_token_secret_id,now()+interval '50 days',{lit(user)}::uuid
FROM public.social_accounts WHERE id={lit(threads)};
INSERT INTO t_threads.verified VALUES ({lit(threads)});
""")
    return json.loads(owner.query(f"""SELECT jsonb_build_object(
      'x',postona_x_resv.x_credential_generation({lit(x)}),
      'threads',postona_threads_resv.threads_credential_generation({lit(threads)}),
      'x_verified',postona_x_resv.g4_x_account_verified({lit(user)}::uuid,{lit(x)}),
      'threads_verified',postona_threads_resv.g4_threads_account_verified({lit(user)}::uuid,{lit(threads)}));"""))


def reconnect_sql(account):
    # Identity of the test world's actual writer, using columns included in
    # the pinned generation hash. Assert the exact hash changed by readback.
    return f"""WITH changed AS (
      UPDATE public.social_accounts SET updated_at=clock_timestamp()+interval '1 second'
      WHERE id={lit(account)} RETURNING id
    ) SELECT jsonb_build_object('code',CASE WHEN count(*)=1 THEN 'ok' ELSE 'missing' END) FROM changed;"""


def cancel_sql(user,session,reservation,revision):
    # An invoker temp helper translates only the two documented P0001 codes.
    # It calls the real cancellation RPC under the API actor.
    return claims(user,session)+f"""
CREATE OR REPLACE FUNCTION pg_temp.h3_cancel(p_id uuid,p_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE result text;
BEGIN
  SELECT status INTO result FROM postona_x_resv.cancel(p_id,p_revision);
  RETURN jsonb_build_object('code',CASE WHEN result='cancelled' THEN 'ok' ELSE 'unexpected_status' END);
EXCEPTION WHEN SQLSTATE 'P0001' THEN
  IF SQLERRM IN ('POSTONA_RESV_CANCEL_TOO_LATE','POSTONA_RESV_STALE_REVISION','POSTONA_RESV_ALREADY_FINAL') THEN
    RETURN jsonb_build_object('code',SQLERRM);
  END IF;
  RAISE;
END $$;
SELECT pg_temp.h3_cancel({lit(reservation)}::uuid,{revision})::text;
"""


def claim_due_sql(reservation):
    # Bind to the real M2e manual worker entry. Its returned rows count only
    # successful claims; inspect the exact manual reservation separately.
    return f"""SELECT jsonb_build_object('code',CASE
      WHEN count(*)=1 AND bool_and(reservation_id={lit(reservation)}::uuid) THEN 'ok'
      WHEN count(*)=0 THEN 'PLAN_X_DAILY_LIMIT'
      ELSE 'unexpected_claim' END)
      FROM postona_x_resv.claim_due('h3-m2-manual',60,1);"""


def deletion_sql(user):
    return f"SELECT jsonb_build_object('code',public.begin_service_deletion({lit(user)}::uuid,'x_autopost')->>'status');"


@contextlib.contextmanager
def legacy_ai_settings(owner,brand):
    # Exact minimal schema from X001/test_fixture.sql; IR12 does not have
    # this pre-existing content-settings table. Remove the test-only object
    # before the harness checks the world's schema.
    absent=owner.query("SELECT to_regclass('public.social_mobile_content_settings') IS NULL;")=='t'
    if absent:
        owner.query("""CREATE TABLE public.social_mobile_content_settings (
          brand_id text PRIMARY KEY REFERENCES public.brands(id) ON DELETE CASCADE,
          settings jsonb NOT NULL);""")
    try:
        owner.query(f"""INSERT INTO public.social_mobile_content_settings(brand_id,settings)
          VALUES ({lit(brand)},'{{"approvalMode":"auto_post_preference"}}');""")
        yield
    finally:
        if absent:
            owner.query('DROP TABLE public.social_mobile_content_settings;')


def legacy_slot_sql(account):
    return f"""WITH slot AS (
      SELECT (now() AT TIME ZONE 'Asia/Tokyo')::date+60 AS d)
      SELECT reservation_id FROM slot,
        LATERAL postona_x_resv.create_batch({lit(account)},gen_random_uuid(),1,'ai_flexible',
          jsonb_build_object('date_from',d,'date_to',d+2,'window_start','18:00','window_end','22:00'),
          jsonb_build_array(jsonb_build_object('draft_id','h3-legacy-ai',
            'scheduled_at',(d+'19:00'::time) AT TIME ZONE 'Asia/Tokyo')));"""


def change_owner_sql(user,brand,other):
    return f"""SELECT public.fixture_login({lit(other)}::uuid);
      UPDATE public.brand_memberships SET user_id={lit(other)}::uuid
      WHERE brand_id={lit(brand)} AND user_id={lit(user)}::uuid AND role='owner';"""


def protected_call_sql(call):
    # Translate only the specified trigger refusal; unexpected SQL errors
    # propagate to psql and fail the case.
    return f"""
CREATE OR REPLACE FUNCTION pg_temp.h3_protected() RETURNS text LANGUAGE plpgsql SECURITY INVOKER AS $$
BEGIN
  PERFORM {call};
  RETURN 'unexpected_success';
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM='POSTONA_AI_V2_ROW_PROTECTED' THEN
    RETURN SQLERRM;
  END IF;
  RAISE;
END $$;
SELECT pg_temp.h3_protected();
"""


def claim_exclusion_sql(provider,reservation):
    if provider not in ('x','threads'):
        raise ValueError('unsupported provider')
    return f"""
CREATE OR REPLACE FUNCTION pg_temp.h3_exclusion() RETURNS text LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE result bigint;
BEGIN
  SELECT count(*) FILTER (WHERE reservation_id={reservation}) INTO result
    FROM postona_{provider}_resv.claim_due('h3-v23',60,50);
  RETURN result::text;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM='POSTONA_AI_V2_ROW_PROTECTED' THEN
    RETURN SQLERRM;
  END IF;
  RAISE;
END $$;
SELECT pg_temp.h3_exclusion();
"""
