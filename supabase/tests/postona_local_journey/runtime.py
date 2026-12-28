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
    ready(stack,'psql-ready',lambda:stack.exec('pg','pg_isready','-U','postgres','-q'),110)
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


def ready(stack, step, call, seconds=60):
    deadline=time.monotonic()+seconds
    while time.monotonic() < deadline:
        stack.check_pressure()
        try:
            call()
            return
        except guard.Stop as exc:
            if not str(exc).startswith('LOCAL_CLI_'):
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
    for label,body in w.step_world():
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
    guard.expect(len(applied)==103,'CHANGED_PLAN')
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
    guard.expect(label in ('a','b'),'SYNTHETIC_PERSON')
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
