"""M5 regression and context proof on a new Unix-socket PG17 cluster."""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import stat
import sys
from types import SimpleNamespace

parser=argparse.ArgumentParser()
parser.add_argument('--repo',type=Path,default=Path.home()/'Developer/postona-m4b-db')
parser.add_argument('--scratch',type=Path,default=Path('/private/tmp/h4-m5-work'))
parser.add_argument('--mutant',choices=['lease','owner','limit','reason'])
arg=parser.parse_args()
now=datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9)))
if now.hour==23 and now.minute>=50 or now.hour==0 and now.minute<10:
    raise SystemExit('JST maintenance window')
active=sum(stat.S_ISSOCK(f.stat().st_mode) for p in Path('/private/tmp').glob('pgh-*') for f in p.glob('.s.PGSQL.*') if f.exists() and not f.name.endswith('.lock'))
if active>=4: raise SystemExit('Four active PG17 sockets')
repo=arg.repo.resolve();scratch=arg.scratch.resolve()
source=Path(__file__).resolve().parent
candidate=repo/'supabase/candidates/postona_ai_v2'
tests=candidate/'tests'
old=repo/'docs/postona/m4/readers'
sys.path.insert(0,str(repo/'tools/postona-pg17'))
import run as harness
import world
harness.RUNS=scratch/'runs'
manifest=candidate/'world/W-G4R.tsv'
args=SimpleNamespace(expect=source/'expected-acl-m5.json',concurrency=None,prereq_files=[],catalog_audit=tests/'concurrency/acl.py',
    bootstrap_sql=None,prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=manifest,
    world_reference=None,world_only=False,cleanup=True)
up=sorted(candidate.glob('*.sql'))
down=sorted((candidate/'down').glob('*.sql'),reverse=True)
assert len(up)==len(down)==13

class M5Run(harness.Run):
    def sqlfile(self,name,data,role=world.OWNER):
        path=self.root/(name+'.sql')
        path.write_bytes(data)
        self.result.setdefault('test_sha256',{})[name]=hashlib.sha256(data).hexdigest()
        self.stage(name,lambda:self.psql(name,'-f',str(path),role=role))

    def execute_contract(self):
        self.result['suite']='m5' if not arg.mutant else 'mutant-'+arg.mutant
        self.result['input_sha256']={str(p.relative_to(repo)):hashlib.sha256(p.read_bytes()).hexdigest() for p in up+down+[manifest]}
        self.save()
        self.stage('world',lambda:world.install(self,manifest))
        self.stage('world-base',lambda:self.snapshot('world-base'))
        selected=up[:]
        if arg.mutant:
            i=11 if arg.mutant=='reason' else 12
            original=up[i].read_text()
            rules={
                'lease':(" AND g.lease_expires_at>v_now",""),
                'owner':("WHERE r.user_id=v_claim.user_id AND r.brand_id=v_claim.brand_id AND r.provider=v_provider","WHERE r.provider=v_provider"),
                'limit':("ORDER BY gr.slot_at DESC,r.id LIMIT 10","ORDER BY gr.slot_at DESC,r.id LIMIT 11"),
                'reason':("WHEN r.state='skipped' THEN 'GENERATION_FAILED'","WHEN r.state='skipped' THEN 'GENERATION_FAILED' WHEN r.state='failed' THEN 'SEND_REFUSED'"),
            }
            before,after=rules[arg.mutant]
            assert original.count(before)==1
            mutant=original.replace(before,after,1)
            if arg.mutant=='lease':
                mutant=mutant.replace('IF v_claim.lease_expires_at<=clock_timestamp() THEN RETURN NULL; END IF;','')
            selected[i]=self.root/('mutated-'+up[i].name)
            selected[i].write_text(mutant)
            self.result['mutation']={'name':arg.mutant,'original_sha256':hashlib.sha256(original.encode()).hexdigest(),
                'mutated_sha256':hashlib.sha256(mutant.encode()).hexdigest()}
            self.save()
        self.stage('through-12-up',lambda:self.apply('through-12-up',selected[:-1],login=world.OWNER))
        self.stage('baseline',lambda:self.snapshot('baseline'))
        self.stage('m5-up',lambda:self.apply('m5-up',selected[-1:],login=world.OWNER))
        self.stage('audit',lambda:self.audit('audit'))
        self.sqlfile('context',(old/'fixture.sql').read_bytes()+(source/'context.sql').read_bytes(),'postgres')
        if not arg.mutant:
            self.sqlfile('reader-regression',(old/'fixture.sql').read_bytes()+(old/'functional.sql').read_bytes(),'postgres')
        self.stage('audit-after',lambda:self.audit('audit-after'))
        self.stage('m5-down',lambda:self.apply('m5-down',down[:1],login=world.OWNER))
        self.stage('after-down',lambda:self.snapshot('after-down'))
        self.stage('compare-m5',self.compare)
        self.result['baseline_diff_bytes']=(self.root/'baseline.diff').stat().st_size
        self.stage('through-12-down',lambda:self.apply('through-12-down',down[1:],login=world.OWNER))
        self.stage('world-end',lambda:self.snapshot('world-end'))
        def world_compare():
            for suffix in ('schema.sql','roles.sql','databases.txt'):
                assert (self.root/('world-base-'+suffix)).read_bytes()==(self.root/('world-end-'+suffix)).read_bytes(),suffix
        self.stage('compare-world',world_compare)
        self.result['full_world_diff_bytes']=0
        self.save()

r=M5Run(args,up,down,[],{})
rc=r.execute()
if arg.mutant:
    expected={'lease':'FAIL expired claim','owner':'FAIL newest 10 in descending order','limit':'FAIL newest 10 in descending order',
              'reason':'FAIL unknown failed reason null'}[arg.mutant]
    path=r.logs/'context.log'
    log=path.read_text() if path.exists() else ''
    failed=[s['name'] for s in r.result['stages'] if s['status']=='FAIL']
    detected=rc!=0 and failed==['context'] and (expected in log or (arg.mutant=='owner' and 'FAIL other owner never sees first history' in log)) and all(r.result['cleanup'].values())
    (r.root/'MUTATION-RESULT.json').write_text(json.dumps({'mutant':arg.mutant,'expected':expected,'detected':detected,'run_id':r.root.name},indent=2)+'\n')
    print('DETECTED' if detected else 'NOT_DETECTED',arg.mutant,r.root,flush=True)
    rc=0 if detected else 1
sys.exit(rc)
