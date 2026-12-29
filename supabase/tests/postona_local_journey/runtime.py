"""Disposable six-part Supabase stack. Every address below is in one private netns.
All values minted by config.py are deliberately synthetic. Never use a managed URL.
"""
import json
import time
import subprocess
from pathlib import Path
import config as c
import guard
import world as w


def initialize(stack, run):
    env=c.settings()
    # Deliberately rendered only under the private run directory.
    gateway=run/'work/routes.yml'
    gateway.write_text(c.kong())
    stack.add('pg',env['pg'],('postgres','-c','listen_addresses=',
             '-c','unix_socket_directories='+c.PG_SOCKET,
             '-c','shared_preload_libraries=supabase_vault',
             '-c','vault.getkey_script=/tmp/h4-fixture',
             '-c','shared_buffers=64MB','-c','max_connections=65',
             '-c','max_worker_processes=6','-c','log_statement=none'))
    # This stand-alone image does not preload Vault by default. Only the
    # synthetic-key printer is copied into this run's networkless PG.
    fixture=run/'work/h4-fixture'
    if not fixture.exists():
        fixture.write_text("#!/bin/sh\nprintf '%064d\\n' 7\n")
        fixture.chmod(0o755)
    guard.expect(not fixture.is_symlink() and fixture.read_text()=="#!/bin/sh\nprintf '%064d\\n' 7\n",
                 'FIXTURE_SCRIPT_DRIFT')
    stack.mount_copy('pg',fixture,'/tmp/h4-fixture')
    stack.start('pg')
    stack.pg=stack.ids["pg"]
    wait_pg(stack)
    stack.assert_network()
    guard.expect(sql(stack,"SELECT current_setting('listen_addresses')='' AND inet_server_addr() IS NULL;")=='t',
                 'PG_NOT_SOCKET_ONLY')
    stack.result['pg_connection']='unix_only'
    guard.expect(sql(stack,"SELECT 'supabase_vault'=ANY(string_to_array(current_setting('shared_preload_libraries'),','));")=='t',
                 'VAULT_NOT_PRELOADED')
    for key in ('auth','rest','storage','gateway','edge'):
        entry={'edge':('/usr/local/bin/edge-runtime',['start','--main-service','/tmp/h4',
                                                     '--port','9000','--ip','127.0.0.1']),
               'rest':('/bin/postgrest',[])}.get(key)
        stack.add(key,env[key],entry[1] if entry else [],entry[0] if entry else None)
        if key=='gateway':
            stack.mount_copy(key,gateway,'/tmp/routes.yml')
        if key=='edge':
            stack.mount_copy(key,run/'work/offline','/tmp/h4')
        stack.start(key)
        if key=='auth':
            ready(stack,'auth',lambda:probe(stack,9999,'/health'))
        if key=='storage':
            ready(stack,'storage',lambda:probe(stack,5000,'/status'))
    ready(stack,'edge',lambda:probe(stack,8000,'/functions/v1/health'))
    ready(stack,'rest',lambda:probe(stack,8000,'/rest/v1/'))
    stack.assert_network()
    return stack


def wait_pg(stack,seconds=110):
    """Sample the real socket and the postmaster in one connection. No process-name assumption."""
    proof=stack.result['pg_ready']=[]
    start=time.monotonic()
    previous=None
    streak=0
    while time.monotonic()-start < seconds:
        stack.check_pressure()
        row={'elapsed':round(time.monotonic()-start,2)}
        stamp=None
        try:
            row['step']='socket'
            stack.exec('pg','pg_isready','-h',c.PG_SOCKET,'-U','postgres','-d','postgres','-t','2','-q',timeout=5)
            row['step']='start_time'
            value=sql(stack,"SELECT inet_server_addr() IS NULL AND current_setting('listen_addresses')='', extract(epoch FROM pg_postmaster_start_time());",timeout=6)
            if not value.startswith('t|'):
                raise guard.Stop('PG_NOT_SOCKET_ONLY')
            import re
            if not re.fullmatch(r'[0-9]+(?:\.[0-9]+)?',value[2:]):
                raise guard.Stop('INVALID_PG_START_TIME')
            stamp=value[2:]
            row.update(step='stable' if previous==stamp else 'changed' if previous else 'first',epoch=stamp)
        except guard.Stop as exc:
            if not str(exc).startswith(('LOCAL_','PSQL_')):
                raise
            row['reason']=str(exc)
        except subprocess.TimeoutExpired:
            row['reason']='TIMEOUT'
        streak=0 if not stamp else streak+1 if stamp==previous else 1
        previous=stamp
        proof.append(dict(row,consecutive=streak))
        if streak==3:
            return
        time.sleep(2)
    raise guard.Stop('PG_READY_TIMEOUT')


def ready(stack, step, call, seconds=60):
    deadline=time.monotonic()+seconds
    while time.monotonic() < deadline:
        stack.check_pressure()
        try:
            call()
            return
        except guard.Stop as exc:
            if not (str(exc).startswith('LOCAL_CLI_') or str(exc) in ('LOCAL_EXEC_START','LOCAL_CHECK_FAILED')):
                raise
            time.sleep(1)
        except subprocess.TimeoutExpired:
            time.sleep(1)
    raise guard.Stop('READY_'+step.upper())


def probe(stack,port,path):
    guard.expect(port in (5000,8000,9999,9000),'INTERNAL_PORT')
    stack.exec('pg','curl','-q','--noproxy','*','--fail','--connect-timeout','1','--max-time','2',
               '-so','/dev/null','http://127.0.0.1:'+str(port)+path,timeout=6)


def sql(stack, text, admin=False, timeout=90):
    # Never use a host, external DB name, inherited PG variables or a volume.
    guard.expect('pg' in stack.ids,'NO_PG')
    role='supabase_admin' if admin else 'postgres'
    data=text.encode()
    cmd=['psql','-X','-qAt','-U',role,'-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-d','postgres','-f','-']
    return stack.exec('pg',*cmd,data=data,timeout=timeout).decode().strip()


