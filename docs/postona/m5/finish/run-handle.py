"""Design 39 pending handle regression on one new PG17 Unix socket."""
import argparse
import datetime
import hashlib
from pathlib import Path
import sys
from types import SimpleNamespace
parser=argparse.ArgumentParser()
parser.add_argument('--repo',type=Path,default=Path.home()/'Developer/postona-m4b-db')
parser.add_argument('--scratch',type=Path,default=Path('/private/tmp/h4-m5-finish'))
parser.add_argument('--mutant',action='store_true')
arg=parser.parse_args()
now=datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9)))
if now.hour==23 and now.minute>=50 or now.hour==0 and now.minute<10: raise SystemExit('JST maintenance window')
repo=arg.repo.resolve();scratch=arg.scratch.resolve();source=Path(__file__).resolve().parent
if sum((p/'data/postmaster.pid').exists() for p in (scratch/'runs').glob('run-*'))>=2: raise SystemExit('H4 two-cluster limit')
candidate=repo/'supabase/candidates/postona_ai_v2'
old=repo/'docs/postona/m4/readers'
sys.path.insert(0,str(repo/'tools/postona-pg17'))
import run as harness,world
harness.RUNS=scratch/'runs'
manifest=candidate/'world/W-G4R.tsv'
up=sorted(candidate.glob('*.sql'))[:13]
down=list(reversed(sorted((candidate/'down').glob('*.sql'))[:13]))
assert up[-1].name.startswith('13_') and down[0].name.startswith('13_')
args=SimpleNamespace(expect=repo/'docs/postona/m5/generator/expected-acl-m5.json',concurrency=None,prereq_files=[],catalog_audit=candidate/'tests/concurrency/acl.py',
 bootstrap_sql=None,prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=manifest,world_reference=None,world_only=False,cleanup=True)
class HandleRun(harness.Run):
 def sqlfile(self,name,data):
  path=self.root/(name+'.sql');path.write_bytes(data)
  self.result.setdefault('test_sha256',{})[name]=hashlib.sha256(data).hexdigest()
  self.stage(name,lambda:self.psql(name,'-f',str(path),role='postgres'))
 def execute_contract(self):
  self.result['suite']='handle-mutant' if arg.mutant else 'handle'
  self.result['input_sha256']={str(p.relative_to(repo)):hashlib.sha256(p.read_bytes()).hexdigest() for p in up+down+[manifest]}
  self.save()
  self.stage('world',lambda:world.install(self,manifest))
  self.stage('baseline',lambda:self.snapshot('baseline'))
  selected=up[:]
  if arg.mutant:
   original=up[11].read_text();before="nullif(nullif(s.handle,''),'pending')";after="nullif(s.handle,'')"
   assert original.count(before)==1
   mutated=self.root/'mutated-12.sql';mutated.write_text(original.replace(before,after,1));selected[11]=mutated
   self.result['mutation']={'name':'handle','original_sha256':hashlib.sha256(original.encode()).hexdigest(),'mutated_sha256':hashlib.sha256(mutated.read_bytes()).hexdigest()};self.save()
  self.stage('through-13-up',lambda:self.apply('through-13-up',selected,login=world.OWNER))
  self.stage('audit',lambda:self.audit('audit'))
  self.sqlfile('handle',(old/'fixture.sql').read_bytes()+(source/'handle.sql').read_bytes())
  self.sqlfile('reader-regression',(old/'fixture.sql').read_bytes()+(old/'functional.sql').read_bytes())
  self.stage('audit-after',lambda:self.audit('audit-after'))
  self.stage('down',lambda:self.apply('down',down,login=world.OWNER))
  self.stage('after-down',lambda:self.snapshot('after-down'))
  self.stage('compare',self.compare)
  self.result['baseline_diff_bytes']=(self.root/'baseline.diff').stat().st_size;self.save()
r=HandleRun(args,up,down,[],{})
rc=r.execute()
if arg.mutant:
 import json
 p=r.logs/'handle.log'
 detected=rc!=0 and [s['name'] for s in r.result['stages'] if s['status']=='FAIL']==['handle'] and p.exists() and 'FAIL pending hidden' in p.read_text() and all(r.result['cleanup'].values())
 (r.root/'MUTATION-RESULT.json').write_text(json.dumps({'mutant':'handle','detected':detected,'run_id':r.root.name},indent=2)+'\n')
 print('DETECTED' if detected else 'NOT_DETECTED',r.root,flush=True)
 rc=0 if detected else 1
sys.exit(rc)
