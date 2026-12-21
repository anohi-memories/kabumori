#!/usr/bin/env python3
"""M2 v2.1 test driver. SQL fixtures must be synthetic and independent.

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

USER = '00000000-0000-4000-8000-000000000103'
BRAND = 'm2_h3_fixture'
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


class Tests:
    def __init__(self, socket, port, logs, fixture):
        self.socket, self.port, self.logs, self.fixture = socket, port, logs, fixture
        self.sent = []
        self.counter = itertools.count()
        self.results = []

    @contextlib.contextmanager
    def connection(self, role):
        name = f'm2-{next(self.counter):04d}-{role}'
        with Session(self.socket, self.port, role, self.logs/(name+'.log')) as db:
            yield db

    def setup(self, observer, scenario):
        # Each scenario resets a synthetic user/brand and grants valid consent.
        # The fixture must not implement any postona_ai business function.
        observer.query(self.fixture['reset_sql'])
        observer.query(self.fixture['seed_sql'])
        self.sent = []
        self.user = self.fixture.get('user', USER)
        self.brand = self.fixture.get('brand', BRAND)
        self.slot = scalar(observer, "SELECT clock_timestamp()::text")
        self.items = [{'provider': p, 'runId': uid(), 'reservationId': uid(), 'body': BODY,
                       'intentSha256': hashlib.sha256((BODY+p).encode()).hexdigest()} for p in ('x','threads')]
        self.attempt = {p: uid() for p in TABLES}
        self.writer_role = self.fixture['worker_login']
        self.daily_role = self.fixture['daily_login']
        self.observer_role = self.fixture['recovery_login']
        # Disallow setup credentials for actual RPC invocations.
        roles = [self.writer_role, self.daily_role, self.observer_role]
        if len(set(roles)) != 3 or 'postgres' in roles:
            raise ValueError('distinct synthetic worker/daily/recovery LOGINs required')
        for table in ('generation_receipts_v2','runs_v2','daily_starts_v2'):
            eq(scalar(observer, f'SELECT count(*) FROM postona_ai.{table}'), '0', scenario+' clean '+table)

    def item(self, provider):
        return next(x for x in self.items if x['provider']==provider)

    def save_sql(self):
        return rpc('generate_save_v2', lit(self.user)+'::uuid', lit(self.brand), lit(self.slot)+'::timestamptz', lit(json.dumps(self.items))+'::jsonb')

    def start_sql(self, provider='x', token=None):
        return rpc('start_v2', lit(self.item(provider)['runId'])+'::uuid', lit(token or self.attempt[provider])+'::uuid')

    def credential_sql(self, provider='x'):
        # Only select code. Never log credential payload, even synthetic token values.
        return f"SELECT code FROM postona_ai.{provider}_credential_for_ai_start_v2({lit(self.item(provider)['reservationId'])}::uuid,{lit(self.attempt[provider])}::uuid);"

    def count(self, observer, table):
        return int(scalar(observer, f'SELECT count(*) FROM postona_ai.{table}'))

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
        # SQL templates for signatures not fixed by design (§5.7 and prior writer contracts).
        if operation == 'generate':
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
        spec = self.fixture['operations'][operation]
        params = {'user': self.user, 'brand': self.brand, 'provider': provider,
                  'run_id': self.item(provider)['runId'], 'reservation_id': self.item(provider)['reservationId'],
                  'attempt': self.attempt[provider], 'slot': self.slot,
                  'items': json.dumps(self.items), **extra}
        role = spec['role']
        if role == 'postgres':
            raise ValueError('actor cannot use setup superuser')
        return role, spec['sql'].format(**{k:lit(v) for k,v in params.items()})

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

    def C3(self,o):
        self.save(o)
        with self.connection(self.writer_role) as w:
            eq(code(w.query(self.start_sql())),'ok','start')
            c=w.query(self.credential_sql()); eq(c,'ok','credential')
            eq(code(self.call_actor('stop',o)),'ok','stop'); self.fake_send('x',c)
            eq(code(w.query(self.start_sql(token=uid()))),'STOPPED','new start after stop')
        eq(len(self.sent),1,'sends'); eq(self.count(o,'daily_starts_v2'),1,'starts')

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
            eq(scalar(o,'SELECT retry_of_xid::text FROM postona_ai.generation_receipts_v2'),xid,'retry provenance')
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
        eq(checked,91,'writer pair coverage')

    def fixture_pair(self,o,first,second):
        pair_sql=self.fixture['pair_setup_sql'].get(first+'/'+second)
        if not pair_sql: raise ValueError(f'fixture missing C10 setup {first}/{second}')
        o.query(pair_sql.format(user=lit(self.user),brand=lit(self.brand),run_id=lit(self.item('x')['runId']),reservation_id=lit(self.item('x')['reservationId']),attempt=lit(self.attempt['x']),slot=lit(self.slot)))

    def check_writer_response(self,operation,result):
        # Exact accepted business outcomes are provided alongside the unresolved
        # writer signature. SQL errors/timeouts always fail, irrespective of code.
        actual=code(result)
        if actual not in self.fixture['writer_codes'][operation]:
            raise AssertionError(f'{operation} unexpected code {actual}')

    def C11(self,o):
        self.save(o); eq(code(self.call_actor('stop',o,'x')),'ok','X stop')
        with self.connection(self.writer_role) as w:
            eq(code(w.query(self.start_sql('x'))),'STOPPED','X start'); eq(code(w.query(self.start_sql('threads'))),'ok','Threads start')
            self.fake_send('threads',w.query(self.credential_sql('threads')))
        eq([p for p,_ in self.sent],['threads'],'provider isolation'); eq(self.count(o,'daily_starts_v2'),1,'starts')

    def C12(self,o):
        # Requires M2e real manual entry; never replace it with a test quota implementation.
        self.save(o); self.call_actor('four_quota_claims',o)
        role,sql=self.actor('manual_start',o)
        a,b=self.race(o,role,sql,self.writer_role,self.start_sql())
        eq(sorted([code(a),code(b)]),['PLAN_X_DAILY_LIMIT','ok'],'fifth slot')
        eq(scalar(o,"SELECT count(*) FROM postona_ai.x_daily_quota_v2 WHERE released_at IS NULL"),'5','quota')

    def C13(self,o):
        self.save(o); self.call_actor('four_quota_claims',o)
        with self.connection(self.writer_role) as w:
            eq(code(w.query(self.start_sql())),'ok','fifth claim')
            eq(code(w.query(rpc('complete_v2',lit(self.item('x')['reservationId'])+'::uuid',lit(self.attempt['x'])+'::uuid',"'uncertain'",'NULL',"'PROVIDER_UNKNOWN'"))),'ok','unknown')
        eq(scalar(o,"SELECT count(*) FROM postona_ai.x_daily_quota_v2 WHERE released_at IS NULL"),'5','unknown retains quota')
        eq(code(self.call_actor('sixth_start',o)),'PLAN_X_DAILY_LIMIT','sixth refused')

    def reconnect(self,o):
        self.save(o)
        with self.connection(self.writer_role) as w:
            eq(code(w.query(self.start_sql())),'ok','start'); self.call_actor('reconnect',o)
            c=w.query(self.credential_sql()); eq(c,'CREDENTIAL_GENERATION_CHANGED','credential'); self.fake_send('x',c)
        eq(len(self.sent),0,'no send')

    def run(self, cases):
        with self.connection('postgres') as o:
            audit_result=audit(o); (self.logs/'m2-acl.json').write_text(json.dumps(audit_result,indent=2))
            if not audit_result['ok']: raise AssertionError('design ACL audit failed')
            before=int(scalar(o,DEADLOCKS))
            for name in cases:
                entry={'case':name,'status':'RUNNING'}; self.results.append(entry)
                try:
                    self.setup(o,name); getattr(self,name)(o)
                    eq(int(scalar(o,DEADLOCKS)),before,'deadlock_detected delta')
                    entry.update(status='PASS',sends=len(self.sent))
                except Exception as exc:
                    entry.update(status='FAIL',error=str(exc),error_type=type(exc).__name__)
                    raise
                finally:
                    (self.logs/'M2-CONCURRENCY.json').write_text(json.dumps(self.results,indent=2)+'\n')


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('socket')
    parser.add_argument('port')
    parser.add_argument('logs',type=Path)
    parser.add_argument('--fixture',type=Path,default=HERE/'fixture.json')
    cases = [f'C{i}' for i in range(1,14)]+['reconnect']
    parser.add_argument('--cases',nargs='+',choices=cases,default=cases)
    args = parser.parse_args()
    if not args.fixture.is_file():
        parser.error('M2 synthetic fixture binding is required; no product execution has been verified')
    fixture=json.loads(args.fixture.read_text())
    Tests(args.socket,args.port,args.logs,fixture).run(args.cases)
