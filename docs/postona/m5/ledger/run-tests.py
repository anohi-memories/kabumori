"""M5 design 35: pinned common ledger, isolated PG17 Unix socket, no TCP."""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace

parser=argparse.ArgumentParser()
parser.add_argument('--repo',type=Path,default=Path.home()/'Developer/postona-m4b-db')
parser.add_argument('--scratch',type=Path,default=Path('/private/tmp/h4-m5-ledger'))
parser.add_argument('--sql-only',action='store_true')
parser.add_argument('--mutant',choices=['stop','retry','permit','deleted'])
arg=parser.parse_args()
now=datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9)))
if now.hour==23 and now.minute>=50 or now.hour==0 and now.minute<10:
    raise SystemExit('JST maintenance window')
repo=arg.repo.resolve();scratch=arg.scratch.resolve()
if sum((p/'data/postmaster.pid').exists() for p in (scratch/'runs').glob('run-*'))>=2:
    raise SystemExit('H4 two-cluster limit')
source=Path(__file__).resolve().parent
candidate=repo/'supabase/candidates/postona_ai_v2'
old=repo/'docs/postona/m4/readers'
sys.path.insert(0,str(repo/'tools/postona-pg17'))
import run as harness
import world
harness.RUNS=scratch/'runs'
manifest=candidate/'world/W-G4R.tsv'
ledger=[next((repo/'supabase/migrations').glob(prefix+'*.sql')) for prefix in ['20261010050613','20261017120000','20261017150000']]
up=sorted(candidate.glob('*.sql'))
down=sorted((candidate/'down').glob('*.sql'),reverse=True)
assert len(up)==len(down)==14
args=SimpleNamespace(expect=source/'expected-acl-m5-ledger.json',concurrency=None,prereq_files=[],catalog_audit=candidate/'tests/concurrency/acl.py',
    bootstrap_sql=None,prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=manifest,
    world_reference=None,world_only=False,cleanup=True)

