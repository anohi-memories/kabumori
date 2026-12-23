"""Prove the readers do not wait on the normal writer locks or block writers."""
import contextlib
import json
from pathlib import Path
import subprocess
import sys
import time

socket,port,logs=sys.argv[1:]
logs=Path(logs)
source=Path(__file__).resolve().parent
repo=Path.home()/'Developer/postona-m4b-db'
sys.path.insert(0,str(repo/'tools/postona-pg17/concurrency'))
from session import Session

u='00000000-0000-4000-8000-000000000081'
session='00000000-0000-4000-8000-000000000082'
xr='00000000-0000-4000-8000-000000001001'
xres='00000000-0000-4000-8000-000000001002'
xa='00000000-0000-4000-8000-000000001005'
op='00000000-0000-4000-8000-000000001007'
brand_sql=f"'u_'||substr(md5('{u}'),1,24)"
claims=json.dumps({'sub':u,'role':'authenticated','session_id':session,'is_anonymous':False})
claim_sql=f"SELECT set_config('request.jwt.claims','{claims}',true);"
view_sql=f"""SELECT jsonb_build_object('overview',postona_ai.ai_overview_v2({brand_sql}),
    'history',postona_ai.ai_posts_v2({brand_sql},now()-interval '1 day',now()+interval '1 day'));"""
save_sql=f"""SELECT postona_ai.generate_save_v2('{u}',{brand_sql},date_trunc('minute',clock_timestamp())+interval '2 minutes',
  jsonb_build_array(jsonb_build_object('provider','x','runId','00000000-0000-4000-8000-000000001011',
    'reservationId','00000000-0000-4000-8000-000000001012','body','Synthetic concurrent save','intentSha256',repeat('a',64))))->>'code';"""
start_sql=f"SELECT postona_ai.start_v2('{xr}','{xa}')->>'code';"
cmd=['/opt/homebrew/opt/postgresql@17/bin/psql','-X','-w','-v','ON_ERROR_STOP=1','-h',socket,'-p',port,'-U','postgres','-d','postgres']
env={'PATH':'/usr/bin:/bin','LC_ALL':'C','PGCONNECT_TIMEOUT':'5'}
with (logs/'fixture.log').open('w') as f:
    subprocess.run(cmd,input=(source/'fixture.sql').read_text()+'\nCOMMIT;\n',text=True,stdout=f,stderr=f,check=True,env=env)

def eq(got,want,label):
    if got!=want: raise AssertionError(f'{label}: {got!r} != {want!r}')
    print('PASS '+label,flush=True)

def bounded(db,sql,label):
    t=time.monotonic()
    result=db.query(sql)
    elapsed=time.monotonic()-t
    if elapsed>1.5: raise AssertionError(f'{label}: took {elapsed:.3f}s')
    print(f'PASS {label} elapsed={elapsed:.3f}s',flush=True)
    return result

def begin_reader(db):
    db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='1s'; SET LOCAL ROLE authenticated;")
    db.query(claim_sql)

def begin_writer(db,role):
    db.query(f"BEGIN; SET LOCAL statement_timeout='1s'; SET LOCAL ROLE {role};")
    if role in ('authenticated','postona_resv_api'):
        db.query(claim_sql)

def getview(db,label):
    v=json.loads(bounded(db,view_sql,label))
    assert v['overview'] is not None and v['history'] is not None
    v['overview'].pop('checkedAt')
    return v

def xstate(v):return v['overview']['providers'][0]['state']
def xquota(v):return v['overview']['xToday']['used']
def xpost(v):
    return next(p['state'] for p in v['history']['posts'] if p['body']=='Synthetic X')

