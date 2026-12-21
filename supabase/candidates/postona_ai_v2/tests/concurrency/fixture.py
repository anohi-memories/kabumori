"""W-IR12 synthetic actors and data for design v2.2, without product substitutes."""
import hashlib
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
