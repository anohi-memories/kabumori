import csv, hashlib, json, subprocess, sys, time, os, re
from pathlib import Path
from types import SimpleNamespace
root=Path('/private/tmp/h4-m2g-impl-probe')
repo=Path('/Users/yuya/Developer/postona-m2g-impl')
base='65074ef4122b0c6612c50e0f75aa238b7cc94d36'
docs=repo/'docs/postona/m2f'
sys.path.insert(0,str(root/'harness/tools/postona-pg17'))
import run as harness
from run import Run
from world import OWNER
harness.RUNS=root/'runs'
def git(*args):return subprocess.check_output(['git','-C',str(repo),*args])
args=SimpleNamespace(expect=None,concurrency=None,prereq_files=[],catalog_audit=None,bootstrap_sql=None,prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=None,world_reference=None,world_only=False,cleanup=True)
class Probe(Run):
    def sqlfile(self,name,data,role=OWNER):
        p=self.root/(name+'.sql');p.write_bytes(data if isinstance(data,bytes) else data.encode())
        self.stage(name,lambda:self.psql(name,'-f',str(p),role=role))
    def execute_contract(self):
        with (docs/'W-G4.tsv').open() as f:rows=list(csv.DictReader(f,delimiter='\t'))
        self.psql('identity','-c',f'''CREATE ROLE {OWNER} LOGIN NOSUPERUSER NOCREATEDB CREATEROLE;
          CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
          CREATE ROLE authenticator NOLOGIN; GRANT anon,authenticated,service_role TO {OWNER}; ALTER DATABASE postgres OWNER TO {OWNER};''')
        for row in rows:
            if row['phase']=='down':continue
            kind,ref=row['source'].split(':',1)
            if kind=='local': data=(docs/ref).read_bytes()
            elif kind=='candidate': data=(repo/'supabase/candidates/postona_ai_v2'/ref).read_bytes()
            else:data=git('show',ref)
            assert hashlib.sha256(data).hexdigest()==row['sha256'],row['source']
            if row['step']=='004':
                self.sqlfile('world-remove-standins',"""DROP TABLE public.x_account_refresh_state_v2; DROP TABLE public.x_account_refresh_rollout; ALTER TABLE public.publish_claims ADD UNIQUE (brand_id, post_type, date_jst);""")
                for prefix in ['20260925140000','20260926032054']:
                    paths=list((repo/'supabase/migrations').glob(prefix+'*.sql'));assert len(paths)==1
                    self.sqlfile('world-'+prefix,paths[0].read_bytes())
            if row['step']=='015':
                s=data.decode()
                s=s[:s.index('alter table public.x_account_refresh_state_v2')]+s[s.index('-- Explicit mock of the optional authority table'):];data=s.encode()
            self.sqlfile(row['phase']+'-'+row['step'],data,OWNER if row['identity']=='owner' else 'postgres')
            if row['step']=='016':
                for prefix in ['20260924023133','20260924170000','20260924180000','20260925090000','20260925120000','20260925150000']:
                    paths=list((repo/'supabase/migrations').glob(prefix+'*.sql'));assert len(paths)==1
                    self.sqlfile('world-'+prefix,paths[0].read_bytes())
        self.stage('real-core-check',lambda:self.psql('real-core-check','-At','-c',"""select count(*)=3 from pg_proc where oid in ('public.begin_x_account_refresh_legacy_post(uuid,text,text)'::regprocedure,'public.begin_x_account_refresh_v2(uuid,uuid,text,text)'::regprocedure,'public.x_account_refresh_authority(text)'::regprocedure)""",stdout=self.root/'core-check.txt'))
        assert (self.root/'core-check.txt').read_text().strip()=='t'
        self.sqlfile('probe', (root/'probe.sql').read_bytes())
        self.sqlfile('setup', (root/'setup.sql').read_bytes(), 'postgres')
        self.stage('probe-permission',lambda:self.psql('probe-permission','-f',str(root/'permission.sql')))
        self.stage('gate-races',self.races)
        log=(self.logs/'probe-permission.log').read_text()
        assert all(x in log for x in ['gate=ready','gate_expiry=refresh','gate_uncertain=blocked','world_owner_controls_select=false','begin_SQLSTATE=42501']),log
        self.result['permission_probe']=log
        if 'begin_SQLSTATE=42501' in log: raise RuntimeError('DESIGN_BLOCKER: WORLD_OWNER cannot read STOP controls under existing ACL; begin cannot evaluate AI candidate without lower locks or new approved access')
        self.result['probe_status']='see logs'; self.save()
    def q(self,body,role='postgres'):
        args=[str(harness.PG/'psql'),'-X','-w','-v','ON_ERROR_STOP=1',*self.connection(role),'-At','-c',body]
        return subprocess.run(args,env=harness.ENV,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=15)
    def races(self):
        deadlocks_before=self.q('SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()').stdout.strip()
        account=self.q("SELECT id FROM public.social_accounts WHERE platform='x' AND platform_user_id='81001'").stdout.strip()
        assert re.fullmatch(r'[a-z0-9_]+',account)
        op='00000000-0000-4000-8000-000000000085'
        def spawn(name,sql):
            log=self.logs/(name+'.log')
            f=log.open('w')
            cmd=[str(harness.PG/'psql'),'-X','-w','-v','ON_ERROR_STOP=1',*self.connection(),'-At','-c',sql]
            proc=subprocess.Popen(cmd,env=harness.ENV,stdout=f,stderr=subprocess.STDOUT,text=True)
            f.close()
            return proc,log
        def waitmarker(proc,log,marker):
            deadline=time.monotonic()+4
            while time.monotonic()<deadline:
                if marker in log.read_text():return
                if proc.poll() is not None:break
                time.sleep(.02)
            raise AssertionError(f'{marker} not reached: {log.read_text()}')
        # A real begin prototype holds account UPDATE/state UPDATE before the candidate read.
        a,al=spawn('begin-first',f"SET application_name='h4_m2g_begin_first'; SET ROLE postona_x_refresh_runner; SET postona.probe_pause='yes'; SELECT postona_ai.probe_x_refresh_begin_v2('{account}','{op}');")
        try:
            waitmarker(a,al,'PROBE_LOCKS_HELD')
            b=self.q(f"SET ROLE postona_ai_g3_owner; SELECT postona_ai.x_access_gate_v2('{account}');")
            assert b.returncode==0 and b.stdout.strip().splitlines()[-1]=='busy',b.stdout+b.stderr
            assert a.wait(timeout=6)!=0 and 'permission denied for table controls_v2' in al.read_text()
            print('begin-lock-first -> gate busy, begin later fails on STOP ACL',flush=True)
        finally:
            if a.poll() is None:a.terminate();a.wait(timeout=3)
        # Gate holds SHARE while begin wants UPDATE. Wait event proves synchronization.
        a,al=spawn('gate-first',f"SET application_name='h4_m2g_gate_first'; BEGIN; SET LOCAL ROLE postona_ai_g3_owner; DO $$ BEGIN IF postona_ai.x_access_gate_v2('{account}')<>'ready' THEN RAISE EXCEPTION 'bad gate'; END IF; RAISE NOTICE 'GATE_SHARE_HELD'; PERFORM pg_sleep(2); END $$; COMMIT;")
        try:
            waitmarker(a,al,'GATE_SHARE_HELD')
            b,bl=spawn('begin-after-gate',f"SET application_name='h4_m2g_begin_after_gate'; SET ROLE postona_x_refresh_runner; SELECT postona_ai.probe_x_refresh_begin_v2('{account}','{op}');")
            try:
                waiting=False
                deadline=time.monotonic()+1.2
                while time.monotonic()<deadline:
                    r=self.q("SELECT count(*) FROM pg_stat_activity WHERE application_name='h4_m2g_begin_after_gate' AND wait_event_type='Lock'")
                    if r.stdout.strip()=='1':waiting=True;break
                    time.sleep(.03)
                assert waiting,'begin did not wait for gate SHARE'
                assert a.wait(timeout=5)==0,al.read_text()
                assert b.wait(timeout=5)!=0 and 'permission denied for table controls_v2' in bl.read_text()
                print('gate-lock-first -> begin waits, then fails on STOP ACL',flush=True)
            finally:
                if b.poll() is None:b.terminate();b.wait(timeout=3)
        finally:
            if a.poll() is None:a.terminate();a.wait(timeout=3)
        state=self.q(f"SELECT status,generation,lease_token IS NULL FROM public.x_account_refresh_state_v2 WHERE social_account_id='{account}'")
        assert state.stdout.strip()=='idle|7|t',state.stdout+state.stderr
        deadlocks_after=self.q('SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()').stdout.strip()
        assert deadlocks_before==deadlocks_after,(deadlocks_before,deadlocks_after)
        self.result['race_probe']={'deadlocks_before':deadlocks_before,'deadlocks_after':deadlocks_after,'begin_first_gate':'busy','gate_first_begin_waited':True,'begin_failed_sqlstate':'42501','state_after':'idle|7|t','token_issued':0}
        self.save()
sys.exit(Probe(args,[],[],[],{}).execute())