with contextlib.ExitStack() as stack:
    w,r1,r2,o=[stack.enter_context(Session(socket,port,'postgres',logs/(n+'.log'))) for n in ('writer','reader-first','reader-second','observer')]
    x=o.query(f"SELECT id FROM public.social_accounts WHERE brand_id={brand_sql} AND platform='x';")
    def race(label,role,sql,relation,expected,validate):
        # First reader already holds a read-only snapshot; writer must still run.
        begin_reader(r1)
        before=getview(r1,label+' reader first')
        begin_writer(w,role)
        eq(bounded(w,sql,label+' writer not blocked by first reader'),expected,label+' writer result')
        eq(o.query(f"""SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid={w.pid}
          AND relation='{relation}'::regclass AND mode='RowExclusiveLock' AND granted);"""),
           't',label+' writer holds actual uncommitted write lock')
        # Second reader starts after the write, while writer intentionally remains
        # uncommitted. The one-second timeout turns a row-lock wait into failure.
        begin_reader(r2)
        during=getview(r2,label+' second reader not blocked by writer')
        eq(during,before,label+' readers see same committed snapshot')
        eq(o.query(f"""SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid IN ({r1.pid},{r2.pid})
          AND locktype='relation' AND mode IN ('RowShareLock','RowExclusiveLock','ShareRowExclusiveLock','ExclusiveLock','AccessExclusiveLock')
          AND relation IN (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname IN ('postona_ai','postona_x_resv','postona_threads_resv','public','private','auth')));"""),
           'f',label+' readers hold only non-writing relation locks')
        bounded(w,'COMMIT;',label+' commit not blocked by readers')
        eq(getview(r1,label+' prior snapshot remains readable'),before,label+' repeatable read stays coherent')
        r1.query('COMMIT;');r2.query('COMMIT;')
        begin_reader(r1)
        after=getview(r1,label+' fresh snapshot after writer commit')
        r1.query('COMMIT;')
        validate(before,after)

    race('save','postona_ai_daily_runner',save_sql,'postona_ai.runs_v2','ok',
      lambda b,a:eq(len(a['history']['posts']),len(b['history']['posts'])+1,'new saved post visible after commit'))

    # Real M2g lease begin and rotation, with synthetic expiry and token input.
    o.query(f"UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+interval '100 seconds' WHERE social_account_id='{x}';")
    begin_writer(w,'postona_resv_api')
    eq(w.query(f"SELECT postona_ai.x_refresh_request_v2('{x}');"),'requested','refresh request')
    w.query('COMMIT;')
    race('refresh begin','postona_x_refresh_runner',
      f"SELECT code FROM postona_ai.x_refresh_begin_v2('{x}','{op}');",
      'public.x_account_refresh_state_v2','ok',
      lambda b,a:eq(xstate(a),'running','active refresh is temporarily busy, still connected'))
    # Capture only the synthetic lease in memory, do not output it.
    lease=subprocess.check_output(cmd+['-qAt','-c',f"SELECT lease_token FROM postona_ai.x_refresh_ops_v2 WHERE id='{op}';"],text=True,env=env).strip()
    assert len(lease)==36
    race('refresh commit','postona_x_refresh_runner',
      f"SELECT postona_ai.x_refresh_commit_v2('{op}','{lease}','synthetic-rotated-access-0001','synthetic-rotated-refresh-0001',7200);",
      'public.x_account_refresh_state_v2','committed',
      lambda b,a:eq(xstate(a),'running','rotation preserves consent generation'))

    def validate_start(before,after):
        eq(xpost(before),'scheduled','before start')
        eq(xpost(after),'sending','after start')
        eq(xquota(after),xquota(before)+1,'quota visible only after start commits')
    race('start','postona_resv_worker',start_sql,'postona_ai.daily_starts_v2','ok',validate_start)

    # Finish synthetic X send so fixture teardown deletes no claimed/uncertain row.
    begin_writer(w,'postona_resv_worker')
    eq(w.query(f"SELECT code FROM postona_ai.x_credential_for_ai_start_v2('{xres}','{xa}');"),'ok','X issuance')
    eq(w.query(f"SELECT postona_ai.complete_v2('{xres}','{xa}','published','998877',NULL)->>'code';"),'ok','synthetic X completion')
    w.query('COMMIT;')

    def validate_settings(before,after):
        eq(xstate(before),'running','before settings')
        eq(xstate(after),'needs_consent','settings change invalidates consent after commit')
        eq(after['overview']['providers'][0]['settingsVersion'],before['overview']['providers'][0]['settingsVersion']+1,'fresh settings version')
    update=f"""SELECT postona_ai.update_settings_v2({brand_sql},'x','{{"theme":"changed synthetic theme"}}',1)->>'code';"""
    race('settings update','authenticated',update,'postona_ai.settings_v2','ok',validate_settings)
    # Deliberately obstruct just the quota relation with a synthetic DDL-strength
    # lock. This is distinct from the normal writer races above: the quota
    # reader's three-second bound must degrade to null, never a false zero.
    o.query('BEGIN; LOCK TABLE postona_ai.x_daily_quota_v2 IN ACCESS EXCLUSIVE MODE;')
    begin_reader(r1)
    r1.query("SET LOCAL statement_timeout='5s';")
    t=time.monotonic()
    unavailable=json.loads(r1.query(f"SELECT postona_ai.ai_overview_v2({brand_sql});"))
    elapsed=time.monotonic()-t
    assert 2.5<=elapsed<5.0,elapsed
    eq(unavailable['xToday'],None,'quota read lock timeout yields null')
    r1.query('COMMIT;')
    o.query('ROLLBACK;')

    # Dedicated disposable fixture cleanup; no live reservation or retained evidence.
    o.query(f"""DELETE FROM postona_x_resv.reservations WHERE user_id='{u}' AND ai_run_id IS NOT NULL;
      DELETE FROM postona_threads_resv.reservations WHERE user_id='{u}' AND ai_run_id IS NOT NULL;""")
    eq(o.query("SELECT count(*) FROM postona_ai.unconfirmed_posts_v2;"),'0','no evidence discarded in teardown')
