"""M4b local synthetic PG17 proof; only a new Unix-socket cluster."""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import stat
import subprocess
import sys
from types import SimpleNamespace

parser=argparse.ArgumentParser()
parser.add_argument('suite',choices=['smoke','functional','reactivation','concurrency'])
parser.add_argument('--repo',type=Path,default=Path.home()/'Developer/postona-m4b-db')
parser.add_argument('--scratch',type=Path,default=Path('/private/tmp/h4-m4b-work'))
parser.add_argument('--mutant',choices=['owner','priority','claimed','limit','leak'])
arg=parser.parse_args()
if arg.mutant and arg.suite!='functional': parser.error('mutations require functional suite')
now=datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9)))
if now.hour==23 and now.minute>=50 or now.hour==0 and now.minute<10:
    raise SystemExit('JST maintenance window')
active=sum(stat.S_ISSOCK(f.stat().st_mode) for p in Path('/private/tmp').glob('pgh-*') for f in p.glob('.s.PGSQL.*') if f.exists() and not f.name.endswith('.lock'))
if active>=4: raise SystemExit('Four active PG17 sockets')
repo=arg.repo.resolve();scratch=arg.scratch.resolve()
source=Path(__file__).resolve().parent
candidate=repo/'supabase/candidates/postona_ai_v2'
tests=candidate/'tests'
sys.path.insert(0,str(repo/'tools/postona-pg17'))
import run as harness
import world
harness.RUNS=scratch/'runs'
manifest=candidate/'world/W-G4R.tsv'
exp=source/'expected-acl-m4b.json'
args=SimpleNamespace(expect=exp,concurrency=None,prereq_files=[],catalog_audit=tests/'concurrency/acl.py',
    bootstrap_sql=None,prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=manifest,
    world_reference=None,world_only=False,cleanup=True)
up=sorted(candidate.glob('*.sql'))
down=sorted((candidate/'down').glob('*.sql'),reverse=True)
assert len(up)==len(down)==12
g5='21a5cad4b71de63265db8517da93c6efc60cdde8'
def show(commit,path):
    return subprocess.check_output(['git','-C',str(repo),'show',commit+':'+path])

