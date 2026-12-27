"""H4 M3a tests; start only disposable PG17 Unix-socket clusters."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace

parser=argparse.ArgumentParser()
parser.add_argument('suite')
parser.add_argument('--repo',type=Path,default=Path(__file__).resolve().parents[4])
parser.add_argument('--scratch',type=Path,default=Path('/private/tmp/h4-m3a-work'))
arg=parser.parse_args()
repo=arg.repo.resolve()
scratch=arg.scratch.resolve()
source=Path(__file__).resolve().parent
candidate=repo/'supabase/candidates/postona_ai_v2'
tests=candidate/'tests'
sys.path.insert(0,str(repo/'tools/postona-pg17'))
import run as harness
import world

harness.RUNS=scratch/'runs'
ir12=arg.suite.startswith('ir12')
extended=arg.suite.startswith('deletion')
manifest=candidate/'world'/('W-IR12.tsv' if ir12 else 'W-G4R.tsv')
exp=source/('expected-acl-ir12.json' if ir12 else 'expected-acl-m3a.json')
args=SimpleNamespace(expect=exp,concurrency=None,prereq_files=[],catalog_audit=tests/'concurrency/acl.py',
    bootstrap_sql=None,prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=manifest,
    world_reference=None,world_only=False,cleanup=True)
mutation=arg.suite.split('-mutant-',1)[1] if '-mutant-' in arg.suite else None
if mutation:
    args.mutation_spec=tests/'negative'/('m2f-ir12/'+mutation+'.json' if ir12 and mutation in ('N6','N11','N12') else mutation+'.json')
    spec=json.loads(args.mutation_spec.read_text())
    mutation_case=json.loads((tests/'negative/manifest.json').read_text())[mutation]
up=sorted(candidate.glob('0[1-7]_*.sql')) if ir12 else sorted(candidate.glob('*.sql'))
down=sorted((candidate/'down').glob('0[1-7]_*.sql' if ir12 else '*.sql'),reverse=True)
base=repo/'docs/postona/m2g'
g5='21a5cad4b71de63265db8517da93c6efc60cdde8'
def show(commit,path):
    return subprocess.check_output(['git','-C',str(repo),'show',commit+':'+path])

class M3Run(harness.Run):
    def sqlfile(self,name,data,role=world.OWNER):
        path=self.root/(name+'.sql')
        path.write_bytes(data if isinstance(data,bytes) else data.encode())
        self.stage(name,lambda:self.psql(name,'-f',str(path),role=role))

    def install_world(self):
        world.install(self,manifest)
        if extended:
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
        self.result['suite']=arg.suite
        self.result['input_sha256']={str(p.relative_to(repo)):hashlib.sha256(p.read_bytes()).hexdigest() for p in up+down+[manifest]}
        self.save()
        self.stage('world',self.install_world)
        self.stage('baseline',lambda:self.snapshot('baseline'))
        if mutation: self.stage('mutation',self.mutate)
        self.stage('up',lambda:self.apply('up',self.up,login=world.OWNER))
        self.stage('audit',lambda:self.audit('audit'))
        if not ir12: self.sqlfile('public-acl',(source/'public-acl.sql').read_bytes(),'postgres')
        if ir12:
            if mutation:
                case=mutation_case['case']
                assert mutation_case['stage']=='concurrency', 'ACL mutant must have failed audit'
                command=([sys.executable,source/'ir12-contract.py',self.socket,harness.PORT,self.logs,exp,case]
                    if mutation=='N11' else [sys.executable,tests/'concurrency/run.py',self.socket,harness.PORT,self.logs,
                    '--m2f','--cases',case,'--expect-contract',exp,'--down-guard',candidate/'down/04_g3_down.sql'])
                self.stage('ir12-concurrency',lambda:self.command('ir12-concurrency',command,timeout=180))
            elif arg.suite.startswith('ir12-adjusted-'):
                case=arg.suite.removeprefix('ir12-adjusted-')
                self.stage('ir12-adjusted',lambda:self.command('ir12-adjusted',
                  [sys.executable,source/'ir12-contract.py',self.socket,harness.PORT,self.logs,exp,case],timeout=480))
            elif arg.suite.startswith('ir12-case-'):
                case=arg.suite.removeprefix('ir12-case-')
                self.stage('ir12-concurrency',lambda:self.command('ir12-concurrency',
                  [sys.executable,tests/'concurrency/run.py',self.socket,harness.PORT,self.logs,
                   '--m2f','--cases',case,'--expect-contract',exp,'--down-guard',candidate/'down/04_g3_down.sql'],timeout=480))
            elif arg.suite in ('ir12','ir12-contract'):
                for p in sorted((tests/'functional').glob('*.sql')):
                    if arg.suite=='ir12-contract' and p.name.startswith('05'):
                        data=p.read_text().replace("'SERVICE_NOT_ACTIVE','suspended service start'","'CONSENT_REVOKED','suspended service start'").replace("'SERVICE_NOT_ACTIVE','deletion refuses start'","'CONSENT_REVOKED','deletion refuses start'")
                        self.sqlfile('functional-'+p.stem,data,world.OWNER)
                    else:
                        self.stage('functional-'+p.stem,lambda:self.psql('functional-'+p.stem,'-f',str(p),role=world.OWNER))
            else:
                mode=arg.suite.removeprefix('ir12-')
                for p in sorted((base/'implementation-v2.7/regressions'/mode).glob('*.sql')):
                    # Historic fixtures contain absolute includes. Resolve only
                    # their candidate-relative suffix in the selected checkout.
                    import re
                    def local_include(match):
                        target=(repo/match.group(1)).resolve(strict=True)
                        assert target.is_relative_to(repo/'supabase/candidates')
                        return "\\i '"+str(target).replace("'","''")+"'"
                    s=re.sub(r"(?m)^\\i[ \t]+/[^\r\n]*?/(supabase/candidates/[^\r\n]+)$",local_include,p.read_text())
                    self.sqlfile('regression-'+p.stem,s,'postgres')
        elif mutation:
            case=mutation_case['case']
            assert mutation_case['stage']=='concurrency', 'ACL mutant must have failed audit'
            self.stage('m2g-concurrency',lambda:self.command('m2g-concurrency',
              [sys.executable,tests/'concurrency/m2g_cases.py',self.socket,harness.PORT,self.logs,
               '--cases',case,'--expect-contract',exp],timeout=180))
        elif arg.suite=='g4r-cleanup-control':
            self.stage('m2g-cleanup-control',lambda:self.command('m2g-cleanup-control',
              [sys.executable,source/'regression-cleanup.py',self.socket,harness.PORT,self.logs,exp],timeout=180))
        elif arg.suite.startswith('g4r-case-'):
            case=arg.suite.removeprefix('g4r-case-')
            self.stage('m2g-concurrency',lambda:self.command('m2g-concurrency',
              [sys.executable,tests/'concurrency/m2g_cases.py',self.socket,harness.PORT,self.logs,
               '--cases',case,'--expect-contract',exp],timeout=180))
        elif arg.suite=='g4r':
            original=(base/'implementation-v2.7/functional.sql').read_bytes()
            cases=(base/'reconnect-v2.8/reconnect-cases.sql').read_bytes()
            marker=b'-- success, committed for the later start'
            assert original.count(marker)==1
            self.sqlfile('m2g-functional',original.replace(marker,cases+b'\n'+marker),'postgres')

        elif arg.suite=='deletion':
            for name in ('deletion-probe.sql',):
                self.sqlfile(name.removesuffix('.sql'),(source/name).read_bytes(),'postgres')
        elif arg.suite=='deletion-refusals':
            self.sqlfile('refusals',(source/'refusals.sql').read_bytes(),'postgres')
        elif arg.suite=='deletion-evidence':
            self.sqlfile('evidence',(source/'evidence.sql').read_bytes(),'postgres')
            def refuse_down():
                try:
                    self.psql('down-refusal','-f',str(down[0]),role=world.OWNER)
                except subprocess.CalledProcessError:
                    assert 'POSTONA_UNCONFIRMED_EVIDENCE_PRESENT' in (self.logs/'down-refusal.log').read_text()
                else:
                    raise AssertionError('down removed retained evidence')
            self.stage('down-refusal',refuse_down)
            self.sqlfile('expiry-purge',"""BEGIN;
                DO $$BEGIN IF (SELECT count(*) FROM postona_ai.unconfirmed_posts_v2)<>4 THEN RAISE EXCEPTION 'evidence lost'; END IF; END$$;
                UPDATE postona_ai.unconfirmed_posts_v2 SET expires_at=clock_timestamp()-interval '1 second';
                SET LOCAL ROLE service_role;
                DO $$BEGIN IF public.postona_ai_service_end_erase('00000000-0000-4000-8000-000000000081') IS DISTINCT FROM '{"code":"ok","unknown":{"x":0,"threads":0}}'::jsonb THEN RAISE EXCEPTION 'expired witness counted'; END IF; END$$;
                RESET ROLE;
                SET LOCAL ROLE postona_resv_worker;
                DO $$BEGIN IF postona_ai.unconfirmed_purge_v2(1)<>1 OR postona_ai.unconfirmed_purge_v2(100)<>3 THEN RAISE EXCEPTION 'incorrect expiry purge'; END IF; END$$;
                COMMIT;""",'postgres')
        elif arg.suite=='deletion-concurrency':
            self.stage('concurrency',lambda:self.command('concurrency',
              [sys.executable,source/'concurrency.py',self.socket,harness.PORT,self.logs],timeout=180))
        self.stage('audit-after',lambda:self.audit('audit-after'))
        self.stage('down',lambda:self.apply('down',down,login=world.OWNER))
        self.stage('after-down',lambda:self.snapshot('after-down'))
        self.stage('compare',self.compare)
        self.result['baseline_diff_bytes']=(self.root/'baseline.diff').stat().st_size
        self.save()

r=M3Run(args,up,down,[],{})
rc=r.execute()
if mutation:
    failed=[x['name'] for x in r.result['stages'] if x['status']=='FAIL']
    witness=''
    if failed==['audit'] and (r.root/'audit.json').exists():
        witness=json.dumps(json.loads((r.root/'audit.json').read_text())['errors'])
    if failed in (['m2g-concurrency'],['ir12-concurrency']) and (r.logs/'M2-CONCURRENCY.json').exists():
        witness=json.dumps(json.loads((r.logs/'M2-CONCURRENCY.json').read_text()))
    detected=rc!=0 and spec['expected_error'] in witness and all(r.result['cleanup'].values())
    (r.root/'MUTATION-RESULT.json').write_text(json.dumps({'mutation':mutation,'detected':detected,'expected_error':spec['expected_error'],
        'witness':witness,'run_id':r.root.name},indent=2)+'\n')
    print('DETECTED' if detected else 'NOT_DETECTED',mutation,r.root,flush=True)
    rc=0 if detected else 1
sys.exit(rc)
