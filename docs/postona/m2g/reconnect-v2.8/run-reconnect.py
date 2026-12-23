"""Run the v2.8 reconnect proof using only an owned synthetic PG17 cluster."""
import argparse
import csv
import hashlib
import os
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace

parser=argparse.ArgumentParser()
parser.add_argument('candidate_head')
parser.add_argument('--release-first',action='store_true')
parser.add_argument('--repo',type=Path,default=Path('/Users/yuya/Developer/postona-m2g-impl'))
parser.add_argument('--harness',type=Path,default=Path('/private/tmp/h4-m2g-impl-probe/harness/tools/postona-pg17'))
parser.add_argument('--scratch',type=Path,default=Path('/private/tmp/h4-m2g-reconnect.OE5eSS'))
arguments=parser.parse_args()
repo=arguments.repo.resolve(strict=True)
scratch=arguments.scratch.resolve(strict=True)
source=Path(__file__).resolve().parent
base='ba7ebfb5114ff16d7b709723a5594fe4315738fa'
previous='b109be0df9342d772875f365a870ab4484623d5a'
candidate='supabase/candidates/postona_ai_v2/'
docs='docs/postona/m2f/'
harness_pin='8ce89d3a25fc5b0705ebfa7ca898cdd9db497036'

def git(*args):
    return subprocess.check_output(['git','-C',str(repo),*args])

def digest(data):
    return hashlib.sha256(data).hexdigest()

def show(commit,path):
    return git('show',commit+':'+path)

head=git('rev-parse','--verify',arguments.candidate_head+'^{commit}').decode().strip()
assert head==arguments.candidate_head, 'use a complete fixed SHA'
for name in ('run.py','world.py'):
    assert (arguments.harness/name).read_bytes()==show(harness_pin,'tools/postona-pg17/'+name)
sys.path.insert(0,str(arguments.harness.resolve(strict=True)))
import run as harness
from run import Run
from world import OWNER

harness.RUNS=scratch/'runs'
args=SimpleNamespace(expect=None,concurrency=None,prereq_files=[],catalog_audit=None,bootstrap_sql=None,prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=None,world_reference=None,world_only=False,cleanup=True)
original=show(previous,'docs/postona/m2g/implementation-v2.7/functional.sql')
cases=(source/'reconnect-cases.sql').read_bytes()
if arguments.release_first:
    # Exercise the release path first against the old implementation, so a
    # deliberate failure in the preceding commit case cannot hide that defect.
    first=cases.index(b'\nSAVEPOINT reconnect_case;\n')
    second=cases.index(b'\nSAVEPOINT reconnect_case;\n',first+1)
    third=cases.index(b'\nSAVEPOINT reconnect_case;\n',second+1)
    cases=cases[:first]+cases[second:third]+cases[first:second]+cases[third:]
marker=b'-- success, committed for the later start'
assert original.count(marker)==1
functional=original.replace(marker,cases+b'\n'+marker)
manifest=show(previous,docs+'W-G4.tsv')
legacy_query="""select oid::regprocedure::text||':'||md5(prosrc) from pg_proc where proname in ('begin_x_account_refresh_legacy_post','begin_x_account_refresh_v2','commit_x_account_refresh_legacy_post','commit_x_account_refresh_v2','release_x_account_refresh_v2','x_account_refresh_authority','resolve_stale_x_account_refresh_lease') order by 1"""

class Reconnect(Run):
    def sqlfile(self,name,data,role=OWNER):
        path=self.root/(name+'.sql')
        path.write_bytes(data if isinstance(data,bytes) else data.encode())
        self.stage(name,lambda:self.psql(name,'-f',str(path),role=role))

    def migration(self,prefix):
        paths=list((repo/'supabase/migrations').glob(prefix+'*.sql'))
        assert len(paths)==1
        name=str(paths[0].relative_to(repo))
        data=show(head,name)
        assert data==show(previous,name)
        self.sqlfile('world-'+prefix,data)

    def applyrow(self,row):
        kind,ref=row['source'].split(':',1)
        if kind=='candidate':
            assert digest(show(base,candidate+ref))==row['sha256']
            data=show(head,candidate+ref)
            assert data==show(previous,candidate+ref),ref
        elif kind=='local':
            data=show(previous,docs+ref)
        else:
            data=git('show',ref)
        if kind!='candidate':
            assert digest(data)==row['sha256'],row['source']
        if row['step']=='004':
            self.sqlfile('world-remove-standins',"DROP TABLE public.x_account_refresh_state_v2; DROP TABLE public.x_account_refresh_rollout; ALTER TABLE public.publish_claims ADD UNIQUE (brand_id, post_type, date_jst);")
            for prefix in ('20260925140000','20260926032054'):
                self.migration(prefix)
        if row['step']=='015':
            s=data.decode()
            data=(s[:s.index('alter table public.x_account_refresh_state_v2')]+s[s.index('-- Explicit mock of the optional authority table'):]).encode()
        self.sqlfile(row['phase']+'-'+row['step'],data,OWNER if row['identity']=='owner' else 'postgres')
        if row['step']=='016':
            for prefix in ('20260924023133','20260924170000','20260924180000','20260925090000','20260925120000','20260925150000'):
                self.migration(prefix)

    def execute_contract(self):
        self.result.update(world='W-G4R',candidate_head=head,previous_head=previous,
           reconnect_order='release-first' if arguments.release_first else 'commit-first',
           input_sha256={'manifest':digest(manifest),'previous_functional':digest(original),
             'reconnect_cases':digest(cases),'combined_functional':digest(functional),
             '09_up':digest(show(head,candidate+'09_m2g_x_refresh.sql')),
             '09_down':digest(show(head,candidate+'down/09_m2g_x_refresh_down.sql'))})
        self.save()
        rows=list(csv.DictReader(manifest.decode().splitlines(),delimiter='\t'))
        self.psql('identity','-c',f'''CREATE ROLE {OWNER} LOGIN NOSUPERUSER NOCREATEDB CREATEROLE;
          CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
          CREATE ROLE authenticator NOLOGIN; GRANT anon,authenticated,service_role TO {OWNER}; ALTER DATABASE postgres OWNER TO {OWNER};''')
        for row in rows:
            if row['phase']=='base':self.applyrow(row)
        self.stage('baseline',lambda:self.snapshot('baseline'))
        self.stage('legacy-before',lambda:self.psql('legacy-before','-At','-c',legacy_query,stdout=self.root/'legacy-before.txt'))
        for row in rows:
            if row['phase']=='up':self.applyrow(row)
        self.sqlfile('up-09',show(head,candidate+'09_m2g_x_refresh.sql'))
        self.stage('legacy-after',lambda:self.psql('legacy-after','-At','-c',legacy_query,stdout=self.root/'legacy-after.txt'))
        assert (self.root/'legacy-before.txt').read_bytes()==(self.root/'legacy-after.txt').read_bytes()
        self.sqlfile('functional',functional,role='postgres')
        self.sqlfile('down-09',show(head,candidate+'down/09_m2g_x_refresh_down.sql'))
        for row in rows:
            if row['phase']=='down':self.applyrow(row)
        self.stage('after-down',lambda:self.snapshot('after-down'))
        self.stage('compare',self.compare)
        self.result['baseline_diff_bytes']=(self.root/'baseline.diff').stat().st_size
        self.save()

sys.exit(Reconnect(args,[],[],[],{}).execute())
