#!/usr/bin/env python3
"""Disposable PG17 survey, using the pinned H3 harness for isolation and cleanup."""
import csv, hashlib, json, subprocess, sys
from pathlib import Path
from types import SimpleNamespace
here=Path(__file__).resolve().parent
repo=Path(sys.argv[1]).resolve(strict=True)
h3=Path(sys.argv[2]).resolve(strict=True)
pin='8ce89d3a25fc5b0705ebfa7ca898cdd9db497036'
def git(root,*args):
    return subprocess.check_output(['git','-C',str(root),*args])
# Never execute changed harness content from another slot.
for name in ('run.py','world.py'):
    path='tools/postona-pg17/'+name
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
        with (here/'manifest.tsv').open() as f:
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
                data=(here/ref).read_bytes() if kind=='local' else git(h3 if kind=='h3' else repo,'show',ref)
                if hashlib.sha256(data).hexdigest()!=row['sha256']:
                    raise ValueError('sha mismatch '+row['source'])
                if phase=='up' and 'postona_ai_v2/01_schema_roles.sql' in row['source']:
                    self.stage('pre-m2-proof',lambda:self.psql('pre-m2-proof','-qAt','-f',str(here/'proof.sql'),role=OWNER,stdout=self.root/'pre-m2-acl.jsonl'))
                    self.result['pre_m2_markers']=[line.split('NOTICE: ')[-1].strip() for line in (self.logs/'pre-m2-proof.log').read_text().splitlines() if 'NOTICE:' in line]
                name=phase+'-'+row['step']
                path=self.root/(name+'.sql'); path.write_bytes(data)
                self.stage(name,lambda:self.psql(name,'-f',str(path),role=OWNER if row['identity']=='owner' else 'postgres'))
        apply('base')
        self.stage('baseline',lambda:self.snapshot('baseline'))
        apply('up')
        self.stage('synthetic-behavior-and-acl',lambda:self.psql('proof','-qAt','-f',str(here/'proof.sql'),role=OWNER,stdout=self.root/'acl.jsonl'))
        for line in (self.logs/'proof.log').read_text().splitlines():
            if 'NOTICE:' in line: print(line)
        self.result['acl']=[json.loads(line) for line in (self.root/'acl.jsonl').read_text().splitlines() if line.startswith('{')]
        self.result['proof_markers']=[line.split('NOTICE: ')[-1].strip() for line in (self.logs/'proof.log').read_text().splitlines() if 'NOTICE:' in line]
        self.stage('owner-boundary-marker',lambda:self.psql('owner-boundary-marker','-qAt','-f',str(here/'owner-boundary-proof.sql')))
        self.result['owner_boundary_markers']=[line.split('NOTICE: ')[-1].strip() for line in (self.logs/'owner-boundary-marker.log').read_text().splitlines() if 'NOTICE:' in line]
        apply('down')
        self.stage('after-down',lambda:self.snapshot('after-down'))
        self.stage('compare',self.compare)
        self.result['baseline_diff_bytes']=(self.root/'baseline.diff').stat().st_size
        self.save()
sys.exit(Survey(args,[],[],[],{}).execute())