def install(stack):
    import hashlib
    steps=list(w.step_world())
    fingerprint=hashlib.sha256("".join(body for _,body in steps).encode()).hexdigest()
    guard.expect(fingerprint==stack.result['world_sha256'],'SQL_PLAN_DRIFT')
    # Runtime migrations must have finished; fixture stand-ins must stay out.
    stack.assert_network()
    sql(stack,w.BEFORE,admin=True)
    sql(stack,"""CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
    CREATE EXTENSION IF NOT EXISTS supabase_vault WITH SCHEMA vault;
    GRANT USAGE ON SCHEMA vault TO postgres;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA vault TO postgres;
    GRANT SELECT ON vault.decrypted_secrets TO postgres;
    GRANT SELECT,DELETE ON vault.secrets TO postgres;
    GRANT CREATE ON DATABASE postgres TO postgres;
    GRANT USAGE ON SCHEMA auth TO postgres;
    GRANT SELECT ON auth.users,auth.sessions,auth.identities TO postgres;
    GRANT SELECT,DELETE ON storage.objects,storage.buckets TO postgres;""",True)
    # SQL 06 runs as the non-superuser world owner. The raw storage image
    # lacks the CLI's delegation on managed objects. Record the initial ACL
    # and let 06 issue its own grants; no test grants to any candidate role.
    flags=sql(stack,"""SELECT has_schema_privilege('postgres','auth','USAGE WITH GRANT OPTION'),
      has_function_privilege('postgres','auth.uid()','EXECUTE WITH GRANT OPTION');""",True)
    guard.expect(flags in ('t|t','t|f','f|t','f|f'),'UNREADABLE_OWNER_ACL')
    stack.result['disposable_owner_grant_options']=flags
    if flags!='t|t':
        sql(stack,"""GRANT USAGE ON SCHEMA auth TO postgres WITH GRANT OPTION;
                     GRANT EXECUTE ON FUNCTION auth.uid() TO postgres WITH GRANT OPTION;""",True)
    applied=stack.result['schema_groups']=[]
    for label,body in steps:
        stack.result['loading']=label
        sql(stack,body,admin=(label=='W57'))
        applied.append(label)
    guard.expect(sql(stack,"SELECT to_regprocedure('public.postona_ensure_my_personal_workspace()') IS NOT NULL;")=='t',
                 'WORKSPACE_RPC_MISSING')
    guard.expect(sql(stack,"""SELECT bool_and(has_schema_privilege(rolname,'auth','USAGE') AND
      has_function_privilege(rolname,'auth.uid()','EXECUTE')) AND count(*)=2 FROM pg_roles
      WHERE rolname IN ('postona_ai_g5_owner','postona_ai_stop_owner');""",True)=='t','SQL06_AUTH_ACL')
    stack.result['sql06_auth_acl']='VERIFIED'
    guard.expect(sql(stack,"""SELECT has_function_privilege('service_role',
        'public.social_mobile_account_deletion_x_precheck(uuid)','EXECUTE');""")=='t','SAGA_X_PRECHECK_UNAVAILABLE')
    stack.result['x_precheck_installed']=True
    sql(stack,w.AFTER.replace(' LOGIN NOINHERIT;', " LOGIN NOINHERIT PASSWORD '"+c.PASS+"';"))
    sql(stack,"""GRANT SELECT ON public.profiles,public.brands,public.brand_memberships,public.social_accounts TO authenticated;
      GRANT USAGE ON SCHEMA public TO service_role;

      NOTIFY pgrst,'reload schema';""")
    guard.expect(len(applied)==108,'CHANGED_PLAN')
    import checks
    import re
    targets=stack.result['entry_functions']
    guard.expect(checks.BOUND in targets and all(re.fullmatch(r'[a-z][a-z_0-9]*[.][a-z][a-z_0-9]*',t) for t in targets),'SQL_ROUTINES')
    required=','.join("('"+name+"')" for name in targets)
    missing=sql(stack,f"""SELECT c.name FROM (VALUES {required}) AS c(name)
        WHERE NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
          WHERE n.nspname||'.'||p.proname=c.name AND p.prokind='f') ORDER BY c.name;""",admin=True)
    if missing:
        stack.result['missing_functions']=[name for name in missing.splitlines() if name in targets]
        raise guard.Stop('MISSING_ENTRY_FUNCTION')
    stack.result['installed_entry_functions']=len(targets)
    stack.result['loading']='complete'


def request(stack, method, path, body=None, token=None, worker=False):
    """Only H4's private Kong. Do not open a port on the Mac for the headless test."""
    from urllib.parse import urlsplit
    guard.expect(method in ('POST','GET') and path.startswith(('/auth/v1/','/rest/v1/rpc/','/functions/v1/')),
                 'ROUTE')
    url=urlsplit(path)
    guard.expect(not (url.scheme or url.netloc or url.fragment or '..' in path or '\\' in path
                      or any(ord(x)<33 or ord(x)>126 for x in path)), 'BAD_ROUTE')
    raw=json.dumps(body,separators=(',',':')).encode() if body is not None else b''
    opts=['curl','-q','--noproxy','*','--silent','--max-time','55','--max-redirs','0',
          '-X',method,'--write-out','\n%{http_code}','-H','Content-Type: application/json',
          '-H','apikey: '+c.fixture_jwt('anon')]
    if token:
        guard.expect(token.count('.')==2 and all(t not in token for t in ['\r','\n']),'FIXTURE_TOKEN')
        opts+=['-H','Authorization: Bearer '+token]
    if worker:
        opts+=['-H','x-postona-autopilot-worker-secret: '+c.WORKER]
        opts+=['-H','x-postona-worker-secret: '+c.WORKER]
    if body is not None:
        opts+=['--data-binary','@-']
    reply=stack.exec('pg',*opts,c.PRIVATE+path,data=raw,timeout=61)
    bodytext,code=reply.rsplit(b'\n',1)
    guard.expect(len(bodytext)<512000 and (int(code)<300 or int(code)>=400),'REDIRECT')
    return int(code),json.loads(bodytext or b'{}')


def local_auth(stack,label,signup=False):
    guard.expect(label in ('a','b','c','d','e','f'),'SYNTHETIC_PERSON')
    data=dict(email="walker-"+label+"@example.invalid",password=c.PASS+'-'+label)
    if signup:
        code,_=request(stack,'POST','/auth/v1/signup',data)
        guard.expect(code in (200,201),'SIGNUP_'+label.upper())
    code,session=request(stack,'POST','/auth/v1/token?grant_type=password',data)
    guard.expect(code==200 and session['user']['email']==data['email'] and session['access_token'],
                 'SIGNIN_'+label.upper())
    return session['user']['id'],session['access_token']


