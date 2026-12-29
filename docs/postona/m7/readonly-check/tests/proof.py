"""The pinned 26-step PG17 world. Invoke only under the offline wrapper."""
import datetime, importlib.util, json, sys, subprocess
from zoneinfo import ZoneInfo
from pathlib import Path
from types import SimpleNamespace

assert sys.flags.isolated and __debug__
base=Path.cwd()
tools=base/'docs/postona/m7/readonly-check'
target=Path(sys.argv[1]).resolve()
assert target.parent.parent==Path.home()/'Developer/postona-pg17-runs' and target.is_dir()
spec=importlib.util.spec_from_file_location("meta26",base/'docs/postona/m10/meta-callback-store/proof.py')
meta=importlib.util.module_from_spec(spec)
spec.loader.exec_module(meta)
m4=meta.m4
core=meta.core
owner=meta.owner
role='postgres'
def run(cls):
    now=datetime.datetime.now(ZoneInfo("Asia/Tokyo"))
    assert 10<=now.hour*60+now.minute<1430
    assert not any(target.iterdir()) and not target.stat().st_mode & 0o077
    m4.harness.RUNS=target/"runs"
    opts=SimpleNamespace(expect=m4.EXPECT,concurrency=None,prereq_files=[],catalog_audit=core/"tests/concurrency/acl.py",
        bootstrap_sql=None,prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=m4.MANIFEST,
        world_reference=None,world_only=False,cleanup=True)
    sys.exit(cls(opts,[],[],[],{}).execute())

files=sorted(tools.glob('stage1-*.sql'))+sorted((tools/'stage2-counts').glob('*.sql'))
assert len(files)==23
prefix="""BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL search_path = pg_catalog;"""