class M5Run(harness.Run):
    def sqlfile(self,name,data,role='postgres'):
        path=self.root/(name+'.sql')
        path.write_bytes(data)
        self.result.setdefault('test_sha256',{})[name]=hashlib.sha256(data).hexdigest()
        self.stage(name,lambda:self.psql(name,'-f',str(path),role=role))

    def seed(self):
        one=(old/'fixture.sql').read_text()
        # Only the account, provider connection, consent and plan fixture is
        # needed. Omit the unrelated historical reservation seed: the actual
        # service-end cleanup can then erase the claim without an X purge world.
        one=one[:one.index("SET LOCAL ROLE postona_ai_daily_runner;\nSELECT pg_temp.eq(postona_ai.generate_save_v2")]
        two=one
        for before,after in [
            ('000000000081','000000000091'),('000000000082','000000000092'),
            ('00000000100','00000000200'),('81001','82001'),('81002','82002'),
            ('sa_survey_threads','sa_ledger_other_threads'),("md5('a')||md5('b')","md5('c')||md5('d')"),
            ('synthetic_x','synthetic_other_x'),('synthetic_threads','synthetic_other_threads'),
        ]:
            two=two.replace(before,after)
        addition=(source/'claim-fixture.sql').read_text()
        self.sqlfile('seed-primary',(one+addition).encode())
        self.sqlfile('seed-other',(two+addition).encode())

    def integration(self):
        # A synthetic login has only SET access to the daily role.
        self.psql('integration-login','-c','CREATE ROLE h4_m5_daily_test LOGIN NOINHERIT; GRANT postona_ai_daily_runner TO h4_m5_daily_test WITH INHERIT FALSE, SET TRUE;')
        socket=str(self.socket/('.s.PGSQL.'+harness.PORT))
        command=['/opt/homebrew/bin/deno','run','--cached-only','--no-lock','--no-config','--node-modules-dir=none',
            '--allow-net=unix:'+socket,'--allow-read='+str(self.socket),'--allow-write='+socket,
            str(repo/'docs/postona/m5/ledger/integration.ts'),str(self.socket),harness.PORT]
        env={**harness.ENV,'DENO_DIR':str(Path.home()/'Library/Caches/deno')}
        try:
            with (self.logs/'integration.log').open('w') as log:
                subprocess.run(command,env=env,stdin=subprocess.DEVNULL,stdout=log,stderr=log,check=True,timeout=120)
        finally:
            self.psql('integration-drop-login','-c','DROP ROLE h4_m5_daily_test;')

    def execute_contract(self):
        self.result['suite']='m5-ledger' if not arg.mutant else 'mutant-'+arg.mutant
        self.result['input_sha256']={str(p.relative_to(repo)):hashlib.sha256(p.read_bytes()).hexdigest() for p in up+down+ledger+[manifest]}
        self.save()
        self.stage('world',lambda:world.install(self,manifest))
        self.stage('common-ledger-up',lambda:self.apply('common-ledger-up',ledger,login=world.OWNER))
        self.stage('world-ledger-base',lambda:self.snapshot('world-ledger-base'))
        self.stage('through-13-up',lambda:self.apply('through-13-up',up[:-1],login=world.OWNER))
        self.stage('baseline',lambda:self.snapshot('baseline'))
        input14=up[-1]
        if arg.mutant:
            original=input14.read_text()
            rules={
                'stop':("v_claim:=postona_ai.generation_ai_authorize_v2(p_claim_id);\n  IF v_claim.id IS NULL THEN RETURN jsonb_build_object('code','CLAIM_NOT_ELIGIBLE'); END IF;\n  RETURN postona_ai.generation_ai_ledger_internal_v2('mark_sent'",
                       "SELECT * INTO v_claim FROM postona_ai.generation_claims_v2 WHERE id=p_claim_id;\n  IF v_claim.id IS NULL THEN RETURN jsonb_build_object('code','CLAIM_NOT_ELIGIBLE'); END IF;\n  RETURN postona_ai.generation_ai_ledger_internal_v2('mark_sent'"),
                'retry':("IF p_action IN ('reserve','mark_sent') AND p_attempt=2 AND NOT EXISTS (","IF false AND NOT EXISTS ("),
                'permit':("IF v_result->'may_send'='true'::jsonb THEN","IF true THEN"),
                'deleted':("RETURN postona_ai.generation_ai_ledger_internal_v2('settle',","IF NOT EXISTS(SELECT 1 FROM postona_ai.generation_claims_v2 WHERE id=p_claim_id) THEN RETURN jsonb_build_object('code','CLAIM_NOT_ELIGIBLE'); END IF;\n  RETURN postona_ai.generation_ai_ledger_internal_v2('settle',"),
            }
            before,after=rules[arg.mutant]
            assert original.count(before)==1
            input14=self.root/('mutated-'+input14.name);input14.write_text(original.replace(before,after,1))
            self.result['mutation']={'name':arg.mutant,'original_sha256':hashlib.sha256(original.encode()).hexdigest(),
                'mutated_sha256':hashlib.sha256(input14.read_bytes()).hexdigest()}
            self.save()
        self.stage('m5-ledger-up',lambda:self.apply('m5-ledger-up',[input14],login=world.OWNER))
        self.stage('audit',lambda:self.audit('audit'))
        self.seed()
        self.sqlfile('ledger-functional',(source/'ledger-functional.sql').read_bytes())
        if not arg.sql_only and not arg.mutant:
            self.stage('integration',self.integration)
        self.stage('audit-after',lambda:self.audit('audit-after'))
        self.stage('m5-ledger-down',lambda:self.apply('m5-ledger-down',down[:1],login=world.OWNER))
        self.stage('after-down',lambda:self.snapshot('after-down'))
        self.stage('compare-m5',self.compare)
        self.result['baseline_diff_bytes']=(self.root/'baseline.diff').stat().st_size
        self.stage('through-13-down',lambda:self.apply('through-13-down',down[1:],login=world.OWNER))
        self.stage('world-ledger-end',lambda:self.snapshot('world-ledger-end'))
        def world_compare():
            for suffix in ('schema.sql','roles.sql','databases.txt'):
                assert (self.root/('world-ledger-base-'+suffix)).read_bytes()==(self.root/('world-ledger-end-'+suffix)).read_bytes(),suffix
        self.stage('compare-world-ledger',world_compare)
        self.result['full_world_ledger_diff_bytes']=0
        self.save()

r=M5Run(args,up,down,[],{})
rc=r.execute()
if arg.mutant:
    expected={'stop':'FAIL stop prevents mark','retry':'FAIL attempt 2 before first denied',
              'permit':'FAIL mark replay denied','deleted':'FAIL settle after actual claim erase'}[arg.mutant]
    p=r.logs/'ledger-functional.log'
    failed=[s['name'] for s in r.result['stages'] if s['status']=='FAIL']
    detected=rc!=0 and failed==['ledger-functional'] and p.exists() and expected in p.read_text() and all(r.result['cleanup'].values())
    (r.root/'MUTATION-RESULT.json').write_text(json.dumps({'mutant':arg.mutant,'expected':expected,'detected':detected,'run_id':r.root.name},indent=2)+'\n')
    print('DETECTED' if detected else 'NOT_DETECTED',arg.mutant,r.root,flush=True)
    rc=0 if detected else 1
sys.exit(rc)