def enroll(stack,token):
    for fn in ['start_x_autopost_service','postona_ensure_my_personal_workspace']:
        code,value=request(stack,'POST','/rest/v1/rpc/'+fn,{},token)
        if code!=200:
            safe=value.get('code','') if isinstance(value,dict) else ''
            if not guard.re.fullmatch(r'(?:PGRST[0-9]{3}|[0-9A-Z]{5})',str(safe)):
                safe='UNCLASSIFIED'
            raise guard.Stop('ENROLL_HTTP_'+str(code)+'_'+safe)
        expected='active' if fn.startswith('start_') else 'ready'
        guard.expect(value.get('status')==expected,fn.upper())


def diagnose_consent(stack,user,brand,version,terms,settings):
    """Rollback-only reproduction on the same synthetic session. No data in output."""
    import uuid,hashlib
    uid=str(uuid.UUID(user))
    guard.expect(brand=='u_'+hashlib.md5(uid.encode()).hexdigest()[:24] and type(version)==int,'PROBE_SUBJECT')
    digest=hashlib.sha256(terms.encode()).hexdigest()
    payload=json.dumps(dict(theme=settings['theme'],tone=settings['tone'],
        frequency=dict(perDay=settings['perDay']),posting_window=dict(start=settings['start'],end=settings['end'])))
    js=payload.replace("'","''")
    state=sql(stack,fr"""
BEGIN ISOLATION LEVEL READ COMMITTED;
SELECT jsonb_build_object('sub','{uid}','role','authenticated','session_id',id,
 'is_anonymous',false)::text AS claims FROM auth.sessions WHERE user_id='{uid}' ORDER BY created_at DESC LIMIT 1
\gset
SET LOCAL ROLE authenticated;
SET LOCAL statement_timeout='15s';
SET LOCAL request.jwt.claims=:'claims';
SET LOCAL request.jwt.claim.sub='';
DO $$ DECLARE result jsonb; ctx text; tbl text; BEGIN
  result:=postona_ai.update_settings_with_consent_v2('{brand}','x','{js}'::jsonb,{version}::bigint,'{digest}');
  RAISE EXCEPTION 'H4_RESULT' USING ERRCODE='H4001';
EXCEPTION WHEN others THEN
  GET STACKED DIAGNOSTICS ctx=PG_EXCEPTION_CONTEXT,tbl=TABLE_NAME;
  PERFORM set_config('h4.state',json_build_object(
    'state',SQLSTATE,'reply',coalesce(result->>'code',''),'relation',tbl,
    'trace',array(SELECT a[1]||':'||a[2] FROM regexp_matches(ctx,'function ([a-z0-9_.]+)\([^)]*\) line ([0-9]+)','g') a),
    'category',CASE WHEN SQLERRM LIKE 'permission denied%' THEN 'ACL'
        WHEN SQLERRM LIKE '%ambiguous%' THEN 'AMBIGUOUS' WHEN SQLERRM LIKE '%does not exist%' THEN 'MISSING'
        WHEN SQLERRM LIKE '%violates%' THEN 'CONSTRAINT' ELSE 'OTHER' END)::text,true);
END $$;
SELECT current_setting('h4.state');
ROLLBACK;""",admin=True)
    info=json.loads(state)
    stack.result['consent_probe']={
      'sqlstate':info['state'],'class':info['category'],
      'code':info.get('reply') if info.get('reply') in ('ok','INVALID_SETTINGS','NOT_OWNER',
        'SETTINGS_VERSION_MISMATCH','STOPPED','SERVICE_NOT_ACTIVE','ACCOUNT_NOT_CONNECTED') else None,
      'context':[v for v in info.get('trace',[]) if guard.re.fullmatch(r'(?:postona_[a-z0-9_]+|public|private|auth)\.[a-z0-9_]+:[0-9]+',v)][:8]}


BASELINE=('REGISTER_LOGIN_A',
 'ENROLL_A',
 'REGISTER_LOGIN_B',
 'ENROLL_B',
 'TWO_REAL_SESSIONS',
 'LOCAL_PROVIDER',
 'PRODUCT_GATE_CLOSED',
 'OTHER_PERSON_REFUSED',
 'CONSENT_AND_SCHEDULE',
 'WORKER_GENERATE',
 'READ_PERSISTED_POST',
 'STOPPED',
 'WORKER_SEND',
 'ZERO_PUBLISHED',
 'MANUAL_PAIR_AFTER_PAUSE',
 'FRESH_REAUTH',
 'WITHDRAW_VERIFIED',
 'SCOPED_ERASURE',
 'SIGN_IN_AGAIN',
 'B_UNCHANGED')


def verify_baseline(audit):
    guard.expect(tuple(audit)==BASELINE,'BASELINE_SEQUENCE')


