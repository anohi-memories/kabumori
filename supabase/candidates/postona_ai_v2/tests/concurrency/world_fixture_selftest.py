#!/usr/bin/env python3
"""Check real IR12 fixture identities, G5 enrollment, generation and reconnect."""
import json
from pathlib import Path
import sys
import uuid

from fixture import WORLD_OWNER, PERSON, API, SERVICE, claims, seed_identity, seed_providers, reconnect_sql, legacy_ai_settings, legacy_slot_sql, change_owner_sql, deletion_sql

ROOT=Path(__file__).resolve().parent.parents[4]
sys.path.insert(0,str(ROOT/'tools/postona-pg17/concurrency'))
from session import Session
from acl import lit, audit
from v23_cases import V23Cases


def require(ok,message):
    if not ok:
        raise AssertionError(message)


def main():
    socket,port,logdir=sys.argv[1:]
    logs=Path(logdir)
    user,session=[str(uuid.uuid4()) for _ in range(2)]
    def connect(role):
        return Session(socket,port,role,logs/('world-fixture-'+role+'.log'))
    with connect('postgres') as db:
        # A deliberately incomplete world must never produce an approved
        # contract_complete. Exercise the actual catalog oracle, not a mock.
        missing=audit(db)
        require(not missing['ok'] and not missing['contract_complete'],'missing M2 contract refused')
        print('WORLD_V23_INCOMPLETE_ACL_REJECTED')
        # Verify the source double/restore machinery with a disposable,
        # synthetic stand-in inside one transaction. This does not test
        # the real M2 implementation.
        db.query("""BEGIN;
          CREATE ROLE postona_ai_g4_owner NOLOGIN NOINHERIT;
          CREATE SCHEMA postona_ai AUTHORIZATION postona_ai_g4_owner;
          SET ROLE postona_ai_g4_owner;
          CREATE FUNCTION postona_ai.g4_send_credential_source_v2(p_user uuid,p_provider text,p_social_account_id text)
          RETURNS TABLE(code text,access_token text,refresh_generation bigint)
          LANGUAGE sql SECURITY DEFINER SET search_path='' SET lock_timeout='3s'
          AS $$ SELECT 'CREDENTIAL_SOURCE_NOT_READY'::text,NULL::text,NULL::bigint $$;
          REVOKE ALL ON FUNCTION postona_ai.g4_send_credential_source_v2(uuid,text,text) FROM PUBLIC;
          RESET ROLE;""")
        try:
            with V23Cases().credential_double(db):
                result=db.query("""SET ROLE postona_ai_g4_owner;
                    SELECT code||':'||(access_token='synthetic-h3-test-only-access')::text
                    FROM postona_ai.g4_send_credential_source_v2('00000000-0000-4000-8000-000000000001','x','synthetic');
                    RESET ROLE;""")
                require(result=='ok:true','synthetic source double')
            print('WORLD_V23_CREDENTIAL_DOUBLE_RESTORE_PASS')
        finally:
            db.query('ROLLBACK;')
        db.query(f'CREATE ROLE {PERSON} LOGIN NOSUPERUSER; GRANT authenticated TO {PERSON};')
        db.query(f'CREATE ROLE {API} LOGIN NOSUPERUSER; GRANT postona_resv_api TO {API};')
        db.query(f'CREATE ROLE {SERVICE} LOGIN NOSUPERUSER; GRANT service_role TO {SERVICE};')
        try:
            with connect(WORLD_OWNER) as owner:
                brand,x,threads=seed_identity(owner,user,session)
            with connect(PERSON) as person:
                person.query(claims(user,session))
                require(person.query("SELECT public.start_x_autopost_service()->>'status';")=='active','start service')
            with connect(WORLD_OWNER) as owner:
                old=seed_providers(owner,user,brand,x,threads)
                require(old['x_verified'] and old['threads_verified'],'provider fixture not verified')
                require(all(len(old[p])==64 for p in ('x','threads')),'generation format')
                require(json.loads(owner.query(reconnect_sql(x)))['code']=='ok','reconnect')
                new=owner.query(f'SELECT postona_x_resv.x_credential_generation({lit(x)});')
                require(old['x']!=new and len(new)==64,'generation must change')
            # Real G3 caller uses the API actor and JWT/session claims.
            with connect(API) as api:
                api.query(claims(user,session))
                require(api.query(f'SELECT count(*) FROM postona_x_resv.list_reservations({lit(x)});')=='0','API identity / empty owned list')
                with connect(WORLD_OWNER) as owner, legacy_ai_settings(owner,brand):
                    legacy=api.query(legacy_slot_sql(x))
                    require(db.query(f"""SELECT origin='ai_generated' AND body IS NULL FROM postona_x_resv.reservations
                       WHERE id={lit(legacy)}::uuid;""")=='t','legacy bodyless slot')
            # Probe the genuine deletion completion chain, without inventing
            # a provider cleanup result or calling any remote cleanup.
            with connect(SERVICE) as service:
                require(json.loads(service.query(deletion_sql(user)))['code']=='started','deletion actor returns started')
                begun=json.loads(service.query(f"SELECT public.begin_service_deletion({lit(user)}::uuid,'x_autopost');"))
                require(begun['status']=='in_progress','repeat deletion is in progress')
                operation=lit(begun['operation_id'])+'::uuid'
                claimed=json.loads(service.query(f"SELECT public.claim_service_deletion({lit(user)}::uuid,'x_autopost',{operation});"))
                require(claimed['status']=='acquired','claim service deletion')
                lease=lit(claimed['lease'])+'::uuid'
                finished=json.loads(service.query(f"SELECT public.finish_owned_service_deletion({lit(user)}::uuid,'x_autopost',{operation},{lease});"))
                require(finished.get('status')=='not_ready' and finished.get('reason')=='PROVIDER_RESULTS_UNSETTLED','finish refuses without provider cleanup')
                print('WORLD_DELETION_FINISH_NOT_READY_PROVIDER_RESULTS_UNSETTLED')
            with connect(WORLD_OWNER) as owner:
                other=str(uuid.uuid4())
                owner.query(change_owner_sql(user,brand,other))
                require(owner.query(f"SELECT private.account_lifecycle_brand_owner({lit(brand)})::text;")==other,'owner change')
            print('WORLD_V23_LEGACY_SLOT_AND_OWNER_CHANGE_PASS')
        finally:
            db.query(f'DROP ROLE {SERVICE}; DROP ROLE {API}; DROP ROLE {PERSON};')
    print('WORLD_FIXTURE_SELFTEST_PASS')


if __name__=='__main__':
    main()
