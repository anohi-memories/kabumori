#!/usr/bin/env python3
"""Exercise actual W-IR12 scheduled and immediate manual fixture APIs.

No M2e is installed in this selftest. Quota assertions belong to product cases.
"""
import json
from pathlib import Path
import sys
import uuid

ROOT=Path(__file__).resolve().parent.parents[4]
sys.path.insert(0,str(ROOT/'tools/postona-pg17/concurrency'))
import fixture
from acl import audit, lit
from run import Tests
from v23_cases import eq


def main():
    socket,port,logs=sys.argv[1:]
    t=Tests(socket,port,Path(logs))
    t.user=str(uuid.uuid4())
    t.session_id=str(uuid.uuid4())
    t.writer_role=fixture.WORKER
    with t.connection('postgres') as o:
        result=audit(o,Path(__file__).resolve().parents[1]/'expected-acl-m2e.json')
        eq(result['contract_complete'],False,'incomplete world rejects M2e')
        if not any('x_quota_full_v2' in e for e in result['errors']):
            raise AssertionError('M2e overlay must require x_quota_full_v2')
        for role,group in ((fixture.PERSON,'authenticated'),(fixture.API,'postona_resv_api'),
                           (fixture.WORKER,'postona_resv_worker')):
            o.query(f'CREATE ROLE {role} LOGIN NOSUPERUSER; GRANT {group} TO {role};')
        try:
            with t.connection(fixture.WORLD_OWNER) as owner:
                t.brand,t.x_account,t.threads_account=fixture.seed_identity(owner,t.user,t.session_id)
            with t.connection(fixture.PERSON) as person:
                eq(person.query("SELECT public.start_x_autopost_service()->>'status';"),'active','G5 enrollment')
            with t.connection(fixture.WORLD_OWNER) as owner:
                generations=fixture.seed_providers(owner,t.user,t.brand,t.x_account,t.threads_account)
                eq(generations['x_verified'],True,'verified synthetic X')
            scheduled,lease=t.scheduled_claim(o,verify_quota=False)
            eq(t.run_manual_check(scheduled,lease),'OK','legacy scheduled precheck')
            with t.connection(fixture.WORKER) as worker:
                eq(worker.query(f"SELECT postona_x_resv.finish({lit(scheduled)}::uuid,{lit(lease)}::uuid,'failed_before_send',NULL,'H3_TEST');"),'failed_before_send','legacy finish')
            instant,lease,request,body=t.instant_claim(o,verify_quota=False)
            eq(t.run_manual_check(instant,lease,True),'OK','legacy instant preflight')
            with t.connection(fixture.API) as api:
                replay=json.loads(api.query(f"SELECT to_jsonb(b) FROM {t.instant_begin(request,body)} b;"))
                eq((replay['reservation_id'],replay['state']),(instant,'in_progress'),'legacy request replay')
                result=api.query(f"SELECT postona_x_resv.post_now_record({lit(instant)}::uuid,{lit(lease)}::uuid,'uncertain',NULL,'H3_TEST','simulated');")
                eq(result,'uncertain','legacy simulated record')
            print('M2E_FIXTURE_SELFTEST_PASS (legacy APIs only, candidate not installed)')
        finally:
            o.query(f'DROP ROLE {fixture.WORKER}; DROP ROLE {fixture.API}; DROP ROLE {fixture.PERSON};')


if __name__=='__main__':
    main()