def journey(stack):
    from manual import common, name_fixture, run_manual
    from datetime import datetime,timezone,timedelta
    audit=stack.result['assertions']=[]
    def passed(check,name):
        guard.expect(check,name)
        audit.append(name)
    def person(label):
        local_auth(stack,label,True)
        passed(True,'REGISTER_LOGIN_'+label.upper())
        user,token=local_auth(stack,label)
        enroll(stack,token)
        passed(True,'ENROLL_'+label.upper())
        return user,token
    def logged(payload,token):
        return request(stack,'POST','/functions/v1/postona-autopilot-api',payload,token)
    def edge(action,**args):
        status,reply=logged(dict(action=action,brand=brand,**args),auth)
        stack.result.setdefault('app_checks',[]).append({'action':action,'http':status})
        if action=='save_with_consent' and status==503 and reply.get('code')=='STORE_UNAVAILABLE':
            diagnose_consent(stack,a,brand,args['expectedSettingsVersion'],state['terms']['text'],args['settings'])
        guard.expect(status==200 and reply.get('ok') is True,'API_'+action.upper()+'_HTTP_'+str(status))
        return reply
    def worker(name,count):
        code,result=request(stack,'POST','/functions/v1/'+name,{},worker=True)
        stack.result.setdefault('worker_checks',[]).append({k:v for k,v in dict(result,http=code).items()
            if k in ('http','processed','errors','refused','ai','send') and type(v) is int})
        passed(code==200 and result.get('processed')==count and result['errors']==0 and result['send']==0
               and result['refused']==0 and result['ai']==1,'WORKER_'+name.upper())
    def snapshot(uid):
        import uuid
        u=str(uuid.UUID(uid))
        return sql(stack,f"""SELECT jsonb_build_object(
        'auth', (SELECT jsonb_build_array(r.id,r.last_sign_in_at,r.deleted_at) FROM auth.users r WHERE r.id='{u}'),
        'common', (SELECT to_jsonb(r) FROM public.common_accounts r WHERE r.user_id='{u}'),
        'services',(SELECT jsonb_agg(to_jsonb(r) ORDER BY service_key) FROM public.service_entitlements r WHERE user_id='{u}'),
        'brands',(SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) FROM public.brands b
          JOIN public.brand_memberships m ON b.id=m.brand_id WHERE m.user_id='{u}'),
        'plans',(SELECT jsonb_agg(to_jsonb(p)) FROM postona_ai.plans_v2 p WHERE user_id='{u}'),
        'runs',(SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id='{u}'))::text;""",admin=True)
    # Only the synthetic caller is enrolled. No product emails, external SMTP or providers.
    a,auth=person('a')
    b,other=person('b')
    passed(a!=b,'TWO_REAL_SESSIONS')
    previous=snapshot(b)
    brand,seed=w.synthetic_x(a)
    sql(stack,seed,admin=True)
    account=name_fixture(stack,a,brand)
    passed(True,'LOCAL_PROVIDER')
    gates=request(stack,'POST','/functions/v1/gate-control',{},auth)
    passed(gates==(200,{'api':503,'worker':503}),'PRODUCT_GATE_CLOSED')
    code,deny=logged(dict(action='overview',brand=brand),other)
    # Never retain bodies. Distinguish setup/transport failures from an ownership bypass.
    if code!=403 or deny.get('code')!='NOT_OWNER':
        detail=deny.get('code','')
        fields={'http':code,'reason':detail if detail in (
            'NOT_OWNER','ACCOUNT_NOT_ACTIVE','SERVICE_NOT_ACTIVE','AUTH_UNAVAILABLE','AUTH_REQUIRED',
            'INVALID_REQUEST','NOT_CONFIGURED','STORE_UNAVAILABLE','INVALID_ARGUMENT') else 'UNKNOWN'}
        stack.result['ownership_probe']=fields
        if code>=500:
            _,health=request(stack,'POST','/functions/v1/h4-diagnostics',{},other,worker=True)
            fields['health']={key:health.get(key) for key in ['auth','db'] if health.get(key) in (
                'OK','BAD_AUTH','UNREADABLE','NO_SOCKET','NO_DRIVER','DENIED','NO_ROLE','NO_LOGIN',
                'UNSUPPORTED','OTHER','NO_ROUTE','ENV','CONNECTION','NO_ACCESS','DRIVER_CONFIG','SQL')}
        raise guard.Stop('OTHER_PERSON_HTTP_'+str(code))
    passed(True,'OTHER_PERSON_REFUSED')
    manual=run_manual(stack,auth,account)
    state=edge('overview')['overview']
    x=next(p for p in state['providers'] if p['provider']=='x')
    now=datetime.now(timezone(timedelta(hours=9)))
    minute=now.hour*60+now.minute
    guard.expect(minute<=1436,'SLOT_WINDOW')
    fmt=lambda n:f'{n//60:02}:{n%60:02}'
    start=fmt(minute+2)
    edge('save_with_consent',provider='x',settings=dict(theme='架空の朝の散歩',tone='plain',
         perDay=1,start=start,end=fmt(min(1439,minute+32))),
         expectedSettingsVersion=x['settingsVersion'],termsVersion=state['terms']['version'])
    edge('enable',provider='x')
    updated=edge('overview')['overview']
    passed(any(p['provider']=='x' and p['state']=='running' and p['slotTimes']==[start]
               for p in updated['providers']),'CONSENT_AND_SCHEDULE')
    worker('generate',1)
    period={'from':(now-timedelta(hours=1)).isoformat(),'to':(now+timedelta(days=1)).isoformat()}
    records=edge('posts',**period)['posts']
    records=[p for p in records if p.get('body')=='合成の朝の散歩本文']
    passed(len(records)==1 and records[0]['state']=='scheduled' and records[0]['provider']=='x'
           and records[0]['body']=='合成の朝の散歩本文','READ_PERSISTED_POST')
    edge('pause',scope='all')
    passed(edge('overview')['overview']['stopAll'] is True,'STOPPED')
    due=datetime.fromisoformat(records[0]['at'].replace('Z','+00:00'))
    delay=(due-datetime.now(timezone.utc)).total_seconds()
    guard.expect(0<delay<182,'SLOT_ALREADY_ELAPSED')
    # Wait for the real slot, sampling host pressure instead of sleeping through a host overload.
    while delay>0:
        time.sleep(min(8,delay+0.1))
        stack.check_pressure()
        delay=(due-datetime.now(timezone.utc)).total_seconds()
    worker('send',0)
    passed(sql(stack,"SELECT count(*) FROM postona_x_resv.reservations WHERE ai_run_id IS NOT NULL AND status='published';",admin=True)=='0',
           'ZERO_PUBLISHED')
    manual.check_after_pause()
    passed(stack.result['after_pause']==dict(ai_published=0,manual_unchanged=2),'MANUAL_PAIR_AFTER_PAUSE')
    manual.check_quota()
    manual.expire()
    from manual import single,BLOCKED_TEXT
    import uuid
    manual.block(single(account,BLOCKED_TEXT,str(uuid.uuid4())))
    u,session=local_auth(stack,'a')
    passed(u==a,'FRESH_REAUTH')
    withdraw(stack,session)
    passed(True,'WITHDRAW_VERIFIED')
    passed(sql(stack,f"""SELECT NOT EXISTS(SELECT 1 FROM postona_ai.runs_v2 WHERE user_id='{a}')
     AND NOT EXISTS(SELECT 1 FROM public.social_accounts WHERE brand_id='{brand}')
     AND EXISTS(SELECT 1 FROM public.service_entitlements WHERE service_key='x_autopost' AND status='ended' AND user_id='{a}')
     AND EXISTS(SELECT 1 FROM auth.users WHERE id='{a}');""",admin=True)=='t','SCOPED_ERASURE')
    passed(local_auth(stack,'a')[0]==a,'SIGN_IN_AGAIN')
    passed(previous==snapshot(b),'B_UNCHANGED')
    verify_baseline(audit)
    common(stack,a,b)
    passed(previous==snapshot(b),'OTHER_AFTER_COMMON')
    stack.assert_network()
    passed(len(stack.ids)==6,'NO_EXTERNAL_PATH')


