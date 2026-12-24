"""M6 candidate proof, fresh isolated PG17 Unix socket, synthetic fixtures only."""
import datetime, hashlib, json, stat, sys, subprocess
from pathlib import Path
from types import SimpleNamespace
repo=Path(__file__).resolve().parents[3]
c=repo/'supabase/candidates/postona_ai_v2'
h=repo/'tools/postona-pg17'
sys.path.insert(0,str(h)); import run as harness; import world
sys.path.insert(0,str(h/'concurrency')); sys.path.insert(0,str(c/'tests/concurrency'))
from session import Session
import fixture, m2f_fixture as g4
from acl import lit
import uuid
harness.RUNS=Path.home()/'Developer'/'postona-pg17-runs'/'h2-m6-finish-20261223-14'
args=SimpleNamespace(expect=None,concurrency=None,prereq_files=[],catalog_audit=None,bootstrap_sql=None,prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=c/'world/W-G4R.tsv',world_reference=None,world_only=False,cleanup=True)
ledger=[next((repo/'supabase/migrations').glob(p+'*.sql')) for p in ('20261010050613','20261017120000','20261017150000')]
inputs=sorted(c.glob('*.sql')); assert len(inputs)==15
sigs=['postona_ai.start_v2(uuid,uuid)','postona_threads_resv.claim_due(text,integer,integer)','postona_threads_resv.preflight(uuid,uuid)','public.threads_manual_publish_authorize(uuid,text,boolean)','postona_ai.service_end_remains_v2(uuid)','public.postona_ai_service_end_erase(uuid)','postona_ai.m4b_connection_v2(uuid,text,text)','postona_ai.ai_overview_v2(text)','postona_g4_credential.threads_publish_credential_verdict(uuid,text)']
class Proof(harness.Run):
    def fingerprints(self,label):
        values=','.join(lit(s) for s in sigs)
        with Session(self.socket,harness.PORT,'postgres',self.logs/(label+'.log')) as db:
            data=json.loads(db.query(f"SELECT jsonb_object_agg(sig,jsonb_build_object('md5',md5(p.prosrc),'owner',p.proowner::regrole::text,'acl',p.proacl::text,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile)) FROM unnest(ARRAY[{values}]) sig JOIN pg_proc p ON p.oid=to_regprocedure(sig);"))
        (self.root/(label+'.json')).write_text(json.dumps(data,indent=2));return data
    def setup(self):
        with Session(self.socket,harness.PORT,'postgres',self.logs/'setup.log') as db:
            fixture.install_actors(db)
            db.query('CREATE ROLE m6_threads_runner LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE; GRANT postona_threads_refresh_runner TO m6_threads_runner WITH INHERIT FALSE,SET TRUE;')
            people=[]
            for i in range(14):
                user,session=str(uuid.uuid4()),str(uuid.uuid4())
                with Session(self.socket,harness.PORT,world.OWNER,self.logs/f'identity-{i}.log') as owner:
                    brand,x,threads=g4.seed_identity(owner,user,session)
                with Session(self.socket,harness.PORT,fixture.PERSON,self.logs/f'person-{i}.log') as person:
                    person.query(fixture.claims(user,session));assert person.query("SELECT public.start_x_autopost_service()->>'status';")=='active'
                    with Session(self.socket,harness.PORT,world.OWNER,self.logs/f'providers-{i}.log') as owner:
                        assert g4.seed_providers(owner,user,session,brand,x,threads)['threads_verified']
                    db.query(f"INSERT INTO postona_ai.plans_v2 VALUES({lit(user)}::uuid,true,true,50);")
                    tm=db.query("SELECT to_char(clock_timestamp() AT TIME ZONE 'Asia/Tokyo','HH24:MI');")
                    settings=json.dumps({'theme':'synthetic','tone':'plain','frequency':{'perDay':1},'posting_window':{'start':tm,'end':tm}})
                    for p in ('x','threads'):
                        assert json.loads(person.query(f"SELECT postona_ai.update_settings_with_consent_v2({lit(brand)},{lit(p)},{lit(settings)}::jsonb,0,repeat('a',64));"))['code']=='ok'
                        assert json.loads(person.query(f"SELECT postona_ai.set_enabled_v2({lit(brand)},{lit(p)},true);"))['code']=='ok'
                    db.query(f"UPDATE postona_ai.consents_v2 SET granted_at=clock_timestamp()-interval '1 day' WHERE user_id={lit(user)}::uuid;")
                # Fixture's stored verification must predate the synthetic custody age.
                with Session(self.socket,harness.PORT,world.OWNER,self.logs/f'age-{i}.log') as owner:
                    owner.query(f"UPDATE public.social_accounts SET verified_at=clock_timestamp()-interval '50 days' WHERE id={lit(threads)}; UPDATE public.threads_account_credential_custody SET recorded_at=clock_timestamp()-interval '49 days',expires_at=clock_timestamp()+interval '10 days' WHERE social_account_id={lit(threads)};")
                people.append(dict(user=user,session=session,brand=brand,x=x,threads=threads))
        (self.root/'fixture.json').write_text(json.dumps(people))
    def integration(self):
        socket=str(self.socket/('.s.PGSQL.'+harness.PORT))
        command=['/opt/homebrew/bin/deno','run','--cached-only','--no-lock','--no-config','--node-modules-dir=none','--allow-net=unix:'+socket,'--allow-read='+str(self.socket),'--allow-write='+socket,str(Path(__file__).with_name('refresh-proof.ts')),str(self.socket),harness.PORT,(self.root/'fixture.json').read_text()]
        with (self.logs/'integration.log').open('w') as log:
            subprocess.run(command,env={**harness.ENV,'HOME':str(Path.home()),'DENO_DIR':str(Path.home()/'Library/Caches/deno')},stdin=subprocess.DEVNULL,stdout=log,stderr=log,timeout=180,check=True)
    def install_m3c_world(self):
        _,steps=world.prepare(self,args.world_manifest)
        # The only prerequisite change needed for the M3c proof. Verify the
        # already-merged 007 against the approved W-FULL-M3 pin before applying.
        replacement=repo/'supabase/candidates/postona_threads_reservations/007_postona_threads_reservations.sql'
        approved='bcbfe29027537dcc718de008e99c5b2dfe881ea255143d94714548f482d290ca'
        assert hashlib.sha256(replacement.read_bytes()).hexdigest()==approved
        selected=self.root/'world'/'59-M3c-007.sql'
        selected.write_bytes(replacement.read_bytes())
        self.result['m3c_prerequisite']={'path':str(replacement.relative_to(repo)),'sha256':approved,'replaces_step':'59'}
        self.psql('world-identity','-c',f"""
CREATE ROLE {world.OWNER} LOGIN NOSUPERUSER NOCREATEDB CREATEROLE;
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE authenticator NOLOGIN;
GRANT anon,authenticated,service_role TO {world.OWNER};
ALTER DATABASE postgres OWNER TO {world.OWNER};
""")
        for step in steps:
            source=selected if step['step']=='59' else step['staged']
            role=world.OWNER if step['identity']=='owner' else 'postgres'
            try:
                self.psql('world-'+step['step'],'-f',str(source),role=role)
            except subprocess.CalledProcessError:
                if step['source'].split(':')[-1].split('/')[-1]!=world.OPTIONAL: raise
                step['status']='REFERENCE_TOLERATED_FAILURE'
            else: step['status']='PASS_M3C' if step['step']=='59' else 'PASS'
            self.save()
        self.psql('world-catalog','-qAt','-f',str(c/'world/catalog.sql'),stdout=self.root/'world-catalog.txt')
        self.result['world_catalog']=(self.root/'world-catalog.txt').read_text().strip()
        self.save()
    def execute_contract(self):
        self.result['input_sha256']={str(p.relative_to(repo)):hashlib.sha256(p.read_bytes()).hexdigest() for p in inputs+ledger+[c/'down/15_m6_threads_refresh_down.sql']}; self.save()
        self.stage('world',self.install_m3c_world)
        self.stage('local-common-ledger',lambda:self.apply('common-ledger',ledger,login=world.OWNER))
        self.stage('through-14-up',lambda:self.apply('through-14-up',inputs[:-1],login=world.OWNER))
        self.stage('baseline',lambda:self.snapshot('baseline'))
        before=self.fingerprints('before-fingerprints')
        self.stage('15-up',lambda:self.apply('15-up',inputs[-1:],login=world.OWNER))
        after=self.fingerprints('after-fingerprints')
        assert before[sigs[-1]]==after[sigs[-1]]
        for sig in sigs[:-1]:
            assert before[sig]['md5']!=after[sig]['md5']
            assert {k:v for k,v in before[sig].items() if k!='md5'}=={k:v for k,v in after[sig].items() if k!='md5'},sig
        self.stage('fixture',self.setup)
        self.stage('integration',self.integration)
        with Session(self.socket,harness.PORT,'postgres',self.logs/'drop-actors.log') as db:
            db.query('DROP ROLE m6_threads_runner;');fixture.cleanup_actors(db)
        self.stage('15-down',lambda:self.apply('15-down',[c/'down/15_m6_threads_refresh_down.sql'],login=world.OWNER))
        assert before==self.fingerprints('restored-fingerprints')
        self.stage('after-down',lambda:self.snapshot('after-down')); self.stage('compare',self.compare)
if __name__=='__main__':
    now=datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9)))
    if (now.hour==23 and now.minute>=50) or (now.hour==0 and now.minute<10): raise SystemExit('JST maintenance window')
    if sum((p/'data/postmaster.pid').exists() for p in harness.RUNS.glob('run-*'))>=2: raise SystemExit('H2 two-cluster limit')
    if sum(stat.S_ISSOCK(f.stat().st_mode) for p in Path('/private/tmp').glob('pgh-*') for f in p.glob('.s.PGSQL.*') if f.exists())>=4: raise SystemExit('four active sockets')
    sys.exit(Proof(args,[],[],[],{}).execute())
