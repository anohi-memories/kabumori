"""Controlled SQL races for M3a. The harness supplies a dedicated Unix socket."""
import contextlib
import json
from pathlib import Path
import subprocess
import sys
import time

socket,port,logs=sys.argv[1:]
logs=Path(logs)
source=Path(__file__).resolve().parent
repo=Path(__file__).resolve().parents[4]
sys.path.insert(0,str(repo/'tools/postona-pg17/concurrency'))
from session import Session,wait_for_lock

u='00000000-0000-4000-8000-000000000081'
xr='00000000-0000-4000-8000-000000001001'
xres='00000000-0000-4000-8000-000000001002'
tr='00000000-0000-4000-8000-000000001003'
tres='00000000-0000-4000-8000-000000001004'
xa='00000000-0000-4000-8000-000000001005'
ta='00000000-0000-4000-8000-000000001006'
erase=f"SELECT public.postona_ai_service_end_erase('{u}')->>'code';"
start_x=f"SELECT postona_ai.start_v2('{xr}','{xa}')->>'code';"
start_t=f"SELECT postona_ai.start_v2('{tr}','{ta}')->>'code';"
save=f"""SELECT postona_ai.generate_save_v2('{u}', 'u_'||substr(md5('{u}'),1,24),
  date_trunc('minute',clock_timestamp())+interval '2 minutes',
  jsonb_build_array(jsonb_build_object('provider','x','runId','00000000-0000-4000-8000-000000001011',
    'reservationId','00000000-0000-4000-8000-000000001012','body','synthetic race','intentSha256',repeat('a',64))))->>'code';"""

def eq(actual,expected,label):
    if actual!=expected:
        raise AssertionError(f'{label}: {actual!r} != {expected!r}')
    print('PASS '+label,flush=True)

def begin(db,role):
    db.query(f'BEGIN; SET LOCAL ROLE {role};')

def timeout_erase(holder,eraser,observer,action,role,label):
    begin(holder,role)
    eq(holder.query(action),'ok',label+' holder')
    begin(eraser,'service_role')
    started=time.monotonic()
    eraser.send(erase)
    wait_for_lock(observer,eraser,holder)
    eq(eraser.receive(),'BUSY',label+' fixed timeout')
    elapsed=time.monotonic()-started
    assert 2.5<=elapsed<6,elapsed
    eq(eraser.query('ROLLBACK;'),'','erase transaction rollback')
    holder.query('ROLLBACK;')

command=['/opt/homebrew/opt/postgresql@17/bin/psql','-X','-w','-v','ON_ERROR_STOP=1','-h',socket,'-p',port,'-U','postgres','-d','postgres']
with (logs/'fixture.log').open('w') as f:
    subprocess.run(command,input=(source/'fixture.sql').read_text()+'\nCOMMIT;\n',text=True,stdout=f,stderr=f,check=True,
                   env={'PATH':'/usr/bin:/bin','LC_ALL':'C','PGCONNECT_TIMEOUT':'5'})

