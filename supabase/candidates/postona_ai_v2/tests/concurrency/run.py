#!/usr/bin/env python3
"""M2 v2.3 test driver. SQL fixtures must be synthetic and independent.

Run inside the M3 harness using a new socket, no network or provider SDK.
The fixture adapter supplies only setup/unspecified signatures; assertions live here.
"""
import contextlib
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import itertools
import json
from pathlib import Path
import sys
import time
import threading
import uuid

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
sys.path.insert(0, str(ROOT/'tools/postona-pg17/concurrency'))
from session import Session, wait_for_lock
from acl import audit, lit
from recovery import SaveRecovery
import fixture as world_fixture
from v23_cases import V23Cases, EXTRA_CASES

BODY = 'synthetic M2 test'
DEADLOCKS = "SELECT deadlocks FROM pg_stat_database WHERE datname=current_database();"
TABLES = {'x': 'postona_x_resv.reservations', 'threads': 'postona_threads_resv.reservations'}
WRITERS = ('deletion', 'stop', 'consent', 'off', 'on', 'settings', 'reconnect', 'generate', 'start', 'credential', 'complete', 'cancel', 'sweep')


def eq(got, want, label):
    if got != want:
        raise AssertionError(f'{label}: expected {want!r}, got {got!r}')


def scalar(db, sql):
    return db.query(sql.rstrip(';')+';')


def rpc(name, *args):
    return f'SELECT postona_ai.{name}({", ".join(args)})::text;'


def code(text):
    return json.loads(text)['code']


def uid():
    return str(uuid.uuid4())


