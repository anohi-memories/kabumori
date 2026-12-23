import csv, hashlib, json, subprocess, sys, os, re
from pathlib import Path
from types import SimpleNamespace
root=Path('/private/tmp/h4-m2g-real')
repo=Path('/Users/yuya/Developer/postona-m2g-impl')
base='ba7ebfb5114ff16d7b709723a5594fe4315738fa'
docs=repo/'docs/postona/m2f'
mode=sys.argv[1] if len(sys.argv)>1 else 'W-G4R'
sys.path.insert(0,'/private/tmp/h4-m2g-impl-probe/harness/tools/postona-pg17')
import run as harness
from run import Run
from world import OWNER
harness.RUNS=root/'runs'
def git(*args):return subprocess.check_output(['git','-C',str(repo),*args])
args=SimpleNamespace(expect=None,concurrency=None,prereq_files=[],catalog_audit=None,bootstrap_sql=None,prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=None,world_reference=None,world_only=False,cleanup=True)
class Real(Run):
    def sqlfile(self,name,data,role=OWNER):
        p=self.root/(name+'.sql');p.write_bytes(data if isinstance(data,bytes) else data.encode())
        self.stage(name,lambda:self.psql(name,'-f',str(p),role=role))
    def applyrow(self,row):
        kind,ref=row['source'].split(':',1)
        if kind=='local': data=(docs/ref).read_bytes()
        elif kind=='candidate':
            original=git('show',base+':supabase/candidates/postona_ai_v2/'+ref)
            assert hashlib.sha256(original).hexdigest()==row['sha256'],row['source']
            data=(repo/'supabase/candidates/postona_ai_v2'/ref).read_bytes()
        else:data=git('show',ref)
        if kind!='candidate':assert hashlib.sha256(data).hexdigest()==row['sha256'],row['source']
        if mode=='W-G4R' and row['step']=='004':
            self.sqlfile('world-remove-standins',"DROP TABLE public.x_account_refresh_state_v2; DROP TABLE public.x_account_refresh_rollout; ALTER TABLE public.publish_claims ADD UNIQUE (brand_id, post_type, date_jst);")
            for prefix in ['20260925140000','20260926032054']:
                paths=list((repo/'supabase/migrations').glob(prefix+'*.sql'));assert len(paths)==1
                self.sqlfile('world-'+prefix,paths[0].read_bytes())
        if row['step']=='015':
            if mode=='W-G4R':
                s=data.decode()
                s=s[:s.index('alter table public.x_account_refresh_state_v2')]+s[s.index('-- Explicit mock of the optional authority table'):];data=s.encode()
            else:
                # W-G4 fixture represents a synthetic successful rotation (generation 7 in M2f tests).
                data+=b"\nALTER TABLE public.x_account_refresh_state_v2 ADD COLUMN last_refreshed_at timestamptz DEFAULT now();\n"
        self.sqlfile(row['phase']+'-'+row['step'],data,OWNER if row['identity']=='owner' else 'postgres')
        if mode=='W-G4R' and row['step']=='016':
            for prefix in ['20260924023133','20260924170000','20260924180000','20260925090000','20260925120000','20260925150000']:
                paths=list((repo/'supabase/migrations').glob(prefix+'*.sql'));assert len(paths)==1
                self.sqlfile('world-'+prefix,paths[0].read_bytes())
    def execute_contract(self):
        self.result['world']=mode
        with (docs/'W-G4.tsv').open() as f:rows=list(csv.DictReader(f,delimiter='\t'))
        self.psql('identity','-c',f'''CREATE ROLE {OWNER} LOGIN NOSUPERUSER NOCREATEDB CREATEROLE;
          CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
          CREATE ROLE authenticator NOLOGIN; GRANT anon,authenticated,service_role TO {OWNER}; ALTER DATABASE postgres OWNER TO {OWNER};''')
        for row in rows:
            if row['phase']=='base':self.applyrow(row)
        self.stage('baseline',lambda:self.snapshot('baseline'))
        self.stage('legacy-before',lambda:self.psql('legacy-before','-At','-c',"""select oid::regprocedure::text||':'||md5(prosrc) from pg_proc where proname in ('begin_x_account_refresh_legacy_post','begin_x_account_refresh_v2','commit_x_account_refresh_legacy_post','commit_x_account_refresh_v2','release_x_account_refresh_v2','x_account_refresh_authority','resolve_stale_x_account_refresh_lease') order by 1""",stdout=self.root/'legacy-before.txt'))
        for row in rows:
            if row['phase']=='up':self.applyrow(row)
        if mode=='W-G4R':
            self.sqlfile('up-09',(repo/'supabase/candidates/postona_ai_v2/09_m2g_x_refresh.sql').read_bytes())
        self.stage('legacy-after',lambda:self.psql('legacy-after','-At','-c',"""select oid::regprocedure::text||':'||md5(prosrc) from pg_proc where proname in ('begin_x_account_refresh_legacy_post','begin_x_account_refresh_v2','commit_x_account_refresh_legacy_post','commit_x_account_refresh_v2','release_x_account_refresh_v2','x_account_refresh_authority','resolve_stale_x_account_refresh_lease') order by 1""",stdout=self.root/'legacy-after.txt'))
        assert (self.root/'legacy-before.txt').read_bytes()==(self.root/'legacy-after.txt').read_bytes()
        if mode=='W-G4R':
            if (root/'functional.sql').exists(): self.stage('functional',lambda:self.psql('functional','-f',str(root/'functional.sql')))
            self.sqlfile('down-09',(repo/'supabase/candidates/postona_ai_v2/down/09_m2g_x_refresh_down.sql').read_bytes())
        else:
            self.stage('m2f-proof',lambda:self.psql('m2f-proof','-f',str(repo/'supabase/candidates/postona_ai_v2/tests/w-g4/01_m2f.sql')))
        for row in rows:
            if row['phase']=='down':self.applyrow(row)
        self.stage('after-down',lambda:self.snapshot('after-down'))
        self.stage('compare',self.compare)
        self.result['baseline_diff_bytes']=(self.root/'baseline.diff').stat().st_size
        self.save()
sys.exit(Real(args,[],[],[],{}).execute())