with contextlib.ExitStack() as stack:
    a,b,c,observer=[stack.enter_context(Session(socket,port,'postgres',logs/(n+'.log'))) for n in ('a','b','c','observer')]
    timeout_erase(a,b,observer,start_t,'postona_resv_worker','erase vs start')
    timeout_erase(a,b,observer,save,'postona_ai_daily_runner','erase vs save')

    # Keep a real X start for the later issuance race.
    begin(a,'postona_resv_worker')
    eq(a.query(start_x),'ok','X start committed before deletion')
    a.query('COMMIT;')
    # Real Threads start wins L1; later provider cleanup must keep its claimed row.
    begin(a,'postona_resv_worker')
    eq(a.query(start_t),'ok','Threads start before concurrent cleanup')
    eq(a.query(f"SELECT code FROM postona_ai.threads_credential_for_ai_start_v2('{tres}','{ta}');"),'ok','Threads credential before cleanup')
    begin(b,'service_role')
    b.send(f"SELECT public.begin_service_deletion('{u}','x_autopost')->>'operation_id';")
    wait_for_lock(observer,b,a)
    a.query('COMMIT;')
    op=b.receive()
    assert len(op)==36,op
    lease=b.query(f"SELECT public.claim_service_deletion('{u}','x_autopost','{op}')->>'lease';")
    assert len(lease)==36,lease
    b.query('RESET ROLE; SET LOCAL ROLE kb_postona_rb41_owner;')
    eq(b.query(f"SELECT public.cleanup_threads_provider_footprint('{u}')->>'code';"),'BUSY','Threads cleanup cannot remove claimed reservation')
    b.query('COMMIT;')
    eq(observer.query(f"SELECT status FROM postona_threads_resv.reservations WHERE id='{tres}';"),'claimed','Threads claim survived cleanup')

    # Explicit reservation -> lifecycle vs erase lifecycle -> reservation cycle.
    # A holds the reservation row, B is the real erase RPC. B detects first.
    a.query("SET deadlock_timeout='2s'; BEGIN;")
    a.query(f"SELECT 1 FROM postona_x_resv.reservations WHERE id='{xres}' FOR UPDATE;")
    b.query("SET deadlock_timeout='1s'; BEGIN; SET LOCAL ROLE service_role;")
    b.send(erase)
    wait_for_lock(observer,b,a)
    a.send(f"SELECT (private.account_lifecycle_lock('{u}',false)).user_id IS NOT NULL;")
    wait_for_lock(observer,a,b)
    eq(b.receive(),'BUSY','erase deadlock fixed BUSY')
    b.query('ROLLBACK;')
    eq(a.receive(),'t','other side released after deadlock')
    a.query('ROLLBACK;')
    eq(observer.query(f"SELECT count(*) FROM postona_ai.controls_v2 WHERE user_id='{u}';"),'3','deadlock rolled back STOP deletes')

    # Concurrent credential operation must not leak a token, even while erase waits.
    begin(a,'postona_resv_worker')
    result=a.query(f"SELECT code||':'||(access_token IS NULL)::text FROM postona_ai.x_credential_for_ai_start_v2('{xres}','{xa}');")
    eq(result,'SERVICE_NOT_ACTIVE:true','credential blocked after deletion began')
    begin(b,'service_role')
    b.send(erase)
    wait_for_lock(observer,b,a)
    eq(b.receive(),'BUSY','erase vs credential fixed timeout')
    b.query('ROLLBACK;')
    a.query('COMMIT;')
    eq(observer.query(f"SELECT (credential_issued_at IS NULL)::text FROM postona_ai.daily_starts_v2 WHERE reservation_id='{xres}';"),'true','no X credential issuance')

    # A real completion clears the in-flight fence; use the real Threads cleanup.
    begin(a,'postona_resv_worker')
    eq(a.query(f"SELECT postona_ai.complete_v2('{tres}','{ta}','published','78901',NULL)->>'code';"),'ok','Threads completion after blocked cleanup')
    a.query('COMMIT;')
    begin(b,'kb_postona_rb41_owner')
    eq(b.query(f"SELECT public.cleanup_threads_provider_footprint('{u}')->>'code';"),'LOCAL_REMOVED','Threads cleanup retry')
    b.query('COMMIT;')
    # Synthetic provider cleanup marker for X: the production path was independently
    # exercised in the deletion probe. Only a non-claimed fixture row is removed.
    observer.query(f"DELETE FROM postona_x_resv.reservations WHERE user_id='{u}';")
    begin(a,'service_role')
    eq(a.query(erase),'ok','erase succeeds before competing start and save')
    begin(b,'postona_ai_daily_runner')
    b.send(save)
    wait_for_lock(observer,b,a)
    begin(c,'postona_resv_worker')
    c.send(start_x)
    deadline=time.monotonic()+1.0
    while time.monotonic()<deadline:
        if observer.query(f"SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid={c.pid} AND wait_event_type='Lock' AND ({a.pid}=ANY(pg_blocking_pids(pid)) OR {b.pid}=ANY(pg_blocking_pids(pid))));")=='t':
            break
        time.sleep(.02)
    else:
        raise AssertionError('start was not queued behind erase or the waiting save')
    a.query('COMMIT;')
    eq(b.receive(),'SERVICE_NOT_ACTIVE','save waiting on completed erase cannot create work')
    b.query('COMMIT;')
    result=c.receive()
    assert result in ('RUN_NOT_FOUND','CONSENT_MISSING','CONSENT_REVOKED','STOPPED'),result
    print('PASS start waiting on completed erase: '+result,flush=True)
    c.query('COMMIT;')
    eq(observer.query(f"SELECT postona_ai.service_end_remains_v2('{u}');"),'0','no v2 user data after competing work')
