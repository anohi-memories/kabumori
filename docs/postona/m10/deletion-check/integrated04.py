#!/usr/bin/env python3
"""H1/34. Integrated 01..24. Extend the unchanged retry matrix and run the real Phase 4 E2E."""
from collections import Counter
import hashlib
import importlib.util
import json
import re
import sys
import traceback
from contextlib import ExitStack
from pathlib import Path
from uuid import uuid4
from datetime import datetime
from zoneinfo import ZoneInfo

assert sys.flags.isolated and __debug__
repo = Path.cwd()
docs = repo / 'docs/postona'
folder = Path(sys.argv[2]).resolve()
assert folder.parent == Path.home() / 'Developer/postona-pg17-runs'
spec = importlib.util.spec_from_file_location("manual", docs / 'm9/manual-quota/run.py')
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)
pg = helper.harness
owner = helper.owner
m4 = helper.m.previous.m4
a = m4.fixture
guard = repo / 'supabase/candidates/postona_account_identity_guard/001_account_identity_guard.sql'
assert (repo / 'supabase/functions/account-delete/lifecycle_logic.ts').is_file()
from m8 import Session, lit
from session import wait_for_lock

def uid(x):
    return lit(x) + '::uuid'

def parse(data):
    return json.loads(data or 'null')

def eq(actual, expected, key):
    if expected != actual:
        val = str(actual) if re.fullmatch('[A-Z_a-z0-9-]{1,56}', str(actual)) else 'mismatch'
        raise AssertionError(key + ' got ' + val)

def call(db, fn, args='', expect=None, key='status'):
    out = parse(db.query(f"SELECT public.{fn}({args})::text;"))
    if expect is not None:
        eq(out.get(key), expect, fn)
    return out

candidate = repo / 'supabase/candidates/postona_ai_v2'
up = candidate / '24_m10_owned_cleanup.sql'
down = candidate / 'down/24_m10_owned_cleanup_down.sql'
threads = 'cleanup_threads_provider_footprint'
erase = 'postona_ai_service_end_erase'
withdraw = 'withdraw_owned_kabumori_service'
refused = 'LEASE_NOT_HELD'
current_007 = 'bcbfe29027537dcc718de008e99c5b2dfe881ea255143d94714548f482d290ca'

def owned_args(ctx):
    # The first fields are user, service, operation and lease. The RPC fixes the service.
    user, _, operation, lease = ctx['owner'].split(',')
    parent = ctx['parent'].split(',')[1:] if ctx['parent'] else ['NULL::uuid', 'NULL::uuid']
    return ','.join([user, operation, lease, *parent])


class Finished(Exception):
    pass

