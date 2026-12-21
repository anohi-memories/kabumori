#!/usr/bin/env python3
"""Check real IR12 fixture identities, G5 enrollment, generation and reconnect."""
import json
from pathlib import Path
import sys
import uuid

from fixture import WORLD_OWNER, PERSON, API, SERVICE, claims, seed_identity, seed_providers, reconnect_sql

ROOT=Path(__file__).resolve().parent.parents[4]
sys.path.insert(0,str(ROOT/'tools/postona-pg17/concurrency'))
from session import Session
from acl import lit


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
            # Probe the genuine deletion completion chain, without inventing
            # a provider cleanup result or calling any remote cleanup.
            with connect(SERVICE) as service:
                begun=json.loads(service.query(f"SELECT public.begin_service_deletion({lit(user)}::uuid,'x_autopost');"))
                require(begun['status']=='started','begin service deletion')
                operation=lit(begun['operation_id'])+'::uuid'
                claimed=json.loads(service.query(f"SELECT public.claim_service_deletion({lit(user)}::uuid,'x_autopost',{operation});"))
                require(claimed['status']=='acquired','claim service deletion')
                lease=lit(claimed['lease'])+'::uuid'
                finished=json.loads(service.query(f"SELECT public.finish_owned_service_deletion({lit(user)}::uuid,'x_autopost',{operation},{lease});"))
                require(finished.get('status')=='not_ready' and finished.get('reason')=='PROVIDER_RESULTS_UNSETTLED','finish refuses without provider cleanup')
                print('WORLD_DELETION_FINISH_NOT_READY_PROVIDER_RESULTS_UNSETTLED')
        finally:
            db.query(f'DROP ROLE {SERVICE}; DROP ROLE {API}; DROP ROLE {PERSON};')
    print('WORLD_FIXTURE_SELFTEST_PASS')


if __name__=='__main__':
    main()