class Tests(V23Cases):
    def __init__(self, socket, port, logs, m2e=False):
        self.socket, self.port, self.logs, self.m2e = socket, port, logs, m2e
        self.sent = []
        self.counter = itertools.count()
        self.results = []
        self.fixture_users = []

    @contextlib.contextmanager
    def connection(self, role):
        name = f'm2-{next(self.counter):04d}-{role}'
        with Session(self.socket, self.port, role, self.logs/(name+'.log')) as db:
            if role in (world_fixture.PERSON,world_fixture.API) and hasattr(self,'user'):
                db.query(world_fixture.claims(self.user,self.session_id))
            yield db

    def setup(self, observer, scenario):
        # Each scenario resets a synthetic user/brand and grants valid consent.
        # The fixture must not implement any postona_ai business function.
        self.sent = []
        self.user = uid()
        self.fixture_users.append(self.user)
        self.session_id = uid()
        with self.connection(world_fixture.WORLD_OWNER) as owner:
            self.brand,self.x_account,self.threads_account=world_fixture.seed_identity(owner,self.user,self.session_id)
        with self.connection(world_fixture.PERSON) as person:
            eq(person.query("SELECT public.start_x_autopost_service()->>'status';"),'active','G5 enroll')
        with self.connection(world_fixture.WORLD_OWNER) as owner:
            generation=world_fixture.seed_providers(owner,self.user,self.brand,self.x_account,self.threads_account)
            eq(generation['x_verified'],True,'X verified')
            eq(generation['threads_verified'],True,'Threads verified')
        observer.query(f"INSERT INTO postona_ai.plans_v2(user_id,x_allowed,threads_allowed,daily_generation_quota) VALUES ({lit(self.user)}::uuid,true,true,20);")
        self.slot = scalar(observer, "SELECT date_trunc('minute',clock_timestamp())::text")
        self.items = [{'provider': p, 'runId': uid(), 'reservationId': uid(), 'body': BODY,
                       'intentSha256': hashlib.sha256((BODY+p).encode()).hexdigest()} for p in ('x','threads')]
        self.attempt = {p: uid() for p in TABLES}
        self.writer_role = world_fixture.WORKER
        self.daily_role = world_fixture.DAILY
        self.observer_role = world_fixture.RECOVERY
        # Disallow setup credentials for actual RPC invocations.
        roles = [self.writer_role, self.daily_role, self.observer_role]
        if len(set(roles)) != 3 or 'postgres' in roles:
            raise ValueError('distinct synthetic worker/daily/recovery LOGINs required')
        for provider in TABLES:
            with self.connection(world_fixture.PERSON) as p:
                # Settings initialization through the public, versioned API.
                current=observer.query(f"SELECT coalesce((SELECT settings_version FROM postona_ai.settings_v2 WHERE user_id={lit(self.user)}::uuid AND brand_id={lit(self.brand)} AND provider={lit(provider)}),0);")
                response=p.query(rpc('update_settings_with_consent_v2',lit(self.brand),lit(provider),lit(world_fixture.SETTINGS)+'::jsonb',current+'::bigint',lit(world_fixture.TERMS)))
                eq(code(response),'ok','settings + consent '+provider)
                eq(code(p.query(rpc('set_enabled_v2',lit(self.brand),lit(provider),'true'))),'ok','enable '+provider)

    def item(self, provider):
        return next(x for x in self.items if x['provider']==provider)

    def save_sql(self,slot=None,items=None):
        return rpc('generate_save_v2', lit(self.user)+'::uuid', lit(self.brand), lit(slot or self.slot)+'::timestamptz', lit(json.dumps(items or self.items))+'::jsonb')

    def start_sql(self, provider='x', token=None):
        return rpc('start_v2', lit(self.item(provider)['runId'])+'::uuid', lit(token or self.attempt[provider])+'::uuid')

    def credential_sql(self, provider='x'):
        # Only select code. Never log credential payload, even synthetic token values.
        return f"SELECT code FROM postona_ai.{provider}_credential_for_ai_start_v2({lit(self.item(provider)['reservationId'])}::uuid,{lit(self.attempt[provider])}::uuid);"

    def count(self, observer, table):
        if table=='generation_receipts_v2':
            condition=f'user_id={lit(self.user)}::uuid AND slot_at={lit(self.slot)}::timestamptz'
        elif table=='runs_v2':
            condition='id IN ('+','.join(lit(i['runId'])+'::uuid' for i in self.items)+')'
        elif table=='daily_starts_v2':
            condition='reservation_id IN ('+','.join(lit(i['reservationId'])+'::uuid' for i in self.items)+')'
        else:
            raise ValueError('no scoped counter for '+table)
        return int(scalar(observer, f'SELECT count(*) FROM postona_ai.{table} WHERE {condition}'))

    def saved(self, observer):
        eq(self.count(observer,'generation_receipts_v2'),1,'one receipt')
        eq(self.count(observer,'runs_v2'),2,'two provider runs')
        for p, table in TABLES.items():
            item = self.item(p)
            actual = scalar(observer, f"SELECT count(*) FROM {table} WHERE id={lit(item['reservationId'])}::uuid AND ai_run_id={lit(item['runId'])}::uuid")
            eq(actual,'1',p+' original IDs bound')
            actual = scalar(observer, f"SELECT body_sha256 FROM postona_ai.runs_v2 WHERE id={lit(item['runId'])}::uuid")
            eq(actual,hashlib.sha256(BODY.encode()).hexdigest(),p+' body unchanged')

    def save(self, observer):
        with self.connection(self.daily_role) as daily:
            eq(code(daily.query(self.save_sql())), 'ok', 'save')
        self.saved(observer)

    def fake_send(self, provider, credential_code):
        if credential_code == 'ok':
            self.sent.append((provider,self.item(provider)['reservationId']))

    def actor(self, operation, observer, provider='x', **extra):
        # Bind each operation to the independent v2.3 contract and IR12 entry.
        person=world_fixture.PERSON
        brand,p=lit(self.brand),lit(provider)
        if operation in ('stop','off','on'):
            if operation=='stop':
                return person,rpc('stop_v2',brand,p,'true')
            return person,rpc('set_enabled_v2',brand,p,'true' if operation=='on' else 'false')
        if operation in ('consent','settings'):
            version=observer.query(f"SELECT settings_version FROM postona_ai.settings_v2 WHERE user_id={lit(self.user)}::uuid AND brand_id={brand} AND provider={p};")
            if operation=='consent':
                return person,rpc('grant_consent_v2',brand,p,version+'::bigint',lit(world_fixture.TERMS))
            return person,rpc('update_settings_v2',brand,p,lit(json.dumps({'theme':'changed synthetic theme','tone':'plain'}))+'::jsonb',version+'::bigint')
        if operation=='retry_save':
            return self.daily_role,rpc('generate_save_retry_v2',lit(self.user)+'::uuid',brand,lit(self.slot)+'::timestamptz',
                                       lit(json.dumps(self.items))+'::jsonb',lit(extra['retry_of_xid'])+'::xid8')
        if operation=='reconnect':
            return world_fixture.WORLD_OWNER,world_fixture.reconnect_sql(self.x_account)
        if operation=='cancel':
            reservation=self.item(provider)['reservationId']
            revision=observer.query(f"SELECT revision FROM {TABLES[provider]} WHERE id={lit(reservation)}::uuid;")
            return world_fixture.API,world_fixture.cancel_sql(self.user,self.session_id,reservation,revision)
        if operation=='manual_start':
            return self.writer_role,world_fixture.claim_due_sql(self.manual_id)
        if operation=='deletion':
            return world_fixture.SERVICE,world_fixture.deletion_sql(self.user)
        if operation == 'generate':
            if getattr(self,'c10_generate_extra',False):
                items=[dict(item,runId=uid(),reservationId=uid()) for item in self.items]
                slot=observer.query(f"SELECT ({lit(self.slot)}::timestamptz+interval '1 minute')::text;")
                return self.daily_role,self.save_sql(slot,items)
            return self.daily_role, self.save_sql()
        if operation == 'start':
            return self.writer_role, self.start_sql(provider)
        if operation == 'credential':
            return self.writer_role, "SELECT jsonb_build_object('code',code) FROM (" + self.credential_sql(provider).rstrip(';') + ");"
        if operation == 'complete':
            return self.writer_role, rpc('complete_v2', lit(self.item(provider)['reservationId'])+'::uuid',
                                         lit(self.attempt[provider])+'::uuid', "'uncertain'", 'NULL', "'PROVIDER_UNKNOWN'")
        if operation == 'sweep':
            return self.writer_role, rpc('sweep_v2', "(clock_timestamp()+interval '1 day')")
        raise ValueError('no bound actor for '+operation)

    def stop_sql(self, observer, provider='x'):
        return self.actor('stop',observer,provider)

    def call_actor(self, operation, observer, provider='x', **extra):
        role, sql = self.actor(operation, observer, provider, **extra)
        with self.connection(role) as actor:
            return actor.query(sql)

    def race(self, observer, role1, sql1, role2, sql2):
        with self.connection(role1) as a, self.connection(role2) as b:
            a.query('BEGIN;')
            first = a.query(sql1)
            b.query('BEGIN;')
            b.send(sql2)
            try:
                wait_for_lock(observer,b,a,2)
            except TimeoutError:
                if scalar(observer,f"SELECT state FROM pg_stat_activity WHERE pid={b.pid}") == 'idle in transaction':
                    early = b.receive()
                    b.query('ROLLBACK;')
                    a.query('ROLLBACK;')
                    raise AssertionError(f'operation returned before required blocker released: {early}')
                raise
            a.query('COMMIT;')
            second = b.receive()
            b.query('COMMIT;')
            return first,second

    def C1(self,o):
        self.save(o)
        role,sql=self.stop_sql(o)
        first,start=self.race(o,role,sql,self.writer_role,self.start_sql())
        eq(code(first),'ok','stop'); eq(code(start),'STOPPED','start')
        eq(self.count(o,'daily_starts_v2'),0,'starts'); eq(len(self.sent),0,'sends')

    def C2(self,o):
        self.save(o)
        with self.connection(self.writer_role) as w:
            eq(code(w.query(self.start_sql())),'ok','start')
            eq(code(self.call_actor('stop',o)),'ok','stop')
            c=w.query(self.credential_sql()); eq(c,'STOPPED_AFTER_START','credential'); self.fake_send('x',c)
        eq(self.count(o,'daily_starts_v2'),1,'starts'); eq(len(self.sent),0,'sends')
        self.assert_preissue_refusal(o,'STOPPED_AFTER_START')

    def C3(self,o):
        self.save(o)
        with self.connection(self.writer_role) as w:
            eq(code(w.query(self.start_sql())),'ok','start')
            c=w.query(self.credential_sql()); eq(c,'ok','credential')
            eq(code(self.call_actor('stop',o)),'ok','stop'); self.fake_send('x',c)
            eq(code(w.query(self.start_sql(token=uid()))),'STOPPED','new start after stop')
        eq(len(self.sent),1,'sends'); eq(self.count(o,'daily_starts_v2'),1,'starts')
        eq(self.quota_count(o),'1','issued then stopped quota retained')

    def C4(self,o):
        self.save(o)
        a,b=self.race(o,self.writer_role,self.start_sql(),self.writer_role,self.start_sql(token=uid()))
        eq(code(a),'ok','first start'); eq(code(b),'ALREADY_STARTED','second start')
        eq(self.count(o,'daily_starts_v2'),1,'start ledger')
        with self.connection(self.writer_role) as w:
            self.fake_send('x',w.query(self.credential_sql()))
        eq(len(self.sent),1,'sends')

    def C5(self,o):
        self.save(o)
        role,sql=self.actor('cancel',o)
        a,b=self.race(o,role,sql,self.writer_role,self.start_sql())
        eq(code(a),'ok','cancel'); eq(code(b),'RESERVATION_NOT_PLANNED','cancel first')
        eq(self.count(o,'daily_starts_v2'),0,'starts'); eq(len(self.sent),0,'sends')
        self.setup(o,'C5 reverse'); self.save(o)
        role,sql=self.actor('cancel',o)
        a,b=self.race(o,self.writer_role,self.start_sql(),role,sql)
        eq(code(a),'ok','start first')
        if code(b) not in ('POSTONA_RESV_CANCEL_TOO_LATE','POSTONA_RESV_STALE_REVISION','RESERVATION_NOT_PLANNED'):
            raise AssertionError('unexpected cancellation outcome '+b)
        eq(self.count(o,'daily_starts_v2'),1,'starts')
        eq(scalar(o,f"SELECT status FROM {TABLES['x']} WHERE id={lit(self.item('x')['reservationId'])}"),'claimed','claimed after cancel refusal')

    def C6(self,o):
        with self.connection(self.daily_role) as a, self.connection(self.observer_role) as b:
            a.query('BEGIN;'); response=json.loads(a.query(self.save_sql())); eq(response['code'],'ok','save')
            xid=response['savedXid']; eq(xid,a.query('SELECT pg_current_xact_id();'),'xid')
            (self.logs/'C6-recovery.json').write_text(json.dumps({'xid':xid,'items':self.items,'slot':self.slot}))
            a.commit_without_response(); eq(scalar(b,f"SELECT pg_xact_status({lit(xid)}::xid8)"),'committed','recovery')
            self.saved(o)
            eq(SaveRecovery(xid,self.save_sql()).decide('committed',True,lambda *_: self.fail_retry()),'recover','recover existing')
            eq(len(self.sent),0,'no send')

    def fail_retry(self):
        raise AssertionError('unexpected save retry')

    def C7(self,o):
        # Disconnect of an active transaction, then exactly one save retry.
        with self.connection(self.daily_role) as a, self.connection(self.observer_role) as b:
            a.query('BEGIN;'); data=json.loads(a.query(self.save_sql())); eq(data['code'],'ok','save')
            xid=data['savedXid']; a.process.terminate(); a.process.wait(timeout=5)
            deadline=time.monotonic()+5
            while True:
                status=scalar(b,f"SELECT pg_xact_status({lit(xid)}::xid8)")
                if status!='in progress' or time.monotonic()>deadline: break
                time.sleep(.05)
            eq(status,'aborted','first disconnect'); eq(self.count(o,'generation_receipts_v2'),0,'no receipt')
            recovery=SaveRecovery(xid,self.save_sql()); calls=[]
            def retry(original,old_xid):
                calls.append((original,old_xid)); eq(original,self.save_sql(),'same exact request')
                eq(code(self.call_actor('retry_save',o, retry_of_xid=old_xid)),'ok','retry save')
            eq(recovery.decide(status,False,retry),'retried','one retry')
            eq(recovery.decide('aborted',False,retry),'manual','second abort no retry'); eq(len(calls),1,'retry count')
            self.saved(o)
            eq(scalar(o,f"SELECT retry_of_xid::text FROM postona_ai.generation_receipts_v2 WHERE user_id={lit(self.user)}::uuid AND slot_at={lit(self.slot)}::timestamptz"),xid,'retry provenance')
        # A separate original transaction and its one retry both really abort.
        self.setup(o,'C7 second abort')
        with self.connection(self.daily_role) as a, self.connection(self.observer_role) as b:
            a.query('BEGIN;')
            xid = json.loads(a.query(self.save_sql()))['savedXid']
            a.query('ROLLBACK;')
            eq(scalar(b,f"SELECT pg_xact_status({lit(xid)}::xid8)"),'aborted','original aborted')
            recovery=SaveRecovery(xid,self.save_sql())
            retry_xids=[]
            def abort_retry(original,old_xid):
                eq(original,self.save_sql(),'same request')
                role,sql=self.actor('retry_save',o,retry_of_xid=old_xid)
                with self.connection(role) as c:
                    c.query('BEGIN;')
                    data=json.loads(c.query(sql))
                    eq(data['code'],'ok','second save')
                    retry_xids.append(c.query('SELECT pg_current_xact_id();'))
                    c.query('ROLLBACK;')
            eq(recovery.decide('aborted',False,abort_retry),'retried','one real retry')
            eq(scalar(b,f"SELECT pg_xact_status({lit(retry_xids[0])}::xid8)"),'aborted','retry aborted')
            eq(recovery.decide('aborted',False,lambda *_: self.fail_retry()),'manual','no third save')
            eq(self.count(o,'generation_receipts_v2'),0,'no committed receipt')

    def C8(self,o):
        with self.connection(self.daily_role) as a, self.connection(self.observer_role) as b:
            a.query('BEGIN;'); data=json.loads(a.query(self.save_sql())); eq(data['code'],'ok','save'); xid=data['savedXid']
            eq(self.count(o,'generation_receipts_v2'),0,'invisible receipt')
            status=scalar(b,f"SELECT pg_xact_status({lit(xid)}::xid8)"); eq(status,'in progress','still running')
            calls=[]; recovery=SaveRecovery(xid,self.save_sql())
            eq(recovery.decide(status,False,lambda *args:calls.append(args)),'wait','no retry while unknown'); eq(len(calls),0,'retry count')
            # The separately authorized server retry must also refuse while
            # the original xid is still in progress.
            role,sql=self.actor('retry_save',o,retry_of_xid=xid)
            # A bad retry enters save_internal while the original holds I1.
            # Convert just its lock-timeout into an explicit test assertion,
            # never accept a generic psql/fixture failure as detection.
            with self.connection(role) as retry:
                expression=sql.removeprefix('SELECT ').removesuffix('::text;')
                wrapped=f"""CREATE FUNCTION pg_temp.h3_retry_check() RETURNS jsonb LANGUAGE plpgsql AS $$
                DECLARE answer jsonb;
                BEGIN
                  SELECT {expression} INTO answer;
                  RETURN answer;
                EXCEPTION WHEN lock_not_available THEN
                  RETURN jsonb_build_object('code','UNSAFE_RETRY_LOCK_WAIT');
                END $$;
                SELECT pg_temp.h3_retry_check();"""
                eq(code(retry.query(wrapped)),'RETRY_NOT_ABORTED','server retry while in progress')
            a.query('COMMIT;'); self.saved(o)

    def C9(self,o):
        self.save(o)
        with self.connection(self.writer_role) as w:
            w.query('BEGIN;'); data=json.loads(w.query(self.start_sql())); eq(data['code'],'ok','start'); xid=data['startedXid']
            w.commit_without_response(); eq(scalar(o,f"SELECT pg_xact_status({lit(xid)}::xid8)"),'committed','lost start response')
            w.query(rpc('sweep_v2',"(clock_timestamp()+interval '1 day')"))
            restart=code(w.query(self.start_sql(token=uid())))
            if restart not in ('RESERVATION_NOT_PLANNED','ALREADY_STARTED'):
                raise AssertionError('unexpected restart result '+restart)
        eq(scalar(o,f"SELECT status FROM {TABLES['x']} WHERE id={lit(self.item('x')['reservationId'])}"),'uncertain','sweep')
        eq(scalar(o,f"SELECT outcome FROM postona_ai.daily_starts_v2 WHERE reservation_id={lit(self.item('x')['reservationId'])}"),'unknown','ledger')
        eq(len(self.sent),0,'no sends')

    def C10(self,o):
        # All unordered writer pairs including same-writer pairs. Explicit fixture
        # operations provide valid setup for each pair, never replacement functions.
        pairs=list(itertools.combinations_with_replacement(WRITERS,2)); checked=0
        pair_results=[]
        for first,second in pairs:
            self.setup(o,f'C10 {first}/{second}')
            self.fixture_pair(o,first,second)
            role1,sql1=self.actor(first,o); role2,sql2=self.actor(second,o)
            with self.connection(role1) as a,self.connection(role2) as b:
                a.query('BEGIN;')
                b.query('BEGIN;')
                barrier = threading.Barrier(2, timeout=5)
                def execute(db, sql, name):
                    barrier.wait()
                    result = db.query(sql)
                    self.check_writer_response(name,result)
                    db.query('COMMIT;')
                with ThreadPoolExecutor(max_workers=2) as executor:
                    futures = [executor.submit(execute,a,sql1,first),executor.submit(execute,b,sql2,second)]
                    for future in futures:
                        future.result(timeout=45)
            checked+=1
            pair_results.append({'pair':[first,second],'status':'PASS'})
            (self.logs/'C10-pairs.json').write_text(json.dumps(pair_results,indent=2))
        eq(checked,91,'writer pair coverage including deletion begin')
        eq(len(pair_results),91,'writer pair inventory')

    def fixture_pair(self,o,first,second):
        # Only create state through actual save/start RPCs. A pair involving
        # generation can contend with an existing run; use a separate slot.
        if any(name in (first,second) for name in ('start','credential','complete','cancel','sweep')):
            self.save(o)
            self.c10_generate_extra=True
        else:
            self.c10_generate_extra=False
        if any(name in (first,second) for name in ('credential','complete','sweep')):
            with self.connection(self.writer_role) as worker:
                eq(code(worker.query(self.start_sql())),'ok','C10 prepare start')

    def check_writer_response(self,operation,result):
        # Concurrent losing transactions can return only documented business
        # codes. SQL errors, deadlocks and timeouts are never accepted.
        allowed={
            'stop':{'ok'},'consent':{'ok','STOPPED','SETTINGS_VERSION_MISMATCH','ACCOUNT_NOT_CONNECTED'},
            'off':{'ok'},'on':{'ok'},'settings':{'ok','SETTINGS_VERSION_MISMATCH'},
            'reconnect':{'ok'},'generate':{'ok','SLOT_ALREADY_SAVED','STOPPED','CONSENT_MISSING','CONSENT_REVOKED','CONSENT_GENERATION_MISMATCH','SETTINGS_VERSION_MISMATCH','ACCOUNT_NOT_CONNECTED'},
            'start':{'ok','STOPPED','CONSENT_MISSING','CONSENT_REVOKED','CONSENT_GENERATION_MISMATCH','SETTINGS_VERSION_MISMATCH','ALREADY_STARTED','RESERVATION_NOT_PLANNED'},
            'credential':{'ok','STOPPED_AFTER_START','CREDENTIAL_GENERATION_CHANGED','START_NOT_ACTIVE','CREDENTIAL_ALREADY_ISSUED','SERVICE_NOT_ACTIVE','LEASE_TOO_SHORT','ACCOUNT_NOT_CONNECTED'},
            'deletion':{'started','in_progress'},
            'complete':{'ok','CONFLICT'},'cancel':{'ok','POSTONA_RESV_CANCEL_TOO_LATE','POSTONA_RESV_STALE_REVISION','POSTONA_RESV_ALREADY_FINAL'},'sweep':{'ok'}
        }
        actual=code(result)
        if operation in ('generate','start'):
            allowed[operation].update({'SERVICE_NOT_ACTIVE','CREDENTIAL_CHANGED_DURING_SAVE'})
        if actual not in allowed[operation]:
            raise AssertionError(f'{operation} unexpected code {actual}')

    def C11(self,o):
        self.save(o); eq(code(self.call_actor('stop',o,'x')),'ok','X stop')
        with self.connection(self.writer_role) as w:
            eq(code(w.query(self.start_sql('x'))),'STOPPED','X start'); eq(code(w.query(self.start_sql('threads'))),'ok','Threads start')
            self.fake_send('threads',w.query(self.credential_sql('threads')))
        eq([p for p,_ in self.sent],['threads'],'provider isolation'); eq(self.count(o,'daily_starts_v2'),1,'starts')

    def C12(self,o):
        # Requires M2e real manual entry; never replace it with a test quota implementation.
        self.save(o)
        self.prepare_quota(o)
        self.prepare_manual(o)
        role,sql=self.actor('manual_start',o)
        a,b=self.race(o,role,sql,self.writer_role,self.start_sql())
        eq(sorted([code(a),code(b)]),['PLAN_X_DAILY_LIMIT','ok'],'fifth slot')
        eq(self.quota_count(o),'5','quota')
        manual_status=scalar(o,f"SELECT status||':'||coalesce(outcome_code,'') FROM {TABLES['x']} WHERE id={lit(self.manual_id)}::uuid")
        if code(a)=='ok':
            eq(manual_status.split(':')[0],'claimed','manual persistence')
        else:
            eq(manual_status,'failed:PLAN_X_DAILY_LIMIT','manual quota refusal persistence')

    def quota_count(self,o):
        return scalar(o,f"SELECT count(*) FROM postona_ai.x_daily_quota_v2 WHERE user_id={lit(self.user)}::uuid AND jst_date=(now() AT TIME ZONE 'Asia/Tokyo')::date AND released_at IS NULL")

    def prepare_quota(self,o):
        # Four distinct AI receipts and starts. Preserve the primary scenario
        # IDs and minute slot; no quota ledger rows are inserted by the fixture.
        items,attempt,slot=self.items,self.attempt,self.slot
        try:
            for minutes in range(1,5):
                self.slot=scalar(o,f"SELECT ({lit(slot)}::timestamptz+interval '1 day'+interval '{minutes} minutes')::text")
                self.items=[{'provider':'x','runId':uid(),'reservationId':uid(),'body':BODY,
                             'intentSha256':hashlib.sha256((BODY+str(minutes)).encode()).hexdigest()}]
                self.attempt={'x':uid()}
                with self.connection(self.daily_role) as d:
                    eq(code(d.query(self.save_sql())),'ok','quota preparatory save')
                self.fixture_update(o,'x',"scheduled_at=now()-interval '1 minute'")
                with self.connection(self.writer_role) as worker:
                    eq(code(worker.query(self.start_sql())),'ok','quota preparatory start')
        finally:
            self.items,self.attempt,self.slot=items,attempt,slot
        eq(self.quota_count(o),'4','four prior claims')

    def prepare_manual(self,o):
        body='synthetic manual C12'
        sha=hashlib.sha256(body.encode()).hexdigest()
        scheduled=scalar(o,"SELECT (date_trunc('minute',clock_timestamp())+interval '2 hours')::text")
        payload=json.dumps([{'draft_id':'h3-'+uid(),'scheduled_at':scheduled,'body':body,
                             'consent':{'confirmed':True,'content_sha256':sha}}])
        with self.connection(world_fixture.API) as api:
            self.manual_id=api.query(f"SELECT reservation_id FROM postona_x_resv.create_batch({lit(self.x_account)},{lit(uid())}::uuid,1,'manual_exact',NULL,{lit(payload)}::jsonb);")
        uuid.UUID(self.manual_id)
        # Same fixture clock adjustment as personal_mvp/helpers.sql. Keep the
        # consent time in sync; exercise the real claim_due rather than insert
        # directly into the quota ledger.
        with self.connection(world_fixture.WORLD_OWNER) as owner:
            owner.query(f"""UPDATE {TABLES['x']}
                      SET scheduled_at=now()-interval '30 seconds',consent_scheduled_at=now()-interval '30 seconds',
                          expires_at=now()+interval '1 hour'
                      WHERE id={lit(self.manual_id)}::uuid;""")

    def C13(self,o):
        self.save(o)
        # Save sixth candidate before the quota is exhausted, so the actual
        # start guard, rather than save's pre-check, is exercised.
        first_items,first_attempt,first_slot=self.items,self.attempt,self.slot
        self.slot=scalar(o,f"SELECT ({lit(first_slot)}::timestamptz-interval '5 minutes')::text")
        self.items=[{'provider':'x','runId':uid(),'reservationId':uid(),'body':BODY,
                     'intentSha256':hashlib.sha256((BODY+'sixth').encode()).hexdigest()}]
        self.attempt={'x':uid()}
        with self.connection(self.daily_role) as d:
            eq(code(d.query(self.save_sql())),'ok','pre-save sixth')
        sixth=self.start_sql()
        self.items,self.attempt,self.slot=first_items,first_attempt,first_slot
        self.prepare_quota(o)
        with self.connection(self.writer_role) as w:
            eq(code(w.query(self.start_sql())),'ok','fifth claim')
            eq(w.query(self.credential_sql()),'ok','credential before uncertain')
            eq(code(w.query(rpc('complete_v2',lit(self.item('x')['reservationId'])+'::uuid',lit(self.attempt['x'])+'::uuid',"'uncertain'",'NULL',"'PROVIDER_UNKNOWN'"))),'ok','unknown')
            eq(code(w.query(sixth)),'PLAN_X_DAILY_LIMIT','sixth refused')
        eq(self.quota_count(o),'5','unknown retains quota')

    def reconnect(self,o):
        self.save(o)
        with self.connection(self.writer_role) as w:
            eq(code(w.query(self.start_sql())),'ok','start')
            old=scalar(o,f"SELECT postona_x_resv.x_credential_generation({lit(self.x_account)})")
            role,sql=self.actor('reconnect',o)
            with self.connection(role) as owner:
                owner.query('BEGIN;')
                eq(code(owner.query(sql)),'ok','reconnect holds L9')
                w.query('BEGIN;')
                w.send(self.credential_sql())
                wait_for_lock(o,w,owner,2)
                owner.query('COMMIT;')
                c=w.receive()
                w.query('COMMIT;')
            new=scalar(o,f"SELECT postona_x_resv.x_credential_generation({lit(self.x_account)})")
            if old==new or len(old)!=64 or len(new)!=64:
                raise AssertionError('synthetic reconnect failed to change actual generation')
            eq(c,'CREDENTIAL_GENERATION_CHANGED','credential after L9 wait'); self.fake_send('x',c)
        eq(len(self.sent),0,'no send')
        self.assert_preissue_refusal(o,'CREDENTIAL_GENERATION_CHANGED')

    def run(self, cases):
        with self.connection('postgres') as o:
            local_minute=int(scalar(o,"SELECT extract(hour FROM now() AT TIME ZONE 'Asia/Tokyo')::int*60+extract(minute FROM now() AT TIME ZONE 'Asia/Tokyo')::int"))
            if local_minute<10 or local_minute>=1430:
                raise RuntimeError('JST day boundary: run outside 23:50–00:09')
            expectation=HERE.parent/('expected-acl-m2e.json' if self.m2e else 'expected-acl.json')
            audit_result=audit(o,expectation); (self.logs/'m2-acl.json').write_text(json.dumps(audit_result,indent=2))
            if not audit_result['ok'] or not audit_result['contract_complete']: raise AssertionError('design ACL audit incomplete or failed')
            world_fixture.install_actors(o)
            before=int(scalar(o,DEADLOCKS))
            try:
                # Original source is required to fail closed before installing
                # the narrowly scoped synthetic test body.
                with self.credential_double(o):
                    for name in cases:
                        entry={'case':name,'status':'RUNNING'}; self.results.append(entry)
                        try:
                            if name=='C12' and not self.m2e:
                                entry.update(status='NOT_RUN',reason='M2e manual claim_due quota binding pending')
                                continue
                            self.c10_generate_extra=False
                            self.setup(o,name)
                            result=getattr(self,name)(o)
                            eq(int(scalar(o,DEADLOCKS)),before,'deadlock_detected delta')
                            entry.update(status=result or 'PASS',sends=len(self.sent))
                        except Exception as exc:
                            entry.update(status='FAIL',error=str(exc),error_type=type(exc).__name__)
                            raise
                        finally:
                            (self.logs/'M2-CONCURRENCY.json').write_text(json.dumps(self.results,indent=2)+'\n')
                self.cleanup_test_data(o)
            finally:
                world_fixture.cleanup_actors(o)


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('socket')
    parser.add_argument('port')
    parser.add_argument('logs',type=Path)
    parser.add_argument('--m2e',action='store_true',help='M2e installed and manual path authorized in design')
    parser.add_argument('--down-guard',type=Path,help='Exact pinned H2 04_g3_down.sql for the standalone refusal case')
    cases = [f'C{i}' for i in range(1,14)]+['reconnect']+list(EXTRA_CASES)
    parser.add_argument('--cases',nargs='+',choices=cases,default=cases)
    args = parser.parse_args()
    if args.m2e and 'C12' in args.cases and args.cases != ['C12']:
        parser.error('run C12 alone in a fresh M2e world: claim_due scans all users')
    if 'down_refuses_live' in args.cases and not args.down_guard:
        parser.error('down_refuses_live requires --down-guard')
    tests=Tests(args.socket,args.port,args.logs,args.m2e)
    tests.down_guard=args.down_guard
    tests.run(args.cases)