def withdraw(stack,session):
    passed=guard.expect
    def deletion(data):
        return request(stack,'POST','/functions/v1/account-delete',data,session)
    status,v=deletion({'action':'preview'})
    passed(status==200 and v.get("ok") is True,'WITHDRAW_PREVIEW')
    payload={'action':'withdraw_postona','confirmation':'END_POSTONA_SERVICE',
             'acknowledged_remote_unverified':[]}
    status,out=deletion(payload)
    if status==409 and out.get('error')=='REMOTE_UNVERIFIED_ACK_REQUIRED':
        guard.expect({j['provider'] for j in out['providers']}=={'threads'},'UNEXPECTED_ACK')
        payload['acknowledged_remote_unverified']=['threads']
        status,out=deletion(payload)
    audit_http,trace=request(stack,'POST','/functions/v1/h4-audit',{},worker=True)
    guard.expect(audit_http==200 and type(trace.get('trace')) is list,'MISSING_TRACE')
    stack.result['local_http']=trace['trace']
    stack.result['synthetic_counts']=trace['counts']
    stack.result['withdrawal']={'status':status,'outcome':out.get('outcome') if out.get('outcome') in
            ('ended','not_registered','already_ended') else None}
    if status!=200:
        from re import findall
        source=w.source('supabase/functions/account-delete/lifecycle_logic.ts').decode()
        known=set(findall(r"'([A-Z][A-Z_]+)'",source))
        stack.result['withdrawal']['error']=out.get('error') if out.get('error') in known else 'OTHER'
        stack.result['withdrawal']['reasons']=[v for v in out.get('reasons',[]) if v in known]
    passed(status==200 and out.get('outcome')=='ended','WITHDRAW_POSTONA')
    passed(trace['counts']['refused']==0 and trace['counts']['send']==0 and trace['counts']['revoke']>=1,
           'SYNTHETIC_REVOKE_ONLY')



class SlotClock:
    # Only counts and clock data leave the DB. Never record account or run ids.
    def __init__(self,stack):
        self.stack=stack
        self.samples=stack.result['clocks']=[]
        self.waits=stack.result['wait_samples']=[]

    def observe(self,tag,due=None,ledger=False):
        stack=self.stack
        stack.power.check()
        stack.check_pressure()
        extra="""
          ,(SELECT count(*) FROM postona_x_resv.reservations WHERE ai_run_id IS NOT NULL
              AND status='planned' AND scheduled_at<=statement_timestamp())
          ,(SELECT count(*) FROM postona_threads_resv.reservations WHERE ai_run_id IS NOT NULL
              AND status='planned' AND scheduled_at<=statement_timestamp())
          ,(SELECT count(*) FROM postona_threads_resv.reservations WHERE ai_run_id IS NULL
              AND status='planned' AND scheduled_at<=statement_timestamp())
          ,(SELECT count(*) FROM postona_ai.due_provider_runs_v2(ARRAY['x','threads']::text[],50))""" if ledger else ''
        start=time.time()
        values=sql(stack,'SELECT extract(epoch FROM clock_timestamp())'+extra+';',admin=True,timeout=12).split('|')
        end=time.time()
        stack.power.elapsed()
        db=float(values[0])
        host=(start+end)/2
        entry=dict(tag=tag,host_epoch=host,db_epoch=db,db_minus_host_s=round(db-host,6),
                   roundtrip_s=round(end-start,6))
        if due is not None:
            entry['db_after_due_s']=round(db-due.timestamp(),6)
        if ledger:
            names=['x_due','threads_due','manual_due','candidates']
            guard.expect(len(values)==len(names)+1,'DUE_COUNT_SHAPE')
            entry.update(zip(names,map(int,values[1:])))
        (self.waits if tag=='wait' else self.samples).append(entry)
        guard.expect(abs(db-host)<=2,'CLOCK_DRIFT')
        guard.expect(0<=end-start<=2,'CLOCK_PROBE_SLOW')
        return db

    def wait_until(self,due):
        # The Mac never authorises a send. Only a fresh DB reading can end the wait.
        target=due.timestamp()+1
        deadline=time.monotonic()+190
        while True:
            self.stack.power.elapsed()
            guard.expect(time.monotonic()<deadline,'SLOT_WAIT_TIMEOUT')
            delta=target-self.observe('wait',due)
            if delta<=0:
                break
            time.sleep(min(1.5,delta))
        guard.expect(self.observe('after_wait',due)>=target,'DB_SLOT_CHANGED')