class Rig(helper.m.previous.M5Path):
    candidate_count = 26
    fixture_other = True
    fixture_additional = ("pT", "pX1", "pX2", "pAi", "aT", "aX1", "aX2", "aAi", "take", "both", "premature", "rotating", "posting", "fT", "fA", "fK", "fPT", "fPA", "fP", "fAbort", "fOnly", "fScope", "fExpire", "fClock", "fOracle", "fWait", "extraShape", "extraRow", "extraDown", "extraUp")

    def audit(self, label):
        # Our criterion is the lifecycle matrix. Do not present the inherited manual-flow audit as tested.
        self.result[label] = 'NOT_RUN: separate manual-flow audit'

    def db(self, name, role='postgres'):
        return Session(self.socket, helper.port, role, self.logs / (name + '.log'))

    def psql(self, name, *args, **kw):
        if name == 'up-' + up.name:
            self.roundtrip()
            return
        super().psql(name, *args, **kw)
        if name == 'world-19':
            super().psql('identity-guard', '-f', guard, role=owner)
            self.result['identity_guard_after_19'] = True
            self.save()

    def execute_contract(self):
        self.result.update(mode=mode, test_sha=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(), checks={}, posts=0,
                           boundaries='Unix socket; local-only; synthetic fixtures; no external providers')
        self.save()
        try:
            super().execute_contract()
        except Finished:
            assert self.result["checks"]["matrix_errors"] == []

    def stage(self, label, action):
        # SQL 10 down refuses deployments with retention evidence. Preserve that evidence.
        if label.startswith('down-'):
            self.result['uninstall'] = 'NOT_RUN: retention guard; destroy disposable cluster intact'
            self.save()
            raise Finished()
        return super().stage(label, action)


    @staticmethod
    def person(n):
        return uid(f'00000000-0000-4000-8000-{990000+n:012d}')

    def neighbor_digest(self,db):
        # Keep all identity values in the local session. Compare only counts and content.
        u = self.person(5)
        signature = []
        for table,key in [('auth.users','id'),('auth.identities','user_id'),('public.profiles','id'),
                          ('public.tracked_stocks','user_id'),('public.common_accounts','user_id'),
                          ('public.service_entitlements','user_id'),('storage.objects','owner_id')]:
            target = u+'::text' if key=='owner_id' else u
            item = db.query(f"select count(*)||':'||md5(string_agg(to_jsonb(t)::text,'|' order by to_jsonb(t)::text)) from {table} t where {key}={target};")
            assert item and int(item.split(':')[0])>0,table
            signature.append(item)
        return signature

    def control(self,db):
        u=self.person(5)
        db.query(f"select public.fixture_login({u});")
        for service in ('kabumori','x_autopost'):
            assert db.query(f"""begin; set local request.jwt.claim.sub={lit('00000000-0000-4000-8000-000000990005')};
                set local request.jwt.claim.role='authenticated'; set local role authenticated;
                select public.start_{service}_service()->>'status'; commit;""")=='active'
        db.query(f"""insert into public.tracked_stocks(user_id) values ({u});
            insert into storage.buckets(id,owner_id) values ('control-h1',null);
            insert into storage.objects(bucket_id,name,owner_id) values ('control-h1','other.png',{u}::text);""")
        return self.neighbor_digest(db)

    def resume(self, test, cmd, env, before):
        import subprocess
        self.psql('restore-only-24','-f',up,role=owner)
        with self.db('restore-check') as db:
            eq(db.query(f"select to_regprocedure('public.{erase}(uuid,uuid,uuid,uuid,uuid)') is not null;"),'t','restored')
            eq(self.neighbor_digest(db),before,'other-before-retry')
        # Use only the unchanged helper definitions in a separate test module. No new login or operation.
        helpers=test.read_text().split("test('E2E:",1)[0]
        assert 'async function sql' in helpers and 'const remove =' in helpers and 'test(' not in helpers
        driver=self.root/'retry.ts'
        with driver.open('x') as dest:
            dest.write(helpers.replace("'../functions/", "'"+(repo/'supabase/functions').as_uri()+"/"))
            dest.write(RETRY)
        output=subprocess.run(cmd[:-1]+[str(driver)],stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT,env=env,timeout=180)
        text=re.sub(r'\x1b\[[0-9;]*m','',output.stdout.decode(errors='replace'))
        summary=re.findall(r'(\d+) passed \| (\d+) failed',text)
        self.note('replay',dict(exit_code=output.returncode,counts=summary,same_ids=3,
                    categories=re.findall('SERVICE_CLEANUP_INCOMPLETE|DELETION_IN_PROGRESS|ACCOUNT_DELETION_[A-Z_]+|LEASE_NOT_HELD|AssertionError|TypeError|SyntaxError',text)))
        with self.db('restore-read') as db:
            for n in (2,3,4):
                u=self.person(n)
                state=parse(db.query(f"""select json_build_array(
                    (select count(*) from auth.users where id={u}),
                    (select count(*) from public.profiles where id={u}),
                    (select count(*) from public.tracked_stocks where user_id={u}),
                    (select count(*) from storage.objects where owner_id={u}::text),
                    (select count(*) from public.service_entitlements where user_id={u} and status<>'ended'),
                    (select count(*) from private.account_lifecycle_operations where subject_sha256=public.social_mobile_account_deletion_subject({u}) and operation_type='account_deletion' and status='completed' and verified_at is not null and user_id is null))::text;"""))
                self.note('replay-'+str(n),state)
                eq(state,[0,0,0,0,0,1],'retry-'+str(n))
            eq(self.neighbor_digest(db),before,'unchanged-control')
        assert output.returncode==0 and summary==[('1','0')]
        self.note('control',dict(tables=7,before_retry_diffs=0,after_retry_diffs=0,same_operations=3))

    def setup(self):
        if mode == 'matrix':
            super().setup()
            return
        self.save()
        with self.db('preconditions') as db:
            assert db.query("select inet_server_addr() is null and current_database()='postgres' and current_setting('server_version_num')::int/10000=17;")=='t'
            needs_table = db.query("select to_regclass('public.fixture_fenced_rows') is null;")=='t'
        if needs_table:
            self.psql('synthetic-fence','-f',repo/'supabase/tests/common_account_core_fence_fixture.sql',role=owner)
        # The common runner pairs the fixture's transient PG actors with cleanup_actors.
        with self.db('fixture-roles') as db:
            a.install_actors(db)
        self.result['added_fence_fixture'] = needs_table
        if mode == 'without24':
            self.psql('only24down','-f',down,role=owner)
        self.save()

    def phase4(self):
        import subprocess,os
        assert self.socket.is_absolute() and self.socket.parent == Path('/tmp').resolve()
        test=repo/'supabase/tests/common_account_phase4_e2e_test.ts'
        def sha(p):
            return hashlib.sha256(p.read_bytes()).hexdigest()
        env=dict(pg.ENV, PGHOST=str(self.socket), PGPORT=str(helper.port), PGUSER=owner, PGDATABASE='postgres',
                 CAL_E2E='1', DENO_DIR=str(Path.home()/'Developer/postona-deno-cache'), DENO_NO_UPDATE_CHECK='1',
                 DENO_NO_PROMPT='1', NO_COLOR='1')
        env['PATH']=str(pg.PG)+':'+env['PATH']
        env.pop('PGSERVICE',None)
        with self.db('e2e-pre') as db:
            assert db.query("select current_setting('listen_addresses')='';")=='t'
            assert db.query("select current_setting('server_version_num')::int/10000;")=='17'
            assert db.query("select count(*) from information_schema.columns where table_schema='postona_threads_resv' and table_name='reservations' and column_name='issued_for_lease';")=='1'
            for signature in (threads+'(uuid,uuid,uuid,uuid,uuid)', erase+'(uuid,uuid,uuid,uuid,uuid)',withdraw+'(uuid,uuid,uuid)'):
                eq(db.query(f"select to_regprocedure('public.{signature}') is not null;"),'f' if mode=='without24' else 't','sql24')
            assert db.query(f"select has_function_privilege('service_role','public.{erase}(uuid)','EXECUTE');")==('t' if mode=='without24' else 'f')
            if mode=='without24':
                before = self.control(db)
        self.note('world',dict(up=24 if mode=='full' else 23,pg=17,mode=mode,test_sha256=sha(test),TCP=False))
        cmd=['/opt/homebrew/bin/deno','test','--cached-only','--no-lock','--no-config','--no-check','--node-modules-dir=none',
             '--allow-run=psql','--allow-env','--allow-read','--deny-net','--no-prompt',str(test)]
        output=subprocess.run(cmd,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,env=env,timeout=180)
        log=re.sub(r'\x1b\[[0-9;]*m','',output.stdout.decode(errors='replace'))
        # Persist only test outcomes and non-identifying failure categories.
        tallies=re.findall(r'(\d+) passed \| (\d+) failed',log)
        counts=list(map(int,tallies[-1])) if tallies else []
        flags={x:log.count(x) for x in ['SERVICE_CLEANUP_INCOMPLETE','500 !== 200','FAILED','missing from cache','not found in cache']}
        self.note('e2e',dict(code=output.returncode,counts=counts,markers=flags,identical=sha(test)==self.result['checks']['world']['test_sha256']))
        with (self.logs/'e2e-summary.txt').open('x') as f:
            for line in log.splitlines():
                if re.search('E2E: |ERROR: |ERROR |AssertionError|^error: |[A-Z_]{6,}|passed \\|',line):
                    if not re.search('password|secret|bearer|lease_token|access_token',line,re.I):
                        print(re.sub('[a-f0-9-]{20,}','[fixture]',line[:188]),file=f)
        # The negative control must keep the login, profile and active stock. Check every fixture independently.
        with self.db('after-e2e') as db:
            for i in range(1,5):
                u=uid(f'00000000-0000-4000-8000-{990000+i:012d}')
                state=parse(db.query(f"""select json_build_object(
                 'login',(select count(*) from auth.users where id={u}),
                 'profile',(select count(*) from public.profiles where id={u}),
                 'active_stock',(select count(*) from public.tracked_stocks where user_id={u} and is_active),
                 'objects',(select count(*) from storage.objects where owner_id={u}::text),
                 'account',(select status from public.common_accounts where user_id={u}),
                 'completed',(select count(*) from private.account_lifecycle_operations
                   where subject_sha256=public.social_mobile_account_deletion_subject({u}) and operation_type='account_deletion' and status='completed'),
                 'entitlement',(select status from public.service_entitlements where user_id={u} and service_key='kabumori'),
                 'connected',(select status from public.service_entitlements where user_id={u} and service_key='x_autopost')
                )::text;"""))
                self.note('after-'+str(i),state)
        assert self.result['checks']['e2e']['identical']
        assert self.result['checks']['after-1']['account']=='active'
        if mode=='full':
            assert counts==[4,0] and output.returncode==0
            for i in [2,3,4]:
                row=self.result['checks']['after-'+str(i)]
                assert row['completed']==1 and row['login']==row['profile']==row['active_stock']==row['objects']==0
        else:
            assert counts==[1,3] and output.returncode!=0
            assert flags['SERVICE_CLEANUP_INCOMPLETE']==2 and flags['500 !== 200']==1
            for i in [2,3,4]:
                row=self.result['checks']['after-'+str(i)]
                assert row['login']==row['profile']==1 and row['account']=='deleting' and row['completed']==0
                assert row['entitlement']=='active' and row['connected']=='deleting'
            assert self.result['checks']['after-2']['active_stock']==1
            assert self.result['checks']['after-2']['objects']==2
            with self.db('control-comparison') as db:
                eq(self.neighbor_digest(db),before,'other-at-stop')
            self.resume(test, cmd, env, before)
        self.note('matrix_errors',[])

    def roundtrip(self):
        steps = self.result['world_steps']
        current, = [v for v in steps if '/007_' in v['source'] and 'threads' in v['source']]
        assert current['sha256'] == current_007
        assert hashlib.sha256((repo / current['source'].split(':')[-1]).read_bytes()).hexdigest() == current_007
        self.result['threads_007'] = current_007
        if mode != 'matrix':
            self.psql('install24', '-f', up, role=owner)
            return
        self.snapshot('pre24')
        self.psql('install24', '-f', up, role=owner)
        self.snapshot('with24')
        self.psql('remove24', '-f', down, role=owner)
        self.snapshot('restored')
        self.psql('reinstall24', '-f', up, role=owner)
        self.snapshot('again24')
        for left, right in [('pre24', 'restored'), ('with24', 'again24')]:
            for suffix in ('schema.sql', 'roles.sql', 'databases.txt'):
                eq((self.root / (left + '-' + suffix)).read_bytes(),
                   (self.root / (right + '-' + suffix)).read_bytes(), 'diff-' + suffix)
        self.result['roundtrip'] = dict(restore_bytes=0, reinstall_bytes=0)
        self.save()

    def test_api(self):
        if mode != 'matrix':
            return self.phase4()
        with ExitStack() as stack:
            self.stack = stack
            self.admin = stack.enter_context(self.db("observe"))
            self.first = stack.enter_context(self.db("api-first"))
            self.second = stack.enter_context(self.db("api-second"))
            for s in (self.first, self.second):
                s.query('SET ROLE service_role;')
                assert s.query("SELECT current_user='service_role' AND inet_server_addr() IS NULL;") == 't'
            self.acl_check()
            self.run_matrix()

    def acl_check(self):
        # The login role here is a local PG fixture. Use the same execution grants as the RPC request.
        for name in [threads,erase]:
            sig = 'public.' + name + '(uuid)'
            eq(self.first.query("select has_function_privilege(current_user,"+lit(sig)+",'EXECUTE');"),'f','legacy-acl')
            eq(self.first.query("select has_function_privilege(current_user,"+lit(sig[:-1]+',uuid,uuid,uuid,uuid)')+",'EXECUTE');"),'t','owned-acl')
            # A non-throwing fixture assertion catches only the actual ACL refusal.
            self.admin.query(f"""DO $check$
            BEGIN
              SET LOCAL ROLE service_role;
              PERFORM public.{name}(gen_random_uuid());
              RAISE EXCEPTION 'OLD_SHAPE_ACCEPTED';
            EXCEPTION WHEN insufficient_privilege THEN NULL;
            END; $check$;""")
        eq(self.first.query("select has_function_privilege(current_user,'public.withdraw_kabumori_service(uuid)','EXECUTE');"),'t','standalone')
        self.note('acl',dict(legacy_denied=2,standalone=True,role='service_role'))

    def note(self, key, value):
        self.result['checks'][key] = value
        self.save()
        print('check', key, flush=True)

    def allow_fixture(self):
        # Use only the supplied account-deletion test mode in this throwaway cluster.
        # Never alter the product sources. Check the default release state first.
        eq(call(self.first, 'common_account_deletion_release_gate')['managed_auth_delete']['state'], 'blocked', 'blocked originally')
        fixture = repo / 'supabase/tests/common_account_deletion_completion_behavior.sql'
        seed = fixture.read_text().splitlines()[204:206]
        assert len(seed) == 2 and all('private.account_lifecycle_release_gates' in line for line in seed)
        self.admin.query('\n'.join(seed))
        eq(call(self.first, 'common_account_deletion_release_gate')['managed_auth_delete']['state'], 'open', 'synthetic gate')
        self.note('synthetic_gate', 'original blocked; completion fixture test mode only')

    def plan(self, f, mode):
        q = self.admin.query
        part = uid(str(uuid4()))
        text = 'synthetic local hold'
        sha = hashlib.sha256(text.encode()).hexdigest()
        with self.db("manual-case-" + mode, a.API) as api:
            api.query(a.claims(f['user'], f['session']))
            rid = api.query(f"""SELECT reservation_id FROM postona_x_resv.create_batch({lit(f['x'])},{part},1,'manual_exact',NULL,
                jsonb_build_array(jsonb_build_object('draft_id','manual:'||{part}::text,'scheduled_at',clock_timestamp()+interval '30 hours',
                 'body',{lit(text)},'consent',jsonb_build_object('confirmed',true,'content_sha256','{sha}'))));""")
        rid = uid(rid)
        if mode == 'planned':
            return rid
        q(f"""UPDATE postona_x_resv.reservations SET scheduled_at=now()-interval '2 minutes',consent_scheduled_at=now()-interval '2 minutes',
             expires_at=now()+interval '4 hours' WHERE id={rid};""")
        with self.db('manual-' + mode, a.WORKER) as worker:
            lease = worker.query(f"SELECT lease_token FROM postona_x_resv.claim_due('h1-m10',450,30) WHERE reservation_id={rid};")
            assert lease
            if mode == 'uncertain':
                verdict = worker.query(f"SELECT verdict FROM postona_x_resv.pre_publish_check_bound({rid},{uid(lease)});")
                eq(verdict, 'OK', 'dry-pre-send')
                worker.query(f"SELECT postona_x_resv.finish({rid},{uid(lease)},'uncertain',NULL,'TIMEOUT');")
                eq(q(f"select status from postona_x_resv.reservations where id={rid};"), 'uncertain', 'uncertain')
            return rid


    def inspect(self, f):
        """Discover every stored application table and every live column at each checkpoint.
        The database returns only totals, column names and opaque comparison digests.
        Scan composite / json / array values as well as typed IDs. No row images leave PG.
        """
        db = self.admin.query
        target = dict(user=f["user"], space=f['brand'], x=f['x'], threads=f['threads'], session=f['session'])
        values = list(dict.fromkeys(target.values()))
        table_sql = """select json_agg(json_build_array(format('%I.%I',n.nspname,c.relname),jsonb_agg_dummy.cols))
           from pg_class c join pg_namespace n on n.oid=c.relnamespace
           cross join lateral (select array_agg(a.attname order by a.attnum) cols from pg_attribute a
               where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped) jsonb_agg_dummy
           where n.nspname !~ '^pg_' and n.nspname<>'information_schema'
             and c.relkind in ('r','p','m','f') and c.relpersistence!='t';"""
        tables = sorted(parse(db(table_sql)))
        assert not any(len(v) < 7 for v in values)
        catalog = {name:cols or [] for name, cols in tables}
        if not hasattr(self, 'shape'):
            self.shape = catalog
            self.result['columns'] = {name:cols for name, cols in tables}
            self.save()
        assert self.shape == catalog
        arr = "ARRAY[" + ",".join(lit(v) for v in values) + "]::text[]"
        sqls = []
        for name, columns in tables:
            sqls.append(f"""SELECT {lit(name)} as tab,
               json_object_agg(k.col,k.n ORDER BY k.col) as hits, min(k.nrows) AS matched,
               min(k.digest) as checksum
              FROM (WITH matched AS MATERIALIZED (
                 SELECT to_jsonb(q) AS j FROM ONLY {name} AS q
                   WHERE EXISTS(SELECT FROM unnest({arr}) id WHERE strpos(to_jsonb(q)::text,id)>0)
               ), cells AS (
                 SELECT a.key as col,count(*) n FROM matched m,LATERAL jsonb_each(m.j) a
                   WHERE EXISTS(SELECT FROM unnest({arr}) id WHERE strpos(a.value::text,id)>0)
                   GROUP BY a.key
               ), total AS (
                 SELECT count(*) AS nrows,md5(string_agg(j::text,'' ORDER BY j::text COLLATE "C")) digest
                 FROM matched
               ) SELECT cells.*,total.* FROM cells CROSS JOIN total) k HAVING count(*)>0""")
        raw = db('SET statement_timeout=\'24s\';\nSELECT coalesce(jsonb_object_agg(z.tab,jsonb_build_array(z.hits,z.matched,z.checksum)),\'{}\') FROM (' +
               ' UNION ALL '.join(sqls) + ') z;')
        return parse(raw)

    def matchset(self, f):
        return {k:{'columns': x[0], 'rows': x[1]} for k, x in self.inspect(f).items()}

    def refresh_hold(self, f):
        acc = lit(f['x'])
        q = self.admin.query
        q(f"""INSERT INTO public.x_account_refresh_state_v2(social_account_id) VALUES({acc}) ON CONFLICT(social_account_id) DO NOTHING;
          UPDATE public.x_account_refresh_state_v2 st SET status='refreshing',
          lease_token=gen_random_uuid(),lease_kind='postona',lease_operation_id=gen_random_uuid(),
          lease_post_id=NULL,lease_post_attempt=NULL,lease_attempt_id=NULL,leased_at=clock_timestamp(),
          account_updated_at=s.updated_at,leased_brand_id=s.brand_id,leased_platform_user_id=s.platform_user_id,
          leased_oauth_client_ref=s.oauth_client_ref,leased_access_secret_id=s.vault_access_token_secret_id,
          leased_refresh_secret_id=s.vault_refresh_token_secret_id,last_error_code=NULL
          FROM public.social_accounts s WHERE st.social_account_id=s.id AND s.id={acc};""")
        eq(q(f"SELECT status FROM public.x_account_refresh_state_v2 WHERE social_account_id={acc};"), 'refreshing', 'refresh-seed')

    def pending_threads(self, f, active=False):
        status = "publishing" if active else "uncertain"
        result = "NULL" if active else "'PUBLISH_OUTCOME_UNKNOWN'"
        return uid(self.admin.query(f"""INSERT INTO public.threads_manual_publish_attempts
           (social_account_id,brand_id,requested_by,idempotency_key,post_text,text_sha256,status,container_id,error_code)
           VALUES({lit(f['threads'])},{lit(f['brand'])},{uid(f['user'])},gen_random_uuid(),'synthetic test only',
             encode(sha256('synthetic test only'::bytea),'hex'),'{status}','150000000000000',{result})
           RETURNING id;"""))

    def expire(self, op, extra=None):
        # Synthetic clock fixture, only expires the selected throwaway claims.
        ops = ','.join(node.split(',')[-1] for node in op)
        self.admin.query(f"""UPDATE private.account_lifecycle_operations
           SET owner_lease_expires_at=clock_timestamp()-interval '1 second'
           WHERE id in ({ops}) AND status='in_progress';""")
        if extra:
            self.admin.query(f"UPDATE public.social_mobile_account_deletions SET lease_expires_at=now()-interval '1 second' WHERE user_id={extra} AND lease_token IS NOT NULL;")


    def column_23(self):
        return self.admin.query("SELECT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='postona_threads_resv' AND table_name='reservations' AND column_name='issued_for_lease');")=='t'

    def check_24(self, expected):
        eq(self.column_23(),expected,'23-presence')
        self.acl_check()
        for fn,sig in [(threads,5),(erase,5),(withdraw,3)]:
            proc='public.'+fn+'('+','.join(['uuid']*sig)+')'
            assert self.first.query(f"select has_function_privilege(current_user,'{proc}','execute');")=='t'

    def extra_23(self):
        # Isolate the three extra actors from the original 26. Use fresh people and retry after a crash.
        original=self.shape
        for tag, actor in [('populated','extraRow'),('absent','extraDown'),('restored','extraUp')]:
            if tag!='populated':
                path,=(candidate/('down' if tag=='absent' else '.')).glob('23_*.sql')
                self.psql('step23-'+tag,'-f',path,role=owner)
                # Re-discover the schema after DDL. Check the entire delta, not just the column count.
                del self.shape
                self.inspect(self.control)
                wanted={t:list(cols) for t,cols in original.items()}
                if tag=='absent':
                    wanted['postona_threads_resv.reservations'].remove('issued_for_lease')
                eq(self.shape,wanted,'columns-'+tag)
            self.check_24(tag!='absent')
            self.extra_tag=tag
            f=self.fixture_data[actor]
            self.stage('case-23-'+tag,lambda:self.case('account-T',f))
            assert not self.errors and self.case_data['verdict']=='PASS',tag
            eq(self.case_data['phase_calls']['erase_calls'],1,'erase-'+tag)
            self.note('checked-23-'+tag,dict(column=tag!='absent',completed=True,all_three_owned_calls=True))
        eq(self.shape,original,'restored-columns')
        self.extra_tag=None

    def seed_marked_row(self, f):
        # A local synthetic worker lease; never call a credential adapter or issue a network request.
        q=self.admin.query
        key=uid(q(f"""INSERT INTO postona_threads_resv.reservations(user_id,brand_id,social_account_id,client_request_id,body,content_sha256,scheduled_at,bound_lifecycle_version)
    SELECT {self.u},{lit(f['brand'])},{lit(f['threads'])},gen_random_uuid(),'synthetic',postona_x_resv.sha256_hex('synthetic'),clock_timestamp()-interval '1 minute',lifecycle_version
    FROM public.common_accounts WHERE user_id={self.u} RETURNING id;"""))
        eq(q(f"""select count(*) from postona_threads_resv.claim_due('postona-threads-worker',120,1)
            where reservation_id={key};"""),'1','threads-synthetic-claim')
        # Set only the marker, as a local fixture. Settle this lease before deletion.
        eq(q(f"""update postona_threads_resv.reservations set issued_for_lease=lease_token
            where id={key} and status='claimed' and lease_token is not null
            returning issued_for_lease=lease_token;"""),'t','23-marker')
        eq(q(f"""update postona_threads_resv.reservations set status='failed', outcome_code='SYNTHETIC_ONLY',
            lease_token=null,lease_expires_at=null where id={key}
            returning issued_for_lease is not null;"""),'t','23-retained')
        self.case_data['marker_before']=1
        self.save()
        return key

    def run_matrix(self):
        q = self.admin.query
        self.note('world', dict(up=len(self.result['product_inputs']) // 2,
                          x_guard=sum(x['name'].startswith('world-') for x in self.result['stages']),
                          pg=int(q('show server_version_num;'))))
        self.errors = []
        self.control = self.fixture_data['other']
        # Include an actual active stock for every fixture, including the unrelated person.
        for key in ('other', *self.fixture_additional):
            who = uid(self.fixture_data[key]['user'])
            q(f"insert into public.tracked_stocks(user_id) values ({who});")
            eq(q(f"select count(*) from public.tracked_stocks where user_id={who} and is_active;"),'1','active-stock')
        self.prepared = self.inspect(self.control)
        self.note('catalog', {'tables': len(self.shape), 'columns': sum(map(len, self.shape.values())), 'control': sorted(self.prepared)})
        self.allow_fixture()
        order = ['service-T', 'service-X1', 'service-X2', 'service-AI',
               'account-T', 'account-X1', 'account-X2', 'account-AI', 'stale', 'contend', 'pending', 'refresh', 'publishing']
        order += ['handoff-T', 'handoff-AI', 'handoff-K', 'parent-T', 'parent-AI',
                  'parent-only', 'cancelled', 'single', 'wrong-context', 'deadline', 'expiry-wait', 'oracles', 'provider-wait']
        assert len(order) == 26 == len(self.fixture_additional) - 4


        for actor, label in zip(self.fixture_additional, order):
            f = self.fixture_data[actor]
            self.stage('case-' + label, lambda:self.case(label, f))
        self.note('matrix_errors', self.errors)
        assert not self.errors, 'matrix'
        self.note('baseline_26',dict(passed=sum(self.result['checks'][k]['verdict']=='PASS' for k in order),cases=order))
        assert self.result['checks']['baseline_26']['passed']==26
        self.extra_23()

    def case(self, label, f):
        self.label = label
        self.case_data = {'phase': 'seed'}
        key = ('extra23-'+self.extra_tag) if getattr(self,'extra_tag',None) else label
        assert key not in self.result['checks']
        self.result['checks'][key] = self.case_data
        self.save()
        self.f = f
        self.u = uid(f['user'])
        self.pre_other = self.inspect(self.control)
        self.pre_side = self.neighbor(f)
        self.api_hits = Counter()
        self.rid = None
        assert len(self.pre_other) > 4
        self.previous_ops = []
        try:
            if label.startswith(('service-', 'account-')):
                self.retry_case(f, label)
            elif label == 'stale':
                self.takeover(f)
            elif label == 'contend':
                self.compete(f)
            elif label in ('pending', 'publishing', 'refresh'):
                self.refusal(f, label)
            else:
                self.handoff(f, label)
        except Exception as ex:
            self.errors.append(label)
            reason = str(ex).splitlines()[0]
            self.case_data['exception'] = type(ex).__name__
            self.case_data['at_line'] = re.sub('[^a-zA-Z0-9_.-]', '_', reason[:65]) if isinstance(ex, (TypeError, AttributeError, KeyError, NameError, ValueError)) and not re.search('[0-9a-f-]{12,}', reason, re.I) else ''
            if type(ex) == AssertionError and re.fullmatch('[a-zA-Z0-9_ .:-]{1,70}', reason):
                self.case_data['exception'] = reason
            self.case_data['verdict'] = 'FAIL'
            self.case_data['at'] = [f.lineno for f in traceback.extract_tb(ex.__traceback__) if f.filename == str(Path(__file__))]
            # Save only table/column counts; isolate failures to the current actor.
            self.save()
            if self.admin.process.poll() is None:
                self.admin.query('ROLLBACK;')
            for db in [self.first, self.second]:
                if db.process.poll() is not None:
                    fresh = self.stack.enter_context(self.db('replacement-' + label + ('-s' if db == self.first else '-p')))
                    fresh.query('SET ROLE service_role;')
                    if db == self.first:
                        self.first = fresh
                    else:
                        self.second = fresh
                else:
                    db.query("ROLLBACK;")
        else:
            self.case_data['verdict'] = 'FAIL' if label in self.errors else 'PASS'
        self.case_data['other_person_unchanged'] = self.pre_other == self.inspect(self.control)
        self.case_data['phase_calls'] = dict(self.api_hits)
        if not label.startswith('account-') and label not in ('handoff-K', 'single'):
            self.case_data['sibling_unchanged'] = self.neighbor(f) == self.pre_side
            if not self.case_data['sibling_unchanged']: self.errors.append(label + '-sibling')
        if not self.case_data['other_person_unchanged']:
            self.errors.append(label + '-other')
        self.save()

    def phase(self, k):
        self.case_data['phase'] = k
        self.save()

    def neighbor(self, f):
        user = uid(f['user'])
        return self.admin.query(f"""select jsonb_build_array(
           (select md5(to_jsonb(z)::text) from public.profiles z where id={user}),
           (select md5(to_jsonb(z)::text) from public.service_entitlements z where user_id={user} and service_key='kabumori'),
           (select md5(to_jsonb(z)::text) from public.tracked_stocks z where user_id={user}),
           exists(select 1 from auth.users where id={user}));""")


    def retry_case(self, f, label):
        route, where = label.split('-')
        account = (route == 'account')
        marker = self.seed_marked_row(f) if getattr(self,'extra_tag',None)=='populated' else None
        self.rid = self.plan(f, 'uncertain')
        self.tid = self.pending_threads(f)
        self.planned = self.plan(f, 'planned')
        self.note('seed_checks', 'X uncertain and planned; Threads unresolved without any real post')
        self.phase("attempt1")
        s = self.first
        ctx = self.acquire(s, f, account)
        self.serve(s, f, ctx, where)
        eq(self.pre_other, self.inspect(self.control), 'neighbor-at-cut')
        self.phase("resumed")
        # A process crash has no finally handler. Age exactly the successful claims.
        self.expire([ctx[k] for k in ('parent_op', 'operation') if ctx[k]], self.u)
        again = self.acquire(self.second, f, account, True)
        eq(again['operation'], ctx['operation'], 'same-service')
        eq(again['parent_op'], ctx['parent_op'], 'same-parent')
        assert again['owner'] != ctx['owner']
        self.serve(self.second, f, again, None)
        self.phase('ended')
        self.final(f, account, again)
        if marker:
            remaining=self.admin.query(f"select count(*) from postona_threads_resv.reservations where id={marker} or user_id={self.u};")
            eq(remaining,'0','reservation-after')
            self.case_data['marker_rows_after']=0
            self.save()


    def drop_point(self, at, stop_at, f, ctx):
        if at != stop_at:
            return
        self.phase("stopped-" + at)
        adm = self.admin.query
        u = uid(f['user'])
        oid = ctx['operation'].split(',')[-1]
        eq(adm(f"select status from private.account_lifecycle_operations where id={oid};"), 'in_progress', 'no-success')
        self.case_data['entitlement_status'] = adm(f"select status from public.service_entitlements where user_id={self.u} and service_key='x_autopost';")
        eq(adm(f"select status from public.service_entitlements where user_id={u} and service_key='x_autopost';"), 'deleting', 'no-end')
        if ctx['parent_op']:
            eq(adm("select status from private.account_lifecycle_operations where id=" + ctx['parent_op'].split(',')[-1] + ";"), 'in_progress', 'parent-not-done')
        eq(self.pre_side, self.neighbor(f), 'sibling-before-end')
        eq(adm(f"select count(*) from public.social_accounts where id={lit(f['threads'])};"), '0', 'threads-gone')
        eq(adm(f"select count(*) from public.social_accounts where id={lit(f['x'])};"), '1' if at in ['T', 'X1'] else '0', 'x-boundary')
        eq(adm(f"select count(*) from postona_ai.plans_v2 where user_id={u};"), '0' if at == 'AI' else '1', 'plan-boundary')
        if at in ('X1', 'X2'):
            eq(adm(f"select state from public.social_mobile_account_deletions where user_id={u};"),
               'started' if at == 'X1' else 'purged', 'saga-boundary')
        if at == 'X1':
            eq(adm(f"select count(*) from postona_x_resv.reservations where id={self.rid} and status='uncertain';"), '1', 'pending-evidence')
        self.case_data['cut'] = at
        self.case_data['pre_completion'] = 'in_progress'
        self.case_data['witness_at_cut'] = self.proof(f)
        eq(self.case_data['witness_at_cut'], int(at in ('X2', 'AI')), 'x-witness-at-cut')
        self.case_data['threads_evidence_at_cut'] = self.proof(f, 'threads')
        eq(self.proof(f, 'threads'), 1, 'threads-witness-at-cut')
        if at in ('T', 'X1'):
            self.case_data['planned_status'] = adm(f"SELECT status FROM postona_x_resv.reservations WHERE id={self.planned};")
            eq(self.case_data['planned_status'], 'planned' if at == 'T' else 'cancelled', 'planned-boundary')
        elif at == 'X2' or at == 'AI':
            eq(adm(f"SELECT count(*) FROM postona_x_resv.reservations WHERE id={self.planned};"), '0', 'cancelled-not-left')
        self.save()
        return True

    def proof(self, f, provider='x'):
        original = self.rid if provider == 'x' else self.tid
        return int(self.admin.query(f"""SELECT count(*) FROM postona_ai.unconfirmed_posts_v2 WHERE reservation_id={original}
            AND provider='{provider}' AND subject_sha256=public.social_mobile_account_deletion_subject({uid(f['user'])})
            AND expires_at-recorded_at=interval '90 days';"""))

    def final(self, f, account, ctx):
        q = self.admin.query
        svc = ctx['operation'].split(',')[-1]
        eq(q(f"SELECT status FROM private.account_lifecycle_operations where id={svc};"), 'completed', 'service-result')
        eq(q(f"SELECT count(*) FROM auth.users where id={self.u};"), '0' if account else '1', 'login-state')
        if not account:
            self.case_data['sibling_unchanged'] = self.neighbor(f) == self.pre_side
        self.case_data['witness_after'] = self.proof(f)
        eq(q(f"select count(*) from public.tracked_stocks where user_id={self.u} and is_active;"),
           '0' if account else '1', 'stock-lifecycle')
        self.case_data['threads_witness_after'] = self.proof(f, 'threads')
        eq(self.case_data['threads_witness_after'], 1, 'threads-proof')
        eq(q(f"SELECT count(*) FROM postona_ai.unconfirmed_posts_v2 WHERE subject_sha256=public.social_mobile_account_deletion_subject({self.u});"), '2', 'no-duplicate-proof')
        self.case_data['residual'] = self.matchset(f)
        public_kept = {'public.tracked_stocks', 'auth.users', 'auth.sessions', 'auth.identities', 'public.profiles', 'public.common_accounts',
                     'public.service_entitlements', 'private.account_lifecycle_operations'}
        if account: eq(set(self.case_data['residual']), set(), 'linked-account')
        else:
            eq(set(self.case_data['residual']), public_kept, 'unknown-service-reference')
            eq(self.case_data['residual']['public.service_entitlements']['rows'], 2, 'two-services')
        self.save()
        eq(self.api_hits['purge'], 1, 'purge-once')
        eq(self.api_hits['fake_x_revoke'], 1, 'external-once')
        eq(self.api_hits['finish'], 1, 'end-once')
        eq(self.api_hits['erase_calls'], 1 + int(self.label.endswith('-AI')), 'erase-replay')
        eq(self.case_data['witness_after'], 1, 'witness')
        if account:
            eq(q(f"SELECT count(*) FROM private.account_lifecycle_operations where id={ctx['parent_op'].split(',')[1]} and status='completed' and user_id is null;"), '1', 'parent-result')
        else:
            eq(self.case_data['sibling_unchanged'], True, 'sibling')
            call(self.first, 'begin_service_deletion', self.u + ",'x_autopost'", 'already_ended')

    def acquire(self, s, f, account, again=False):
        q = self.admin.query
        user = uid(f['user'])
        version = q(f"SELECT lifecycle_version FROM public.common_accounts WHERE user_id={user};")
        op = parent_args = None
        if account:
            parent = call(s, 'begin_common_account_deletion', user + ',' + version, ('in_progress' if again else 'started'))
            op = user + ',' + uid(parent['operation_id'])
            parent_lease = call(s, 'claim_common_account_deletion', op, 'acquired')
            parent_args = op + ',' + uid(parent_lease['lease'])
        state = call(s, 'begin_service_deletion', user + ",'x_autopost'", ("in_progress" if again else "started"))
        own = user + ",'x_autopost'," + uid(state['operation_id'])
        claimed = call(s, 'claim_service_deletion', own + (',' + parent_args[len(user) + 1:] if account else ''), 'acquired')
        args = own + ',' + uid(claimed['lease'])
        return dict(user=user, operation=own, owner=args, parent=parent_args, parent_op=op, account=account)

    def serve(self, s, f, ctx, cut):
        if self.threads(s, f, ctx, cut):
            return
        self.social(s, f, ctx, cut)

    def threads(self, s, f, ctx, cut):
        user = self.u
        args = ctx['owner']

        def renew():
            if ctx['parent']:
                call(s, 'renew_common_account_deletion_claim', ctx['parent'], 'owned')
            call(s, 'renew_service_deletion_claim', args, 'owned')
        submit = lambda key:call(s, 'record_owned_service_deletion_provider_result', args + ',' + key, 'recorded')
        call(s, 'common_account_service_end_result', user)
        platforms = call(s, 'common_account_provider_snapshot', user)['platforms']
        if 'threads' in platforms:
            call(s, 'acknowledge_owned_remote_unverified', args + ",ARRAY['threads']::text[]", 'recorded')
        renew()
        th = call(s, threads, owned_args(ctx))
        assert th['outcome'] == 'local_removed_remote_unverified'
        if self.drop_point('T', cut, f, ctx):
            return True
        renew()
        submit("'threads','local_removed_remote_unverified'")
        if 'threads' not in platforms and self.label == 'stale':
            # Already removed and no durable answer yet. Model explicit consent on retry.
            self.case_data['replayed_consent'] = True
            call(s, 'acknowledge_owned_remote_unverified', args + ",ARRAY['threads']::text[]", 'recorded')
        renew()

    def social(self, s, f, ctx, cut):
        user = self.u
        args = ctx['owner']

        def renew():
            if ctx['parent']:
                call(s, 'renew_common_account_deletion_claim', ctx['parent'], 'owned')
            call(s, 'renew_service_deletion_claim', args, 'owned')
        submit = lambda key:call(s, 'record_owned_service_deletion_provider_result', args + ',' + key, 'recorded')
        scope = 'social_only'
        saga = 'social_mobile_account_deletion_'
        renew()
        eq(call(s, saga + 'preview', user)['scope'], scope, 'scope')
        eq(call(s, saga + 'x_precheck', user)['non_x_accounts'], 0, 'non-x')
        call(s, saga + 'record', user + ",'requested',NULL")
        xstate = call(s, saga + 'acquire', user + ",'social_only',false", 'acquired')
        xa = user + ',' + uid(xstate['lease'])

        def lane(name, *arg):
            return call(s, saga + name, xa, *arg)
        stopped = lane("stop_x", ('not_applicable' if xstate['state'] == 'purged' else 'stopped'))
        if self.drop_point('X1', cut, f, ctx):
            return
        if xstate['state'] == 'started':
            # Opaque synthetic values stay inside PostgreSQL. The local stand-in reports success;
            # it has no provider client, and no transport sends or returns credential bytes.
            marked = s.query(f"""with fake as (select public.social_mobile_account_deletion_credentials({xa}) as z)
          select public.social_mobile_account_deletion_mark_x_revoked({xa},coalesce((select jsonb_agg(jsonb_build_object(
             'id',c->>'id','access_sha256',encode(sha256(convert_to(c->>'access_token','UTF8')),'hex'),
             'refresh_sha256',encode(sha256(convert_to(c->>'refresh_token','UTF8')),'hex')))
             from fake,jsonb_array_elements(z->'accounts') c where c->>'revoke_required'='true'),'[]'))->>'status';""")
            eq(marked, 'x_revoked', 'synthetic-approval')
            self.api_hits['fake_x_revoke'] += int(s.query(f"select count(*)>0 from public.social_accounts where id={lit(f['x'])};") == 't')
        lane('stop_x', ('not_applicable' if xstate['state'] == 'purged' else 'stopped'))
        # Retrying after a committed purge also issues this RPC. Count physical effects separately.
        has_x = s.query(f"select count(*) from public.social_accounts where id={lit(f['x'])};")
        lane('purge', 'purged')
        self.api_hits['purge'] += int(has_x)
        eq(s.query(f"select count(*) from public.social_accounts where id={lit(f['x'])};"), '0', 'x-absent')
        self.api_hits['purge_calls'] += 1
        if xstate['state'] != 'purged':
            if self.drop_point('X2', cut, f, ctx):
                return
        done = lane('finalize', 'completed')
        eq(done["login_deleted"], False, 'social-only')
        n = stopped.get('x_posts_unconfirmed', 0)
        if n:
            stamp = lit(stopped['x_unconfirmed_snapshot'])
            call(s, 'record_owned_service_deletion_x_unconfirmed', args + ',' + str(n) + ',' + stamp, 'recorded')
            call(s, saga + 'x_unconfirmed_ack', user + ',' + stamp, 'acknowledged')
        submit("'x','done'")
        self.end_service(s, f, ctx, cut)


    def end_service(self, s, f, ctx, cut):
        args = ctx['owner']
        user = self.u
        if ctx['parent']:
            call(s, 'renew_common_account_deletion_claim', ctx['parent'], 'owned')
        call(s, 'renew_service_deletion_claim', args, 'owned')
        eq(call(s, erase, owned_args(ctx))['code'], 'ok', 'erase')
        self.api_hits['erase_calls'] += 1
        if self.drop_point('AI', cut, f, ctx):
            return
        finish = call(s, 'finish_owned_service_deletion', args)
        if finish['status'] != 'ended':
            self.case_data['finish_reason'] = finish.get('reason')
        eq(finish['status'], 'ended', 'finish-result')
        self.api_hits['finish'] += 1
        call(s, 'release_service_deletion_claim', args)
        if ctx['account']:
            self.finish_account(f, ctx['parent_op'], ctx['parent'])


    def finish_account(self, f, op, parent):
        user = uid(f['user'])
        s = self.second
        renew = lambda:call(s, 'renew_common_account_deletion_claim', parent, 'owned')
        renew()
        eq(call(s, withdraw, parent)['status'], 'ended', 'withdraw')
        renew()
        self.note('session', call(s, 'set_owned_common_account_deletion_checkpoint', parent + ",'session_revocation',true")['status'])
        renew()
        self.note('ledger', call(s, 'common_account_ai_ledger_erase', parent)['code'])
        eq(self.result['checks']['ledger'], 'ok', 'ledger-result')
        renew()
        call(s, 'set_owned_common_account_deletion_checkpoint', parent + ",'storage_cleanup',true", 'recorded')
        prepare = lambda:call(s, 'prepare_owned_common_account_auth_delete', parent, 'ready_for_managed_auth_delete')
        prepare()
        prepare()
        eq(self.first.query(f"SELECT public.common_account_ai_ledger_remaining({user});"), '0', 'ledger')
        step = call(s, 'begin_common_account_deletion_external_step', parent + ",'managed_auth_delete'", 'owned')
        assert step['status'] == 'owned'
        # Simulated external Auth provider; only this fixture person and the test auth schema.
        eq(self.admin.query(f"with gone as (DELETE FROM auth.users WHERE id={user} RETURNING 1) select count(*) from gone;"), '1', 'fake-login')
        self.note('login-effect', self.admin.query(f"SELECT status FROM private.account_lifecycle_operations WHERE id={op.split(',')[1]};"))
        last = call(s, 'complete_common_account_deletion', op)
        self.note('account', [last.get('status'), last.get('reason')])
        eq(last['status'], 'completed', 'complete')


    def refusal(self, f, variant):
        q = self.admin.query
        s = self.first
        user = self.u
        if variant == 'pending':
            self.rid = self.plan(f, 'planned')
        if variant == 'publishing':
            self.pending_threads(f, True)
        if variant == 'refresh':
            self.refresh_hold(f)
        self.phase('acquire')
        ctx = self.acquire(s, f, False)
        self.phase('refusal')
        before = self.inspect(f)
        if variant == 'pending':
            data = call(s, erase, owned_args(ctx))
            code = data['code']
            target = 'POSTONA_RESERVATIONS_REMAIN'
        elif variant == 'refresh':
            data = call(s, erase, owned_args(ctx))
            code = data['code']
            target = 'CREDENTIAL_REFRESH_IN_PROGRESS'
        else:
            response = call(s, threads, owned_args(ctx))
            eq(response['outcome'], 'blocked', 'in-flight')
            code = response['code']
            target = 'PUBLISH_IN_FLIGHT'
        self.case_data['reason'] = code
        eq(code, target, 'guard')
        self.snapshot_diff(f, before, 'refused')
        eq(q(f"select status from private.account_lifecycle_operations where id={ctx['operation'].split(',')[-1]};"), 'in_progress', 'pending')
        call(s, 'release_service_deletion_claim', ctx['owner'], 'released')
        eq(self.neighbor(f), self.pre_side, 'other-service')

    def snapshot_diff(self, f, old, name):
        fresh = self.inspect(f)
        diff = sorted(k for k in set(old) | set(fresh) if old.get(k) != fresh.get(k))
        self.case_data[name] = dict(added_or_removed_tables=len(set(old)^set(fresh)), different=diff)
        self.save()
        eq(len(diff), 0, name)


    def common(self, s, again=False):
        version = self.admin.query(f"SELECT lifecycle_version FROM public.common_accounts WHERE user_id={self.u};")
        answer = call(s, 'begin_common_account_deletion', self.u + ',' + version,
                      'in_progress' if again else 'started')
        op = self.u + ',' + uid(answer['operation_id'])
        row = call(s, 'claim_common_account_deletion', op, 'acquired')
        return op + ',' + uid(row['lease'])

    def predicate_examples(self, f):
        """Mutation oracles are pure deadline computations on throwaway rows.
        No variant is ever installed as a cleanup RPC. Each comparison is rolled back.
        """
        self.phase('observation')
        s, q = self.first, self.admin.query
        ctx = self.acquire(s, f, True)
        args = owned_args(ctx)
        child_id = ctx['operation'].split(',')[-1]
        parent_id = ctx['parent_op'].split(',')[-1]
        src = up.read_text()
        start = src.index('CREATE FUNCTION postona_ai.lock_cleanup_owner_v2(')
        guard = src[start:src.index('REVOKE ALL ON FUNCTION',start)]
        assert 'DELETE FROM' not in guard and 'UPDATE private.' not in guard
        observed = {}
        self.case_data['checks_removed'] = observed
        def alter_field(pos):
            parts=args.split(',')
            parts[pos]='gen_random_uuid()'
            return ','.join(parts)

        def omitted(name, check, params, replacement='', subject=f):
            self.phase(name)
            before = self.inspect(subject)
            res = call(s, erase, params)
            eq(res['code'], refused, name+'-real')
            self.snapshot_diff(subject, before, 'real-'+name)
            assert guard.count(check) == 1, name
            # The unmodified entry point must refuse this request. A condition deleted
            # in the read-only oracle must change its answer for the same fixture.
            query_args = params + ",'ai'"
            target = 'pg_temp.deadline_' + name
            oracle = guard.replace(check, replacement, 1).replace('postona_ai.lock_cleanup_owner_v2(',target+'(',1)
            q('BEGIN;')
            try:
                q(oracle)
                verdict = q(f'SELECT {target}({query_args}) IS NOT NULL;')
            finally:
                q('ROLLBACK;')
            observed[name] = verdict == 't'
            self.snapshot_diff(subject, before, 'oracle-'+name)
            self.save()

        omitted('operation_child','id=p_operation_id AND ',alter_field(1))
        omitted('owner_child',' OR child.owner_lease IS DISTINCT FROM p_lease',alter_field(2))
        omitted('operation_parent','id=coalesce(p_account_operation_id,p_operation_id) AND ',alter_field(3))
        omitted('owner_parent',' OR parent.owner_lease IS DISTINCT FROM coalesce(p_account_lease,p_lease)',alter_field(4))
        q(f"UPDATE private.account_lifecycle_operations SET status='aborted', finished_at=clock_timestamp() WHERE id={child_id};")
        omitted('child_state'," AND status='in_progress' FOR UPDATE",args)
        q(f"UPDATE private.account_lifecycle_operations SET status='in_progress', finished_at=NULL WHERE id={child_id};")
        self.expire([ctx['parent_op']])
        omitted('check_clock',' OR deadline <= clock_timestamp()',args)
        omitted('earlier_parent','least(deadline,child.owner_lease_expires_at)',args,'child.owner_lease_expires_at')
        # The shape check matters on a standalone deletion. In an account case the
        # parent/child claim comparison is also sufficient to refuse this partial pair.
        x = self.fixture_data["extraShape"]
        side = self.acquire(s,x,False)
        omitted('parent_pair',' OR (p_account_operation_id IS NULL) <> (p_account_lease IS NULL)',
                owned_args(side).rsplit(',',1)[0]+',gen_random_uuid()', subject=x)
        assert len(observed) == 8 and all(observed.values()),'omission-not-caught'


    def wait_examples(self, f):
        # Additional regression: release a workspace wait *after* the approved clock window.
        s, q = self.first, self.admin
        ctx = self.acquire(s, f, False)
        oid = ctx['operation'].split(',')[-1]
        q.query(f"update private.account_lifecycle_operations set owner_lease_expires_at=clock_timestamp()+interval '2 seconds' where id={oid};")
        before = self.inspect(f)
        with self.db('provider-lock-holder') as holder:
            holder.query("BEGIN;")
            try:
                holder.query(f"select id from public.social_accounts where id={lit(f['threads'])} for update;")
                s.send('select public.'+threads+'('+owned_args(ctx)+');')
                wait_for_lock(q,s,holder)
                q.query(f"select pg_sleep(greatest(0,extract(epoch FROM (owner_lease_expires_at-clock_timestamp()))+0.04)) from private.account_lifecycle_operations where id={oid};")
            finally:
                holder.query("COMMIT;")
        eq(parse(s.receive())['code'],refused,'expired-inside-erase')
        self.snapshot_diff(f,before,'expired-no-effect')
        self.case_data['workspace_wait_rolled_back']=True

    def waited_deadline(self, f):
        # A clock supplied by the fixture only; expiry occurs while the RPC is waiting on the real row.
        s, q = self.first, self.admin
        t = self.stack.enter_context(self.db("clock-observer"))
        ctx = self.acquire(s, f, False)
        oid = ctx['operation'].split(',')[-1]
        q.query(f"update private.account_lifecycle_operations set owner_lease_expires_at=clock_timestamp()+interval '2 seconds' where id={oid};")
        before = self.inspect(f)
        q.query("BEGIN;")
        try:
            q.query(f"select id from private.account_lifecycle_operations where id={oid} for update;")
            s.send("select public."+threads+"("+owned_args(ctx)+");")
            wait_for_lock(t, s, q)
            q.query(f"select pg_sleep(greatest(0,extract(epoch FROM (owner_lease_expires_at-clock_timestamp()))+0.05)) from private.account_lifecycle_operations where id={oid};")
        finally:
            q.query("COMMIT;")
        eq(parse(s.receive())['code'],refused,'expired-during-wait')
        self.snapshot_diff(f, before, 'late-no-effect')
        self.case_data['deadline_wait']=True

    def handoff(self, f, label):
        if label == 'provider-wait':
            return self.wait_examples(f)
        if label == 'oracles':
            return self.predicate_examples(f)
        if label=='expiry-wait':
            return self.waited_deadline(f)

        """B3 extension. All operations use separate synthetic people and local sessions."""
        s, t = self.first, self.second
        u = self.u
        if label == 'single':
            eq(call(s, 'withdraw_kabumori_service', u)['status'], 'ended', 'standalone')
            eq(call(s, 'withdraw_kabumori_service', u)['status'], 'already_ended', 'single-repeat')
            eq(self.admin.query(f"select count(*) from public.profiles where id={u};"), '0', 'single-ended')
            return

        def unchanged(fn, params, step):
            baseline = self.inspect(f)
            sibling = self.neighbor(f)
            reply = call(s, fn, params)
            eq(reply.get('code', reply.get('status')), refused, step)
            self.snapshot_diff(f, baseline, step)
            eq(self.neighbor(f), sibling, step+'-profile')
            self.case_data.setdefault('no_change', []).append(step)

        def parent_id(args):
            return ','.join(args.split(',')[:2])

        def replace_at(args, ix, value):
            fields = args.split(',')
            fields[ix] = value
            return ','.join(fields)

        if label == 'cancelled':
            before = self.neighbor(f)
            prev = self.common(s)
            call(s, 'release_common_account_deletion_claim', prev)
            call(t, 'abort_common_account_deletion', parent_id(prev), 'aborted')
            unchanged(withdraw, prev, 'cancelled-before-profile')
            eq(self.neighbor(f), before, 'continue-other-service')
            return

        parent_only = label in ('handoff-K', 'parent-only')
        common = parent_only or label.startswith('parent-')
        fn = withdraw if label == 'handoff-K' else erase if label.endswith('AI') else threads
        if parent_only:
            if fn == threads:
                # Exercise the residual-adapter path only after a real completed service end.
                child = self.acquire(s, f, False)
                self.serve(s, f, child, None)
                eq(call(s,'begin_service_deletion',u+",'x_autopost'")['status'], 'already_ended', 'no-service')
            original = self.common(s)
            current = self.u + ',' + ','.join(original.split(',')[1:]) + (',NULL::uuid,NULL::uuid' if fn==threads else '')
            work = parent_id(original)
        else:
            ctx = self.acquire(s, f, common)
            current = owned_args(ctx)
            original = ctx['parent'] if common else ctx['owner']
            work = ctx['parent_op'] if common else ctx['operation']
        if label == 'wrong-context':
            for ix, field in enumerate(('person','operation','lease')):
                value = uid(self.control['user']) if ix == 0 else uid(uuid4().hex)
                for action in (threads,erase):
                    unchanged(action, replace_at(current, ix, value), field+'-'+action)
            unchanged(threads, replace_at(current, 4, 'gen_random_uuid()'), 'incomplete-parent')
            return

        self.phase('before')
        for ix in range(3):
            arg = uid(self.control['user']) if ix==0 else 'gen_random_uuid()'
            unchanged(fn, replace_at(current, ix, arg), 'binding-'+str(ix))
        if common and not parent_only:
            unchanged(fn, replace_at(current, 3, 'gen_random_uuid()'), 'wrong-parent-op')
            unchanged(fn, replace_at(current, 4, 'gen_random_uuid()'), 'wrong-parent-owner')
            unchanged(fn, current.rsplit(',',2)[0] + ',NULL::uuid,NULL::uuid', 'missing-parent')
            if fn == erase:
                unchanged(fn, original+',NULL::uuid,NULL::uuid','no-service-in-account')
        self.expire([work])
        unchanged(fn, current, 'expired')
        if label == 'deadline':
            return
        if common:
            successor = self.common(t, True)
            valid = successor if fn==withdraw else (successor+',NULL::uuid,NULL::uuid' if parent_only
                    else ','.join(current.split(',')[:3]+successor.split(',')[1:]))
        else:
            again = self.acquire(t, f, False, True)
            successor = again['owner']
            valid = owned_args(again)
        assert successor!=original
        unchanged(fn, current, 'replaced')
        self.phase('during')
        oid = work.split(',')[-1]
        self.admin.query(f"UPDATE private.account_lifecycle_operations SET owner_lease_expires_at=clock_timestamp()+interval '2 seconds' WHERE id={oid};")
        t.query('BEGIN;')
        done = call(t, fn, valid)
        if fn==threads:
            eq(done['code'], 'ALREADY_REMOVED' if parent_only else 'LOCAL_REMOVED', 'valid-threads')
        elif fn==erase:
            eq(done['code'], 'ok', 'valid-ai')
        else:
            eq(done['status'], 'ended', 'valid-single')
        # Both connections are in the real ownership workflow. B calls claim
        # while A is still holding the rows; even expiry cannot skip the wait.
        claim = 'claim_common_account_deletion' if common else 'claim_service_deletion'
        next_args = work if common else ctx['operation']
        # Common claims use the statement's transaction timestamp. Submit after
        # the actual expiry while the prior transaction still holds the lock.
        self.admin.query(f"select pg_sleep(greatest(0,extract(epoch FROM (owner_lease_expires_at-clock_timestamp()))+0.05)) from private.account_lifecycle_operations where id={oid};")
        s.send("select public." + claim + "(" + next_args + ");")
        wait_for_lock(self.admin, s, t)
        t.query('COMMIT;')
        next_call = parse(s.receive())
        eq(next_call['status'], 'acquired', 'deferred-claim')
        assert uid(next_call['lease']) != successor.split(',')[-1]
        self.case_data['waited_for_commit'] = True
        self.case_data['successor_claim'] = next_call['status']
        self.phase('after')
        unchanged(fn, valid, 'old-after')
        if fn == withdraw:
            eq(self.admin.query(f"select count(*) from public.profiles where id={u};"), '0','profile-removed')
        if fn == erase:
            eq(self.admin.query(f"select count(*) from postona_ai.plans_v2 where user_id={u};"), '0','ai-cleared')
        if fn == threads:
            eq(self.admin.query(f"select count(*) from public.social_accounts where id={lit(f['threads'])};"),'0','threads-cleared')
        self.case_data['effects'] = 1

    def takeover(self, f):
        s, t = self.first, self.second
        u = self.u
        self.phase('old-owner')
        a1 = self.acquire(s, f, False)
        call(s, 'renew_service_deletion_claim', a1['owner'], 'owned')
        # Pause this authorised provider step. Only the fixture clock and the replacement change.
        self.expire([a1['operation']])
        self.phase('new-owner')
        a2 = self.acquire(t, f, False, True)
        eq(a1['operation'], a2['operation'], 'same-work')
        assert a1['owner'] != a2['owner']
        old = a1['owner']
        before = self.inspect(f)
        # Test the already authorised cleanup transition across a handoff after a successful renewal.
        # Both synthetic server actors use the same registered service_role, never a real login.
        self.phase('in-flight-at-handoff')
        eq(call(t, 'renew_service_deletion_claim', a2['owner'])['status'], 'owned', 'fence-new')
        before = self.inspect(f)
        race = call(s, threads, owned_args(a1))
        self.case_data['crossing'] = {'outcome': race['outcome'], 'code': race['code'],
                                    'accounts_before': before['public.social_accounts'][1],
                                    'accounts_after': self.inspect(f).get('public.social_accounts', [None, 0])[1]}
        self.save()
        eq(race['code'], refused, 'old-provider')
        eq(race['outcome'], 'blocked', 'old-answer')
        self.snapshot_diff(f, before, 'old-threads-no-write')
        before = self.inspect(f)
        self.phase('old-check')
        results = []

        def stale(fn, objects):
            status = call(s, fn, objects)['status']
            results.append(status)
            eq(status, 'lease_lost', 'stale-' + fn)
        stale('renew_service_deletion_claim', old)
        stale('record_owned_service_deletion_provider_result', old + ",'x','done'")
        stale('finish_owned_service_deletion', old)
        eq(call(s, 'release_service_deletion_claim', old)['status'], 'not_owned', 'stale-release')
        self.snapshot_diff(f, before, 'old-refused')
        self.case_data['old_status'] = results
        self.phase('successor')
        self.serve(t, f, a2, None)
        before = self.inspect(f)
        for target in (threads, erase):
            eq(call(t, target, owned_args(a2))['code'], refused, 'ended-operation')
        self.snapshot_diff(f, before, 'completed-no-write')
        self.case_data['final_status'] = self.admin.query("select status from private.account_lifecycle_operations where id=" + a2['operation'].split(',')[-1] + ";")


    def compete(self, f):
        # A holds the real begin RPC transaction. B is submitted on a different socket.
        s, t = self.first, self.second
        self.phase('parallel-begin')
        u = self.u
        s.query('BEGIN;')
        init = "public.begin_service_deletion(" + u + ",'x_autopost')"
        row = call(s, 'begin_service_deletion', u + ",'x_autopost'", 'started')
        op = u + ",'x_autopost'," + uid(row['operation_id'])
        t.send("select " + init + ";")
        wait_for_lock(self.admin, t, s)
        s.query("COMMIT;")
        retry = parse(t.receive())
        eq(retry['status'], 'in_progress', 'parallel-intent')
        eq(retry['operation_id'], row['operation_id'], 'same-operation')
        self.phase('parallel-claim')
        s.query('BEGIN;')
        granted = call(s, 'claim_service_deletion', op, 'acquired')
        t.send("select public.claim_service_deletion(" + op + ");")
        wait_for_lock(self.admin, t, s)
        s.query('COMMIT;')
        busy = parse(t.receive())
        eq(busy["status"], 'in_progress', 'exactly-one')
        assert not busy.get('lease')
        self.case_data['race'] = ['started', 'in_progress', 'acquired', 'in_progress']
        self.phase('winner')
        ctx = dict(operation=op, owner=op + ',' + uid(granted['lease']), parent=None, parent_op=None, account=False)
        self.serve(s, f, ctx, None)
        eq(self.api_hits['finish'], 1, 'single-owner-finish')
        eq(self.neighbor(f), self.pre_side, 'other-service')
        self.case_data['residual'] = self.matchset(f)

