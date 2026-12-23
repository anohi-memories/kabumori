#!/usr/bin/env python3
"""Disposable PG17 W-G4 proof, using the pinned H3 harness for isolation and cleanup."""
import csv, hashlib, json, subprocess, sys
from pathlib import Path
from types import SimpleNamespace
here=Path(__file__).resolve().parent
repo=Path(sys.argv[1]).resolve(strict=True)
h3=Path(sys.argv[2]).resolve(strict=True)
pin='fca55c615f25438354632f640001e286b8a0ded5'
def git(root,*args):
    return subprocess.check_output(['git','-C',str(root),*args])
# Never execute changed harness content from another slot.
for path in ('tools/postona-pg17/run.py','tools/postona-pg17/world.py','supabase/candidates/postona_ai_v2/tests/concurrency/acl.py'):
    assert (h3/path).read_bytes()==git(h3,'show',pin+':'+path)
sys.dont_write_bytecode=True
sys.path.insert(0,str(h3/'tools/postona-pg17'))
import run as harness
from run import Run
from world import OWNER
args=SimpleNamespace(expect=None,concurrency=None,prereq_files=[],catalog_audit=None,bootstrap_sql=None,
                     prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=None,
                     world_reference=None,world_only=False,cleanup=True)
class Survey(Run):
    def execute_contract(self):
        with (here/'W-G4.tsv').open() as f:
            rows=list(csv.DictReader(f,delimiter='\t'))
        self.result['world_steps']=rows
        self.psql('world-identity','-c',f"""
          CREATE ROLE {OWNER} LOGIN NOSUPERUSER NOCREATEDB CREATEROLE;
          CREATE ROLE anon NOLOGIN;
          CREATE ROLE authenticated NOLOGIN;
          CREATE ROLE service_role NOLOGIN BYPASSRLS;
          CREATE ROLE authenticator NOLOGIN;
          GRANT anon,authenticated,service_role TO {OWNER};
          ALTER DATABASE postgres OWNER TO {OWNER};
        """)
        def apply(phase):
            for row in rows:
                if row['phase']!=phase: continue
                kind,ref=row['source'].split(':',1)
                if kind=='local':
                    data=(here/ref).read_bytes()
                elif kind=='candidate':
                    candidate_root=Path(sys.argv[3]).resolve(strict=True)
                    data=(candidate_root/ref).read_bytes()
                else:
                    data=git(h3 if kind=='h3' else repo,'show',ref)
                if hashlib.sha256(data).hexdigest()!=row['sha256']:
                    raise ValueError('sha mismatch '+row['source'])
                name=phase+'-'+row['step']
                path=self.root/(name+'.sql'); path.write_bytes(data)
                self.stage(name,lambda:self.psql(name,'-f',str(path),role=OWNER if row['identity']=='owner' else 'postgres'))
        apply('base')
        self.stage('baseline',lambda:self.snapshot('baseline'))
        apply('up')
        self.stage('audit',lambda:self.command('audit',[sys.executable,h3/'supabase/candidates/postona_ai_v2/tests/concurrency/acl.py',self.socket,harness.PORT,self.logs,here/'expected-acl-w-g4.json'],stdout=self.root/'audit.json'))
        if not json.loads((self.root/'audit.json').read_text())['ok']:
            raise RuntimeError('W-G4 ACL audit failed')
        self.stage('m2f-proof',lambda:self.psql('m2f-proof','-qAt','-f',str(Path(sys.argv[4]).resolve(strict=True))))
        self.result['proof_markers']=[line.split('NOTICE: ')[-1].strip() for line in (self.logs/'m2f-proof.log').read_text().splitlines() if 'NOTICE: ' in line]
        self.stage('l9-timeout-tests',lambda:self.command('l9-timeout-tests',
            [sys.executable,'-I','-B',Path(sys.argv[4]).resolve(strict=True).parent/'02_lock_timeouts.py',
             self.socket,harness.PORT,self.logs,h3],timeout=180))
        self.result['timeout_tests']=json.loads((self.logs/'L9-TIMEOUT-RESULTS.json').read_text())
        self.stage('audit_after_tests',lambda:self.command('audit-after-tests',[sys.executable,h3/'supabase/candidates/postona_ai_v2/tests/concurrency/acl.py',self.socket,harness.PORT,self.logs,here/'expected-acl-w-g4.json'],stdout=self.root/'audit-after-tests.json'))
        if not json.loads((self.root/'audit-after-tests.json').read_text())['ok']:
            raise RuntimeError('W-G4 post-test ACL audit failed')
        apply('down')
        self.stage('after-down',lambda:self.snapshot('after-down'))
        self.stage('compare',self.compare)
        self.result['baseline_diff_bytes']=(self.root/'baseline.diff').stat().st_size
        self.save()
sys.exit(Survey(args,[],[],[],{}).execute())