class M4Run(harness.Run):
    def sqlfile(self,name,data,role=world.OWNER):
        path=self.root/(name+'.sql')
        path.write_bytes(data if isinstance(data,bytes) else data.encode())
        self.result.setdefault('test_sha256',{})[name]=hashlib.sha256(path.read_bytes()).hexdigest()
        self.stage(name,lambda:self.psql(name,'-f',str(path),role=role))

    def install_world(self):
        world.install(self,manifest)
        if arg.suite=='reactivation':
            # Same pinned real X service-end world used in H4 M3a.
            self.sqlfile('drop-mock-authority','DROP TABLE public.x_account_publish_authority;')
            for name in ('20260922045046_social_mobile_content_settings_candidate.sql',
                         '20261003120000_social_mobile_content_settings_hardening.sql',
                         '20261006160000_vault_account_brand_post_completion.sql',
                         '20261006160100_social_mobile_publish_settings_reader.sql',
                         '20261006160200_x_account_publish_authority.sql'):
                self.sqlfile('world-'+name[:14],show(g5,'supabase/migrations/'+name))
            for name in ('001_x_publish_entitlement_guard.sql','002_x_service_end_saga_stop.sql'):
                self.sqlfile('world-'+name[:3]+'-x-stop',(repo/'supabase/candidates/postona_x_publish_entitlement'/name).read_bytes())

    def execute_contract(self):
        self.result['suite']=arg.suite if not arg.mutant else 'mutant-'+arg.mutant
        self.result['input_sha256']={str(p.relative_to(repo)):hashlib.sha256(p.read_bytes()).hexdigest() for p in up+down+[manifest]}
        self.save()
        self.stage('world',self.install_world)
        self.stage('world-base',lambda:self.snapshot('world-base'))
        self.stage('m3-up',lambda:self.apply('m3-up',up[:-1],login=world.OWNER))
        self.stage('baseline',lambda:self.snapshot('baseline'))
        self.stage('access-before',lambda:self.psql('access-before','-qAt','-f',str(source/'catalog-access.sql'),stdout=self.root/'access-before.json'))
        input12=up[-1]
        if arg.mutant:
            original=input12.read_text()
            rules={
              'owner':("IF v_user IS NULL OR p_brand IS DISTINCT FROM 'u_'||substr(md5(v_user::text),1,24) THEN RETURN NULL; END IF;\n  IF postona_ai.brand_owner_v2(p_brand) IS DISTINCT FROM v_user THEN RETURN NULL; END IF;",
                       "IF v_user IS NULL THEN RETURN NULL; END IF;"),
              'priority':("WHEN v_instance IS NULL THEN 'unavailable'","WHEN false THEN 'unavailable'"),
              'claimed':("AND g.state IN ('saved','skipped','failed') AND i.value->>'provider' IN ('x','threads')",
                         "AND i.value->>'provider' IN ('x','threads')"),
              'limit':("FILTER (WHERE r.n<=100)","FILTER (WHERE true)"),
              'leak':("'checkedAt',statement_timestamp(),'stopAll',v_stop_all","'checkedAt',statement_timestamp(),'rawCredentialGeneration',v_x.credential_generation,'stopAll',v_stop_all")}
            before,after=rules[arg.mutant]
            assert original.count(before)==1,arg.mutant
            input12=self.root/'mutated-12.sql';input12.write_text(original.replace(before,after,1))
            self.result['mutation']={'name':arg.mutant,'original_sha256':hashlib.sha256(original.encode()).hexdigest(),
                'mutated_sha256':hashlib.sha256(input12.read_bytes()).hexdigest()}
            self.save()
        self.stage('m4-up',lambda:self.apply('m4-up',[input12],login=world.OWNER))
        self.stage('access-after',lambda:self.psql('access-after','-qAt','-f',str(source/'catalog-access.sql'),stdout=self.root/'access-after.json'))
        def access_compare():
            assert (self.root/'access-before.json').read_bytes()==(self.root/'access-after.json').read_bytes(), 'existing access/definitions changed'
        self.stage('compare-existing-access',access_compare)
        self.stage('audit',lambda:self.audit('audit'))
        if arg.suite=='functional':
            self.sqlfile('functional',(source/'fixture.sql').read_bytes()+(source/'functional.sql').read_bytes(),'postgres')
        elif arg.suite=='reactivation':
            self.sqlfile('reactivation',(source/'fixture.sql').read_bytes()+(source/'reactivation.sql').read_bytes(),'postgres')
        elif arg.suite=='concurrency':
            self.stage('concurrency',lambda:self.command('concurrency',
              [sys.executable,source/'concurrency.py',self.socket,harness.PORT,self.logs],timeout=180))
        self.stage('audit-after',lambda:self.audit('audit-after'))
        self.stage('m4-down',lambda:self.apply('m4-down',[down[0]],login=world.OWNER))
        self.stage('after-down',lambda:self.snapshot('after-down'))
        self.stage('compare-m4',self.compare)
        self.result['baseline_diff_bytes']=(self.root/'baseline.diff').stat().st_size
        self.stage('m3-down',lambda:self.apply('m3-down',down[1:],login=world.OWNER))
        self.stage('world-end',lambda:self.snapshot('world-end'))
        def world_compare():
            for suffix in ('schema.sql','roles.sql','databases.txt'):
                assert (self.root/('world-base-'+suffix)).read_bytes()==(self.root/('world-end-'+suffix)).read_bytes(),suffix
        self.stage('compare-world',world_compare)
        self.result['full_world_diff_bytes']=0
        self.save()

r=M4Run(args,up,down,[],{})
rc=r.execute()
if arg.mutant:
    expected={'owner':'FAIL other person overview hidden','priority':'FAIL unavailable outranks off pause and connection',
              'claimed':'FAIL five reservation statuses','limit':'FAIL 100 entry cap','leak':'FAIL overview exact keys'}[arg.mutant]
    path=r.logs/'functional.log'
    log=path.read_text() if path.exists() else ''
    failed=[s['name'] for s in r.result['stages'] if s['status']=='FAIL']
    detected=rc!=0 and failed==['functional'] and expected in log and all(r.result['cleanup'].values())
    (r.root/'MUTATION-RESULT.json').write_text(json.dumps({'mutant':arg.mutant,'expected':expected,
        'detected':detected,'run_id':r.root.name},indent=2)+'\n')
    print('DETECTED' if detected else 'NOT_DETECTED',arg.mutant,r.root,flush=True)
    rc=0 if detected else 1
sys.exit(rc)