RETRY="\n// The original test already ran on the fixture below. Retry through its unchanged public handler.\ntest('H1: retry the same people and operations after restoring 24', async () => {\n  for (const n of [2, 3, 4]) {\n    const personId = '00000000-0000-4000-8000-' + String(990000 + n).padStart(12, '0');\n    const events: string[] = [];\n    const adapter: ProviderCleanupAdapter = {\n      provider: 'threads', hasConnection: async () => true, cleanup: async () => 'confirmed_remote_revoked',\n    };\n    const before = await one(`select id from private.account_lifecycle_operations where user_id='${personId}' and operation_type='account_deletion'`);\n    assert.match(before, /^[0-9a-f-]{36}$/);\n    const reply = await remove(personId, depsFor(personId, events, { providers: [adapter] }));\n    assert.equal(reply.status, 200, 'unexpected retry result');\n    assert.equal(reply.body.ok, true);\n    assert.equal((reply.body as {outcome?: string}).outcome, 'deleted');\n    assert.ok(events.includes('rpc:withdraw_owned_kabumori'));\n    assert.ok(!events.includes('rpc:withdraw_kabumori'));\n    assert.equal(await one(`select count(*) from private.account_lifecycle_operations\n      where id='${before}' and status='completed' and verified_at is not null and user_id is null`), '1');\n  }\n});\n"

if __name__ == '__main__':
    assert re.fullmatch(r'[a-zA-Z0-9_-]+', sys.argv[1])
    mode = sys.argv[3]
    assert mode in ('matrix', 'full', 'without24')
    root = folder / sys.argv[1]
    assert not root.exists() and not root.is_symlink() and not folder.is_symlink()
    now = datetime.now(ZoneInfo('Asia/Tokyo'))
    assert 10 <= now.hour * 60 + now.minute < 1430
    helper.start_world(root)
    # The integration manifest includes the G4R prerequisites and already pins the corrected 007.
    # Stage only the disposable input chain. Never patch the manifest.
    import shutil
    chain = root / 'chain'
    (chain / 'down').mkdir(parents=True)
    for i in range(1, 27):
        for part in ['.', 'down']:
            path, = (candidate / part).glob(f"{i:02d}_*.sql")
            shutil.copyfile(path, chain / part / path.name)
    assert len(list(chain.glob('*.sql')))==26
    m4.CORE = chain
    run = Rig(helper.run_args(None), [], [], [], {})
    sys.exit(run.execute())