class Probe(meta.Path30):
    def audit(self,label):
        # The inherited product tests mutate the world. This probe checks its own snapshots.
        return
    def stage(self,name,action):
        if name.startswith("up-23_"): self.check("base22")
        result=super().stage(name,action)
        if name=='init': self.check('empty')
        return result
    def test_api(self):
        self.seed()
        self.output_tests(self.check("full26"))
        self.negative()
    def output_tests(self, rows):
        from copy import deepcopy
        malformed=0
        def reject(data):
            nonlocal malformed
            raw=json.dumps(data).encode() if isinstance(data,dict) else data
            p=subprocess.run([sys.executable,'-I','-B',tools/'check-output'],input=raw,capture_output=True)
            assert p.returncode in (1,2) and p.stderr.startswith(b'STOP:') and not p.stdout,malformed
            assert not any(w in p.stderr for w in markers)
            malformed+=1
        markers=[b'fixture-private-body', b'fixture-ledger', b'example.invalid',
                 b'fixture-person', b'Bearer fixture-only-fake', b'12345678901']
        for name in ['user','threads','x','session']:
            markers.append(str(self.fixture_data[name]).encode())
        for name, data in rows.items():
            encoded=json.dumps(data).encode()
            assert not any(m in encoded for m in markers), name
            if name=='stage1-catalog':
                continue
            reject(dict(data, unexpected=0))
            if data['stage']=='checks':
                leaf=['functions','before26_threads_disconnect_gate_open','body_matches']
            elif 'counts' in data:
                leaf=['counts',next(iter(data['counts']))]
            else:
                leaf=['status']
            for payload in ['fixture-person@example.invalid','fixture-private-body',
                            'Bearer fixture-only-fake',str(self.fixture_data['user']),
                            '12345678901',12345678901,[],{},None,1.25,-1]:
                copy=deepcopy(data)
                section=copy
                for key in leaf[:-1]:
                    section=section[key]
                section[leaf[-1]]=payload
                reject(copy)
        pair=rows['postona_ai-queue-binding']
        reject(dict(pair,counts=dict(pair['counts'],x_mismatch=True)))
        reject(dict(pair,counts=dict(pair['counts'],x_mismatch=100000000)))
        reject(dict(pair,counts=dict(pair['counts'],unexpected=0)))
        reject(dict(pair,relation='fixture-private-body'))
        reject(dict(pair,status='absent'))
        reject(b'{"stage":"counts","stage":"counts"}')
        cb=deepcopy(rows['stage1-candidate8'])
        cb['guards']['unexpected']=True
        reject(cb)
        ledger=rows['ai_ledger-retention-start']
        reject(dict(ledger,counts=dict(ledger['counts'],first_due_any=20230230)))
        self.result['rejected_outputs']=malformed
        self.save()

    def seed(self):
        self.psql('seed','-qc',"""
          CREATE TEMP TABLE people AS SELECT i,gen_random_uuid() AS u FROM generate_series(1,7) i;
          SELECT public.fixture_login(u) FROM people;
          INSERT INTO public.common_accounts(user_id) SELECT id FROM auth.users ON CONFLICT DO NOTHING;
          INSERT INTO public.brands(id,code_profile_key)
            SELECT 'u_'||substr(md5(u::text),1,24),'social_mobile_user_v1' FROM people;
          INSERT INTO public.brand_memberships(brand_id,user_id,role)
            SELECT 'u_'||substr(md5(u::text),1,24),u,'owner' FROM people;
          INSERT INTO public.service_entitlements(user_id,service_key,status,source,activated_at)
            SELECT u,'x_autopost','active','self_service',now() FROM people WHERE i=1;
          INSERT INTO public.service_entitlements(user_id,service_key,status,source,legacy_evidence,activated_at)
            SELECT u,'x_autopost','active','legacy_backfill','x_workspace_pending',now() FROM people WHERE i=2;
          INSERT INTO public.service_entitlements(user_id,service_key,status,source,activated_at)
            SELECT u,'x_autopost','suspended','operator',now() FROM people WHERE i=3;
          INSERT INTO public.brand_memberships(brand_id,user_id,role)
            SELECT 'u_'||substr(md5(u::text),1,24),(SELECT u FROM people WHERE i=2),'owner'
              FROM people WHERE i=5;
          UPDATE public.common_accounts SET status='locked' WHERE user_id IN(SELECT u FROM people WHERE i=6);
          INSERT INTO postona_meta.receipts(action,state,event_hash,subject_hash)
            SELECT k,s,encode(sha256(convert_to(k||s,'UTF8')),'hex'),repeat('a',64)
            FROM unnest(ARRAY['stop','erase']) k CROSS JOIN unnest(ARRAY['received','completed']) s;
          INSERT INTO ai_ledger.reservations(request_id,attempt,provider,model,application,feature,logical_role,
            subject_kind,billing_month,usage_day,reserved_usd,bucket_ids,status,created_at,expires_at)
          VALUES('fixture-ledger',1,'openai','mock','kabumori','offline','fixture','system','2023-02-01',
            '2023-02-03',0,'{}','reserved','2023-02-02','2023-02-04');
        """)
        self.psql('pairs','-q','-c',"""
          SELECT postona_ai.insert_reservation_v2(a.user_id,m.brand_id,p.provider,s.id,
            gen_random_uuid(),gen_random_uuid(),date_trunc('minute',now())+i*interval '30 minutes',
            'fixture-private-body',a.lifecycle_version)
          FROM public.common_accounts a JOIN public.brand_memberships m USING(user_id)
          JOIN public.social_accounts s ON s.brand_id=m.brand_id
          JOIN (VALUES ('x',2),('threads',3)) p(provider,num) ON p.provider=s.platform
          CROSS JOIN LATERAL generate_series(1,p.num) i
          WHERE a.user_id='%s'::uuid AND s.id IN ('%s','%s');
        """%(self.fixture_data['user'],self.fixture_data['x'],self.fixture_data['threads']))
    def sql_check(self,tag,path,as_user):
        dest=self.root/(tag+'.json')
        self.psql(tag,'-qAt','-f',path,role=as_user,stdout=dest)
        raw=dest.read_bytes()
        data=json.loads(raw)
        # No legacy schema text is approved just because it parses.
        gate=subprocess.run([sys.executable,'-I','-B',tools/'check-output'],input=raw,capture_output=True)
        assert gate.returncode==(1 if path.name=='stage1-catalog.sql' and as_user==owner else 0),tag
        return data

    def fingerprint(self):
        import hashlib
        pg=m4.harness
        # Hash in memory; do not write a second copy of the world to disk.
        cmd=[pg.PG/'pg_dump','-w',*self.connection(),'--create','--restrict-key=ReadonlySyntheticOnly']
        content=subprocess.run(cmd,env=m4.ENV,stdin=subprocess.DEVNULL,capture_output=True,timeout=80,check=True)
        return hashlib.sha256(content.stdout).digest()

    def check(self,label):
        system=label=='empty'
        before=self.fingerprint()
        rows={}
        checks={}
        for f in files:
            tag=label+'-'+f.stem
            as_user=owner if f.name.startswith('stage1-') and 'waits' not in tag and not system else role
            d=self.sql_check(tag,f,as_user)
            rows[f.stem]=d
            if d['stage']=='checks':
                checks['guards']=d['guards']
                checks['drift']={k:[name for name,q in v.items() if not q] for k,v in d['functions'].items()
                                 if v['status']=='present' and not all(v.values())}
            else:
                checks[f.stem]=d.get('status',d['stage'])
        self.result[label]=checks
        self.save()
        assert before==self.fingerprint(),label
        self.result[label]['unchanged']=True
        self.save()
        self.verify(label,rows)
        return rows

    def verify(self,label,rows):
        d=rows['stage1-candidate8']
        guards=d['guards']
        entries=d['functions']
        assert len(entries)==38
        if label=='empty':
            assert all(q['status']=='absent' for q in entries.values()) and not any(guards.values())
            assert all(q['status']=='absent' for q in rows.values() if q['stage']=='counts')
            return
        full=label=='full26'
        assert {k for k,v in guards.items() if not v}==(set() if full else {'callback_ok','issued_column','receipt_guard'})
        for name,flags in entries.items():
            if name.startswith('after')!=full and name.startswith(('before','after')):
                continue
            assert flags['status']=='present' and all(flags.values()),name
        def counts(stem):
            assert rows[stem]['status']=='present'
            return rows[stem]['counts']
        pairs=counts('postona_ai-queue-binding')
        assert pairs=={'x_mismatch':2 if full else 0,'threads_mismatch':3 if full else 0}
        assert counts('stage1-shared-waits')['covered_tables']==20
        rights=counts('public-service_entitlements')
        if not full:
            assert rows['postona_meta-receipts']['status']=='absent'
            assert rights['total']==0
            return
        assert rights['total']==6 and rights['active_self_service']==4 and rights['active_legacy_backfill']==1
        assert rights['suspended_operator']==1 and rights['unclassified']==0
        assert counts('public-x_backfill_estimate')=={'would_create':2}
        receipts=counts('postona_meta-receipts')
        assert receipts['total']==4 and receipts['unclassified']==0
        assert all(receipts[x+'_'+y]==1 for x in ['stop','erase'] for y in ['received','completed'])
        ledger=counts('ai_ledger-retention-start')
        assert ledger['first_month']==202302 and ledger['by_month']=={'202302':1}
        assert ledger['first_due_any']==20240401 and ledger['open_requests']==1
        self.result['synthetic_counts']={k:v['counts'] for k,v in rows.items() if k in
            ('postona_ai-queue-binding','public-service_entitlements','public-x_backfill_estimate',
             'postona_meta-receipts','ai_ledger-retention-start')}
        self.save()

    def denied(self, tag, sql, expected):
        import time
        start=time.monotonic()
        try:
            self.psql(tag,'-qAt','-c',sql)
        except subprocess.CalledProcessError as failure:
            assert failure.returncode != 0 and expected in (self.logs/(tag+'.log')).read_text(),tag
            return round(time.monotonic()-start,2)
        raise AssertionError(tag)

    def negative(self):
        from session import wait_for_lock
        def session(name):
            return m4.Session(self.socket,m4.harness.PORT,'postgres',self.logs/(name+'.log'))
        self.psql('sentinel','-qc','CREATE TABLE public.read_sentinel(n integer)')
        before=self.fingerprint()
        for f in files:
            sql=f.read_text().strip()
            assert sql.startswith(prefix) and sql.endswith('ROLLBACK;')
            self.denied('write-'+f.stem,sql[:-9]+'INSERT INTO public.read_sentinel VALUES (1); ROLLBACK;',
                        'cannot execute INSERT in a read-only transaction')
        self.result['readonly_denials']=len(files)
        import time
        with session('aged') as subject:
            subject.query("SET statement_timeout='85s';")
            subject.send("SELECT pg_sleep(64) FROM public.service_entitlements LIMIT 1;")
            for _ in range(2):
                time.sleep(30.5)
            age=self.sql_check('busy',tools/'stage1-shared-waits.sql',role)['counts']
            assert age['active_over_60s']>=1 and age['max_active_seconds']>=60
            subject.receive(discard=True)
            self.result['aged_snapshot']=age
            self.save()
        with session('blocker') as holder,session('waiting') as waiter,session('observer') as observer:
            holder.query("BEGIN; LOCK TABLE public.service_entitlements IN ACCESS EXCLUSIVE MODE;")
            waiter.send("SELECT count(*) FROM public.service_entitlements;")
            wait_for_lock(observer,waiter,holder)
            q=self.sql_check('blocked-waits',tools/'stage1-shared-waits.sql',role)['counts']
            assert q['waiting']>=1 and q['exclusive']>=1
            self.result['lock_snapshot']=q
            delay=self.denied('limit-lock',(tools/'stage2-counts/public-service_entitlements.sql').read_text(),
                              'canceling statement due to lock timeout')
            assert delay>=0.9
            holder.query("ROLLBACK;")
            waiter.receive(discard=True)
            self.result['lock_seconds']=delay
        delay=self.denied('limit-statement',prefix+"SELECT pg_sleep(7); ROLLBACK;",
                          'canceling statement due to statement timeout')
        assert delay>=4.8
        self.result['statement_seconds']=delay
        assert self.fingerprint()==before
        self.result['unchanged_after_denials']=True
        self.save()
        # Faults are confined to this synthetic cluster, after all snapshots.
        f=tools/'stage1-candidate8.sql'
        self.psql('acl-drift','-qc',"GRANT EXECUTE ON FUNCTION public.threads_disconnect_gate_open() TO PUBLIC")
        d=self.sql_check('detect-acl',f,owner)
        assert not d['guards']['disconnect_closed'] and not d['functions']['before26_threads_disconnect_gate_open']['acl_matches']
        self.psql('body-drift','-qc',"""
          REVOKE EXECUTE ON FUNCTION public.threads_disconnect_gate_open() FROM PUBLIC;
          CREATE OR REPLACE FUNCTION public.threads_disconnect_gate_open() RETURNS boolean
            LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT true $$;
        """)
        d=self.sql_check('detect-body',f,owner)
        assert not d['guards']['disconnect_closed'] and not d['functions']['before26_threads_disconnect_gate_open']['body_matches']
        self.psql('owner-drift','-qc','ALTER FUNCTION public.threads_disconnect_gate_open() OWNER TO postgres')
        d=self.sql_check('detect-owner',f,owner)
        assert not d['functions']['before26_threads_disconnect_gate_open']['owner_matches']
        self.result['negative_guards']=['acl','open','owner']
        self.save()

if __name__ == "__main__":
    run(Probe)
