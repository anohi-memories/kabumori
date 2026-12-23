#!/usr/bin/env python3
"""Verify W-G4 fixture against real pinned G4, without installing M2."""
import json
from pathlib import Path
import sys

from run import Tests, eq, uid
import fixture
import m2f_fixture as g4
from acl import lit

socket,port,logs=sys.argv[1:]
logs=Path(logs)
test=Tests(socket,port,logs)
test.user,test.session_id=uid(),uid()
with test.connection('postgres') as o:
    # The plain world has no M2 roles. Narrowly install only the actor roles
    # needed for the existing legacy interfaces and clean them before down.
    roles={key:fixture.ACTORS[key] for key in (fixture.PERSON,fixture.API,fixture.SERVICE)}
    for role,group in roles.items():
        o.query(f'CREATE ROLE {role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE; GRANT {group} TO {role};')
    try:
        with test.connection(fixture.WORLD_OWNER) as owner:
            test.brand,test.x_account,test.threads_account=g4.seed_identity(owner,test.user,test.session_id)
        with test.connection(fixture.PERSON) as person:
            eq(person.query("SELECT public.start_x_autopost_service()->>'status';"),'active','G5 enroll')
            eq(person.query('SELECT public.postona_x_connect_profile_v1();'),'personal','G4 profile')
        with test.connection(fixture.WORLD_OWNER) as owner:
            generation=g4.seed_providers(owner,test.user,test.session_id,test.brand,test.x_account,test.threads_account)
            eq((generation['x_verified'],generation['threads_verified']),(True,True),'real G4 verdicts')
            eq((len(generation['x']),len(generation['threads'])),(64,64),'real G3 generations')
        with test.connection(fixture.SERVICE) as service:
            eq(service.query(f"SELECT public.postona_x_refresh_precheck_v1({lit(test.x_account)});"),'allow','legacy X 007')
        eq(o.query(f"SELECT publish_enabled FROM public.social_accounts WHERE id={lit(test.threads_account)};"),'f','Threads false')
        eq(o.query("SELECT relrowsecurity FROM pg_class WHERE oid='public.social_accounts'::regclass;"),'t','social_accounts RLS')
        eq(o.query("SELECT count(*) FROM pg_constraint WHERE conrelid='public.social_accounts'::regclass AND conname='social_accounts_meta_publish_disabled' AND convalidated;"),'1','actual Threads constraint')
        request=uid()
        body='synthetic legacy instant'
        with test.connection(fixture.API) as api:
            result=json.loads(api.query(f"SELECT to_jsonb(b) FROM {test.instant_begin(request,body)} b;"))
        eq(result['state'],'claimed','manual claim')
        with test.connection(fixture.SERVICE) as service:
            eq(service.query(f"""SELECT code='VERIFIED' AND access_token={lit(g4.token(test.x_account))}
              FROM public.postona_x_send_credential_for_claim_v1({lit(result['reservation_id'])}::uuid,
               {lit(result['lease_token'])}::uuid,{lit(test.x_account)},{lit(test.session_id)}::uuid);"""),'t','legacy manual X 003')
        with test.connection(fixture.WORLD_OWNER) as owner:
            eq(owner.query("SELECT to_regclass('public.x_account_publish_authority') IS NOT NULL;"),'t','authority fixture')
            eq(owner.query(f"SELECT access_expires_at>now() FROM public.x_account_refresh_state_v2 WHERE social_account_id={lit(test.x_account)};"),'t','expiry fixture')
        with test.connection(fixture.WORLD_OWNER) as owner:
            old=owner.query(f"SELECT postona_x_resv.x_credential_generation({lit(test.x_account)});")
            eq(owner.query(g4.refresh_sql(test.x_account)).splitlines()[-1],'committed','refresh fixture commit')
            eq(owner.query(f"SELECT generation=8 FROM public.x_account_refresh_state_v2 WHERE social_account_id={lit(test.x_account)};"),'t','refresh counter')
            eq(owner.query(f"SELECT postona_x_resv.x_credential_generation({lit(test.x_account)});"),old,'refresh lineage unchanged')
            eq(owner.query(g4.reconnect_sql(test.user,test.brand,test.x_account)).splitlines()[-1],'committed','reconnect fixture commit')
            new=owner.query(f"SELECT postona_x_resv.x_credential_generation({lit(test.x_account)});")
            eq(new!=old and len(new)==64,True,'reconnect generation changed')
            eq(owner.query(f"SELECT public.postona_x_refresh_precheck_v1({lit(test.x_account)});"),'allow','reconnect lineage valid')
            owner.query('SELECT postona_g4_x_oauth.set_x_disconnect_enabled(true);')
        with test.connection(fixture.PERSON) as person:
            eq(person.query('SELECT public.disconnect_social_mobile_x_connection();'),'unconnected','actual disconnect RPC')
        eq(o.query(f"SELECT postona_x_resv.x_credential_generation({lit(test.x_account)}) IS NULL;"),'t','disconnect invalidates generation')
        print('W_G4_FIXTURE_SELFTEST_PASS')
    finally:
        for role in reversed(roles):
            o.query(f'DROP ROLE {role};')