def ai_journey(stack):
    """Task 30. Independent principals share a real wall-clock slot, never an account or quota."""
    from datetime import datetime, timezone, timedelta
    import hashlib
    import uuid
    from manual import name_fixture
    import re
    report=stack.result
    clock=SlotClock(stack)
    clock.observe('before_start')
    report['assertions']=[]
    problems=report['failed_checks']=[]
    def check(condition,label):
        if condition:
            report['assertions'].append(label)
        else:
            problems.append(label)

    def person(label):
        local_auth(stack,label,True)
        uid,session=local_auth(stack,label)
        enroll(stack,session)
        return uid,session

    def query(statement):
        return sql(stack,statement,admin=True)

    def call(path,data,session=None):
        return request(stack,'POST','/functions/v1/'+path,data,session,worker=session is None)

    def job(name):
        status,answer=call(name,{})
        counts={k:v for k,v in answer.items() if k in ('processed','errors','ai','refused','send') and type(v) is int}
        report.setdefault('workers',[]).append(dict(job=name,http=status,**counts))
        guard.expect(status==200 and counts.get('errors')==0,'WORKER_'+name.upper()+'_'+str(status))
        return counts['processed']

    def api(label,action,**fields):
        _,token,brand=people[label]
        status,reply=call('postona-autopilot-api',dict(action=action,brand=brand,**fields),token)
        event=dict(label=label,action=action,http=status)
        code=reply.get('code')
        if isinstance(code,str) and re.fullmatch('[A-Z0-9_]{2,65}',code):
            event['code']=code
        report.setdefault('api',[]).append(event)
        guard.expect(status==200 and reply.get('ok') is True,'API_'+action.upper()+'_'+str(status))
        return reply

    def read_wire(tag):
        status,reply=call('h4-audit',{})
        counts=reply['wire']
        entries=reply['arrivals']
        report.setdefault('transport',{})[tag]=dict(counts,arrived=len(entries),lost=sum(t['lost'] for t in entries),
            generated=reply['counts']['ai'],refused=reply['counts']['refused'])
        guard.expect(status==200 and counts['rejected']==reply['counts']['refused']==0,'UNEXPECTED_TRANSPORT')
        return counts,entries

    def snapshot(uid):
        import uuid
        u=str(uuid.UUID(uid))
        return sql(stack,f"""SELECT jsonb_build_object(
        'auth', (SELECT jsonb_build_array(r.id,r.last_sign_in_at,r.deleted_at) FROM auth.users r WHERE r.id='{u}'),
        'common', (SELECT to_jsonb(r) FROM public.common_accounts r WHERE r.user_id='{u}'),
        'services',(SELECT jsonb_agg(to_jsonb(r) ORDER BY service_key) FROM public.service_entitlements r WHERE user_id='{u}'),
        'brands',(SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) FROM public.brands b
          JOIN public.brand_memberships m ON b.id=m.brand_id WHERE m.user_id='{u}'),
        'plans',(SELECT jsonb_agg(to_jsonb(p)) FROM postona_ai.plans_v2 p WHERE user_id='{u}'),
        'runs',(SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id='{u}'))::text;""",admin=True)
    def quota():
        return [int(query(f"""SELECT count(*) FROM postona_ai.x_daily_quota_v2
             WHERE user_id='{people[k][0]}' AND released_at IS NULL
               AND jst_date=(clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date;""")) for k in themes]

    def records(label):
        return api(label,'posts',**period)['posts']

    def erase(label):
        uid,_,brand=people[label]
        fresh,token=local_auth(stack,label)
        check(uid==fresh,'FRESH_'+label.upper())
        withdraw(stack,token)
        report.setdefault('service_end',{})[label]=report['withdrawal'].copy()
        check(query(f"""SELECT NOT EXISTS(SELECT FROM postona_ai.runs_v2 WHERE user_id='{uid}')
          AND NOT EXISTS(SELECT FROM postona_x_resv.reservations WHERE user_id='{uid}')
          AND NOT EXISTS(SELECT FROM postona_threads_resv.reservations WHERE user_id='{uid}')
          AND NOT EXISTS(SELECT FROM postona_ai.daily_starts_v2 WHERE user_id='{uid}')
          AND NOT EXISTS(SELECT FROM postona_ai.x_daily_quota_v2 WHERE user_id='{uid}')
          AND NOT EXISTS(SELECT FROM public.social_accounts WHERE brand_id='{brand}')
          AND EXISTS(SELECT FROM public.service_entitlements WHERE user_id='{uid}' AND service_key='x_autopost' AND status='ended')
          AND EXISTS(SELECT FROM auth.users WHERE id='{uid}');""")=='t','ERASED_'+label.upper())

    themes={'a':'春の朝の湖畔','c':'夏の夕方の返信切断','d':'秋の公園で休憩'}
    observer,_=person('b')
    baseline=snapshot(observer)
    people={}
    for label in [*themes,'e']:
        uid,token=person(label)
        brand,seed=w.synthetic_x(uid,label)
        sql(stack,seed,admin=True)
        name_fixture(stack,uid,brand)
        people[label]=(uid,token,brand)
        stack.check_pressure()
    check(len({observer,*(uid for uid,_,_ in people.values())})==5,'DISTINCT_PRINCIPALS')
    check(call('gate-control',{},people['a'][1])==(200,{'api':503,'worker':503}),'DEFAULT_GATES_CLOSED')
    now=datetime.now(timezone(timedelta(hours=9)))
    due=(now+timedelta(minutes=3)).replace(second=0,microsecond=0)
    guard.expect(due.date()==now.date(),'JST_WINDOW')
    slot=due.strftime('%H:%M')
    period={'from':(now-timedelta(hours=1)).isoformat(),'to':(now+timedelta(days=1)).isoformat()}
    report['slot_jst']=due.isoformat()
    def consent_pair(label,theme,slot):
        for provider in ['x','threads']:
            overview=api(label,'overview')['overview']
            target=next(p for p in overview['providers'] if p['provider']==provider)
            report.setdefault('initial_states',[]).append([label,provider,target['state']])
            api(label,'save_with_consent',provider=provider,
                settings=dict(theme=theme,tone='plain',perDay=1,start=slot,end=slot),
                expectedSettingsVersion=target['settingsVersion'],termsVersion=overview['terms']['version'])
            api(label,'enable',provider=provider)
        check(all(p['state']=='running' and p['slotTimes']==[slot] for p in api(label,'overview')['overview']['providers']),
              'CONSENT_'+label.upper())

    for label,theme in themes.items():
        consent_pair(label,theme,slot)

    # Separate account: a planned manual item must not occupy an AI slot.
    uid,token,_=people['e']
    text='試験専用の手動予約です。'
    data=dict(socialAccountId='th_'+uid.replace('-',''),clientRequestId=str(uuid.uuid4()),text=text,
        contentSha256=hashlib.sha256(text.encode()).hexdigest(),scheduledAt=due.astimezone(timezone.utc).isoformat().replace('+00:00','Z'))
    manual=report['manual_threads']={'calls':[]}
    def booking(action,fields):
        status,reply=call('postona-threads-reservations',dict(action=action,payload=fields),token)
        code=reply.get('code','')
        manual['calls'].append(dict(action=action,http=status,
            code=code if isinstance(code,str) and re.fullmatch('[A-Z0-9_]{2,70}',code) else 'NONE'))
        return reply if status==200 and reply.get('ok') is True else {}

    reference=dict(socialAccountId=data['socialAccountId'],clientRequestId=data['clientRequestId'])
    def receipt_valid():
        # The fixed Threads store exposes a per-request receipt. Also enumerate
        # this owner's scheduled manual rows without returning text or ids.
        receipt=booking('receipt',reference).get('receipt',{})
        return receipt.get('reservationId')==rid and receipt.get('state')=='pending'

    def manual_rows():
        return query(f"""SELECT count(*),bool_and(r.id='{rid}' AND r.status='planned'
          AND r.body='{text}' AND r.scheduled_at='{data["scheduledAt"]}'::timestamptz
          AND r.lease_token IS NULL AND r.provider_post_id IS NULL AND NOT a.publish_enabled)
          FROM postona_threads_resv.reservations r JOIN public.social_accounts a ON a.id=r.social_account_id
          WHERE r.user_id='{uid}' AND r.ai_run_id IS NULL AND r.social_account_id='{reference["socialAccountId"]}';""")

    manual['publish_off']=query(f"SELECT publish_enabled IS FALSE FROM public.social_accounts WHERE id='{reference['socialAccountId']}' AND platform='threads';")=='t'
    created=booking('create',data).get('reservation',{})
    rid=created.get('reservationId','')
    booked=created.get('created') is True and created.get('status')=='planned' and bool(re.fullmatch('[a-f0-9-]{36}',rid)) and str(uuid.UUID(rid))==rid
    manual['created']=booked
    manual['receipt_before_send']=booked and receipt_valid()
    manual['row_before_send']=booked and manual_rows()=='1|t'
    manual['listed']=manual['receipt_before_send'] and manual['row_before_send']
    report['B3']='PENDING' if manual['listed'] else 'FAIL'

    def finish_manual():
        if not booked:
            return
        manual['receipt_after_send']=receipt_valid()
        manual['row_after_send']=manual_rows()=='1|t'
        manual['time_reached']=query(f"SELECT scheduled_at<=clock_timestamp() FROM postona_threads_resv.reservations WHERE id='{rid}';")=='t'
        manual['due_untouched']=all(manual[k] for k in ('receipt_after_send','row_after_send','time_reached'))
        cancelled=booking('cancel',dict(reservationId=rid)).get('reservation',{})
        after=booking('receipt',reference).get('receipt',{})
        manual['cancelled']=cancelled.get('status')=='cancelled' and cancelled.get('reservationId')==rid and after.get('reservationId')==rid and after.get('state')=='cancelled'
        manual['still_off']=query(f"SELECT NOT publish_enabled FROM public.social_accounts WHERE id='{reference['socialAccountId']}';")=='t'
        report['B3']='PASS' if all(manual[k] for k in ('publish_off','listed','due_untouched','cancelled','still_off')) else 'FAIL'

    report['quota']={'initial':quota()}
    generated=job('generate')
    report['generation_states']=query("SELECT coalesce(string_agg(state||':'||n,','),'none') FROM (SELECT state,count(*) n FROM postona_ai.generation_claims_v2 GROUP BY state) t;")
    guard.expect(generated==3 and job('generate')==0,'THREE_SINGLE_CLAIMS_NO_REPEAT')
    saved={}
    for label in themes:
        rows=records(label)
        report.setdefault('schedule',{})[label]=[[r['provider'],r['state']] for r in rows]
        check(len(rows)==2 and {r['provider'] for r in rows}=={'x','threads'},'SCHEDULE_PAIR_'+label.upper())
        for row in rows:
            check(row['state']=='scheduled' and row.get('body') and datetime.fromisoformat(row['at'].replace('Z','+00:00'))==due,
                  'SAVED_AT_REAL_SLOT_'+label.upper())
            saved[label,row['provider']]=row['body']
    guard.expect(len(set(saved.values()))==6,'UNIQUE_TEXT_WITNESSES')
    api('d','pause',scope='x')
    stopped=api('d','overview')['overview']
    check(not stopped['stopAll'] and {p['provider'] for p in stopped['providers'] if p['stopped']}=={'x'},'X_ONLY_PAUSED')
    report['quota']['scheduled']=quota()
    clock.observe('before_wait',due)
    guard.expect(job('send')==0 and not read_wire('early')[1],'NOT_EARLY')
    clock.wait_until(due)
    clock.observe('pre_send',due,ledger=True)
    processed=job('send')
    counts,arrivals=read_wire('due')
    report['quota']['after']=quota()
    clock.observe('pre_repeat',due,ledger=True)
    again=job('send')
    later=read_wire('repeat')
    report['quota']['repeat']=quota()
    check(again==0 and later==(counts,arrivals),'ZERO_REDELIVERY')
    report['history']={}
    for label in themes:
        rows=records(label)
        report['history'][label]=[[r['provider'],r['state'],r.get('reason')] for r in rows]
    starts=query("SELECT string_agg(provider||':'||outcome,',' ORDER BY provider,outcome) FROM postona_ai.daily_starts_v2;")
    report['starts']=starts
    report['db_status']={p:query(f"SELECT string_agg(status||':'||coalesce(outcome_code,'ok'),',' ORDER BY status) FROM postona_{p}_resv.reservations;") for p in ('x','threads')}
    finish_manual()
    report['arrival_checks']={}
    for (label,provider),body in saved.items():
        matches=[r for r in arrivals if r['provider']==provider and r['body']==body]
        report['arrival_checks'][label+'_'+provider]=dict(matches=len(matches),
          at_or_after=all(r['at']>=due.timestamp()*1000 for r in matches),lost=sum(r['lost'] for r in matches))
    check(len(arrivals)==5 and counts==dict(x=2,create=3,status=3,publish=3,read=2,rejected=0),'PROVIDER_COUNTS')
    check(processed in (5,6),'SEND_LEDGER_COUNT')
    for key,item in report['arrival_checks'].items():
        check(item==dict(matches=int(key!='d_x'),at_or_after=True,lost=int(key.startswith('c_'))),'DELIVERY_'+key.upper())
    for label in themes:
        states={p:s for p,s,_ in report['history'][label]}
        for provider in ['x','threads']:
            if label=='d' and provider=='x':
                continue
            check(states.get(provider)==('checking' if label=='c' else 'posted'),'HISTORY_'+label.upper()+'_'+provider.upper())
    check(report['quota']['initial']==[0,0,0] and report['quota']['after']==report['quota']['repeat']==[1,1,0],
          'ONLY_X_COUNTS_UNKNOWN_RETAINED')
    check(query("""SELECT count(*)=2 AND bool_and(q.origin='ai_generated' AND q.released_at IS NULL)
        FROM postona_ai.x_daily_quota_v2 q JOIN postona_x_resv.reservations r ON r.id=q.reservation_id
        WHERE r.status IN ('published','uncertain');""")=='t','QUOTA_TIED_TO_X')
    check(query("""SELECT count(*) FROM postona_ai.unconfirmed_posts_v2;""")=='0','NO_PRIOR_EVIDENCE')
    ids=query("""SELECT string_agg(id::text,',' ORDER BY id) FROM
      (SELECT id FROM postona_x_resv.reservations WHERE status='uncertain'
       UNION ALL SELECT id FROM postona_threads_resv.reservations WHERE status='uncertain') r;""").split(',')
    check(len(ids)==2 and len(set(ids))==2 and all(str(uuid.UUID(v))==v for v in ids),'UNCERTAIN_PAIR')
    # Both provider orders run on independent people, with no clock edits.
    def split_trial(label,theme,first,second):
        now=datetime.now(timezone(timedelta(hours=9)))
        at=(now+timedelta(minutes=2)).replace(second=0,microsecond=0)
        guard.expect(at.date()==now.date(),'JST_WINDOW')
        consent_pair(label,theme,at.strftime('%H:%M'))
        trace=report.setdefault('single_provider',{})[first+'_then_'+second]={}
        trace['slot_jst']=at.isoformat()
        guard.expect(job('generate')==1 and job('generate')==0,'SINGLE_CLAIM_'+label.upper())
        rows=records(label)
        bodies={row['provider']:row.get('body') for row in rows}
        guard.expect(len(rows)==2 and set(bodies)=={'x','threads'} and all(bodies.values())
            and all(row['state']=='scheduled' and datetime.fromisoformat(row['at'].replace('Z','+00:00'))==at for row in rows),
            'SPLIT_SCHEDULE_'+label.upper())
        user=str(uuid.UUID(people[label][0]))
        def proof(provider):
            # No texts, account ids, lease values or credentials in the log.
            return json.loads(query(f"""SELECT json_build_object(
                'rows',count(*),'planned',count(*) FILTER(WHERE r.status='planned'),
                'due',count(*) FILTER(WHERE r.scheduled_at<=statement_timestamp()),
                'failure',count(*) FILTER(WHERE r.outcome_code IS NOT NULL),
                'published',count(*) FILTER(WHERE r.status='published'),
                'starts',count(d.reservation_id),'credential',count(d.credential_issued_at),
                'same_version',min(r.xmin::text))
              FROM postona_{provider}_resv.reservations r LEFT JOIN postona_ai.daily_starts_v2 d
                ON d.reservation_id=r.id AND d.provider='{provider}'
              WHERE r.user_id='{user}' AND r.ai_run_id IS NOT NULL;"""))
        def delivered(entries):
            return [item['provider'] for item in entries
                    if item['body']==bodies[item['provider']] and not item['lost']
                    and item['at']>=at.timestamp()*1000]

        _,before=read_wire(label+'_initial')
        clock.observe(label+'_before_wait',at)
        clock.wait_until(at)
        trace['closed_before']=proof(second)
        clock.observe(label+'_first',at,ledger=True)
        trace['first']=job('send-'+first)
        _,first_rows=read_wire(label+'_first')
        trace['closed_after']=proof(second)
        trace['first_arrivals']=delivered(first_rows[len(before):])
        pending=trace['closed_after']
        trace['unchanged']=pending==trace['closed_before']
        check(trace['first']==1 and trace['first_arrivals']==[first] and len(first_rows)==len(before)+1,
              'ONLY_'+first.upper())
        check(trace['unchanged'] and pending['rows']==pending['planned']==pending['due']==1
              and pending['starts']==pending['credential']==pending['failure']==pending['published']==0,
              'UNTOUCHED_'+second.upper())
        clock.observe(label+'_second',at,ledger=True)
        trace['second']=job('send-'+second)
        _,final=read_wire(label+'_second')
        trace['second_arrivals']=delivered(final[len(first_rows):])
        check(trace['second']==1 and trace['second_arrivals']==[second] and len(final)==len(first_rows)+1,
              'NEXT_'+second.upper())
        check(all(proof(provider)['published']==1 for provider in (first,second)),'BOTH_PUBLISHED_'+label.upper())

    # E's manual Threads row has already been cancelled. Give it an independent AI slot.
    label='f'
    uid,token=person(label)
    brand,seed=w.synthetic_x(uid,label)
    sql(stack,seed,admin=True)
    name_fixture(stack,uid,brand)
    people[label]=(uid,token,brand)
    stack.check_pressure()
    guard.expect(len({observer,*(uid for uid,_,_ in people.values())})==6,'SPLIT_PRINCIPALS')
    split_trial('e','冬の海岸に届く朝の光','x','threads')
    split_trial('f','森で聴く小鳥の歌','threads','x')
    clock.observe('before_final_repeat',ledger=True)
    final_count=job('send')
    counts,arrivals=read_wire('final')
    check(final_count==0 and len(arrivals)==9 and counts==dict(x=4,create=5,status=5,publish=5,read=4,rejected=0),
          'BOTH_ORDERS_NO_REDELIVERY')
    report['split_cases']='PASS' if not problems else 'CHECK_FAILURES'

    for label in people:
        try:
            erase(label)
        except guard.Stop as exc:
            if str(exc) not in ('WITHDRAW_POSTONA','SYNTHETIC_REVOKE_ONLY','UNEXPECTED_ACK','WITHDRAW_PREVIEW'):
                raise
            report.setdefault('service_end',{})[label]=dict(reason=str(exc))
            problems.append('WITHDRAW_'+label.upper())
        check(snapshot(observer)==baseline,'OBSERVER_STABLE_'+label.upper())
    if len(ids)==2 and all(str(uuid.UUID(i))==i for i in ids):
        check(query(f"""SELECT count(*)=2 AND count(distinct provider)=2 AND
             bool_and(origin='ai' AND reservation_id IN ('{ids[0]}','{ids[1]}') AND expires_at>now()
                  AND subject_sha256=public.social_mobile_account_deletion_subject('{people["c"][0]}'))
             FROM postona_ai.unconfirmed_posts_v2;""")=='t','ONLY_UNKNOWN_EVIDENCE')
    else:
        report['evidence']='PAIR_MISSING'
    check(read_wire('end')==(counts,arrivals),'NO_LATE_SEND')
    # B2/B3: reuse the observer only after the B1 stability checks.
    guard.expect(not problems,'B1_FAILURES')
    report['B1']='PASS'
    from manual import immediate_pair
    user,session=local_auth(stack,'b')
    guard.expect(user==observer,'IMMEDIATE_SUBJECT')
    immediate_pair(stack,user,session,check)
    stack.assert_network()
    check(len(stack.ids)==6,'NO_EXTERNAL_PATH')
    report['stage2']='REQUIRES_STAGE1_PASS'
    check(report['B3']=='PASS','MANUAL_THREADS_INDEPENDENT')
    guard.expect(not problems,'CASE_FAILURES')
    report['application']='PASS'
