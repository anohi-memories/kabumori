#!/usr/bin/env python3
"""PG17-only synthetic proof, H1/36. Inherit the 4 E2E / 26+3 case runner verbatim."""
from pathlib import Path
import sys, json, hashlib, importlib.util, re
from contextlib import ExitStack
from datetime import datetime
from zoneinfo import ZoneInfo
from uuid import uuid4

assert sys.flags.isolated and __debug__ and len(sys.argv)==4
repo = Path.cwd()
assert sys.argv[3] in ('full','matrix','access')
mode = sys.argv[3]
folder = Path(sys.argv[2]).resolve()
assert folder.parent == Path.home() / 'Developer/postona-pg17-runs'
spec = importlib.util.spec_from_file_location('matrix34', repo/'docs/postona/m10/deletion-check/integrated04.py')
baseline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(baseline)
# Preserve all original assertions and additionally require exactly one approval on service-only ends.
# Modify only the in-memory fixture expectation, never the original file or a data readback.
allow = 'private.postona_first_release'
if mode=='matrix':

    import inspect, textwrap
    old=inspect.getsource(baseline.Rig.final)
    needle="'public.service_entitlements', 'private.account_lifecycle_operations'}"
    assert old.count(needle)==1
    replacement=needle[:-1]+", '"+allow+"'}"
    expected_rows="eq(self.case_data['residual'][allow]['rows'],1,'one-approval')"
    revised=old.replace(needle,replacement).replace("            eq(set(self.case_data['residual']), public_kept,", "            "+expected_rows+"\n            eq(set(self.case_data['residual']), public_kept,")
    assert expected_rows in revised
    namespace={}
    exec(textwrap.dedent(revised),dict(vars(baseline),allow=allow),namespace)
    baseline.Rig.final=namespace['final']
baseline.mode = 'full' if mode=='full' else 'matrix'
pg, owner, helper, a, candidate = baseline.pg, baseline.owner, baseline.helper, baseline.a, baseline.candidate
uid, lit, eq, parse, call = baseline.uid, baseline.lit, baseline.eq, baseline.parse, baseline.call
m4=baseline.m4
wait_for_lock = baseline.wait_for_lock
ai = 'postona_ai'
service = 'x_autopost'
sibling = 'kabumori'
contracts=[
  [
    "postona_ai.stop_v2(text,text,boolean)",
    "supabase/candidates/postona_ai_v2/02_stop.sql",
    "e293f4d7f358b457ca0ba2ce55afea7206db746db867ea6d873d4b9c00fba14f",
    "2d727656ffb074dea8754e08555ef29d9c15aa00bd784f1b5952fee00ad140ce"
  ],
  [
    "postona_ai.update_settings_v2(text,text,jsonb,bigint)",
    "supabase/candidates/postona_ai_v2/03_g5.sql",
    "7e74fd2e1856b7f772e73644af523c5ea549282afc77979f43312106b80bff80",
    "16040775bc270d0304fa3ddf4a86cb6d08b1f734074ed2dc32ce356e3fc8ff20"
  ],
  [
    "postona_ai.set_enabled_v2(text,text,boolean)",
    "supabase/candidates/postona_ai_v2/03_g5.sql",
    "581489d2e4718f23705a30a6eabc03216ff87934363afeb251620d3531f1949d",
    "6df35dd4881ac684f47a9e051aa1413f5ba969e862c30dc3d825a4d26012caf4"
  ],
  [
    "public.start_x_autopost_service()",
    "supabase/migrations/20261015090000_common_account_enrollment_session_fence.sql",
    "de698e360c012d52afcf5ed810728eaacdc52bdc2c813a0fae2772a7e098efd7",
    "c1dbc491bc7a508e065b33310ca3b86b956454b5149e1d06a43c0368fe81773b"
  ],
  [
    "public.reactivate_x_autopost_service(bigint)",
    "supabase/migrations/20261015090000_common_account_enrollment_session_fence.sql",
    "d008f1d9a5c2442b0213661de287666ffcd15daf9375ce39bc65602af4a795a0",
    "dfe3773f74a13fd9f21a554af8f6ed42077ee3b0c23dc871eb2b19c70fdadf44"
  ]
]
class Rig(baseline.Rig):
    candidate_count = 29

    def psql(self, name, *args, **kw):
        if name == 'up-'+baseline.up.name:
            self.psql('apply24','-f',baseline.up,role=owner)
            self.result['threads_007']=baseline.current_007
            step,=[p for p in self.result['world_steps'] if '/007_' in p['source'] and 'threads' in p['source']]
            assert step['sha256']==baseline.current_007
            self.save()
            return
        if mode=='access' and name.startswith('up-27_'):
            self.prior_control()
            self.result['without27']=dict(base=26,applied=[28,29],removed=[29,28])
            self.save()
        if mode=='access' and name.startswith('up-28_'):
            return self.compare_releases()
        if mode=='access' and name.startswith('up-29_'):
            return
        super().psql(name,*args,**kw)

    def setup(self):
        if mode=='access':
            with self.db('api-roles') as db:
                assert db.query("SELECT inet_server_addr() is null and current_setting('listen_addresses')='' and current_setting('server_version_num')::int/10000=17;")=='t'
                a.install_actors(db)
            return
        # A test-only owner grants fixture actors before the original fixture calls start.
        # The access tests use independent explicit grants and run without this fixture.
        with self.db('approval-fixture') as db:
            db.query(f"""create sequence private.h1_36_synthetic_number start with 900001;
               create function private.h1_36_fixture() returns trigger language plpgsql
                 security definer set search_path='' as $fixture$
               begin
                 insert into {allow}(user_id,approval_number)
                   values (new.id, nextval('private.h1_36_synthetic_number'));
                 return new;
               end;
               $fixture$;
               revoke all on function private.h1_36_fixture() from public,anon,authenticated,service_role;
               create trigger h1_36_synthetic after insert on auth.users for each row execute function private.h1_36_fixture();""")
        super().setup()

    def test_api(self):
        if mode=='access':
            with ExitStack() as stack:
                self.stack=stack
                self.admin=stack.enter_context(self.db('state'))
                self.operator=stack.enter_context(self.db('owner',owner))
                self.person_api=stack.enter_context(self.db('person',a.PERSON))
                self.backend=stack.enter_context(self.db('backend',a.SERVICE))
                self.api=stack.enter_context(self.db('reservations',a.API))
                self.worker=stack.enter_context(self.db('runner',a.WORKER))
                self.ai_runner=stack.enter_context(self.db('daily',a.DAILY))
                self.check_access()
                self.note('matrix_errors',[])
            return
        super().test_api()
        if mode=='full':
            eq(len(list(self.result['product_inputs'])),58,'29-pairs')
            self.note('chain-audit',dict(installed=29,legacy_counter='original E2E tests presence of 24'))
            with self.db('approval-readback') as db:
                for i in (1,2,3,4):
                    eq(db.query(f"select count(*) from {allow} where user_id={self.person(i)};"),'1' if i==1 else '0','admission-removal')
                self.note('admission_after_auth_delete',dict(retained_login=1,erased=3))

            self.withdraw_variants()

    def withdraw_variants(self):
        import subprocess,os
        assert self.socket.is_absolute() and self.socket.parent == Path('/tmp').resolve()
        test=repo/'supabase/tests/common_account_phase4_e2e_test.ts'
        def sha(p):
            return hashlib.sha256(p.read_bytes()).hexdigest()
        env=dict(pg.ENV, PGHOST=str(self.socket), PGPORT=str(helper.port), PGUSER=owner, PGDATABASE='postgres',
                 CAL_E2E='1', DENO_DIR=str(Path.home()/'Developer/postona-deno-cache'), DENO_NO_UPDATE_CHECK='1',
                 DENO_NO_PROMPT='1', NO_COLOR='1')
        env['PATH']=str(pg.PG)+':'+env['PATH']
        env.pop('PGSERVICE',None)
        cmd=['/opt/homebrew/bin/deno','test','--cached-only','--no-lock','--no-config','--no-check','--node-modules-dir=none',
             '--allow-run=psql','--allow-env','--allow-read','--deny-net','--no-prompt',str(test)]
        helper_src=test.read_text().split("test('E2E:",1)[0]
        assert 'async function person' in helper_src and 'test(' not in helper_src
        p=self.root/'withdraw.ts'
        supplement="""counter=20;
for (const revoked of [false,true]) {
  test(`withdraw without admission revoked=${revoked}`,async()=>{
    const user = await person([FIRST, NEXT]);
    await sql(revoked
      ? `update ALLOW_TABLE set revoked_at=clock_timestamp() where user_id='${user}'`
      : `delete from ALLOW_TABLE where user_id='${user}'`);
    const events:string[] = [];
    const answer=await remove(user,depsFor(user,events));
    assert.equal(answer.status,200);
    assert.equal((answer.body as {outcome?:string}).outcome,'deleted');
    assert.ok(events.includes('auth:delete'));
    assert.equal(await one(`select count(*) from ALLOW_TABLE where user_id='${user}'`),'0');
    assert.equal(await one(`select count(*) from auth.users where id='${user}'`),'0');
    const replacement=await person([FIRST]);
    assert.notEqual(replacement,user);
    await sql(`delete from ALLOW_TABLE where user_id='${replacement}'`);
    const start=()=>one(asPerson(replacement,'select to_jsonb(public.start_NEXT_service())'));
    assert.equal(JSON.parse(await start()).reason,'SERVICE_NOT_READY');
    await sql(`insert into ALLOW_TABLE(user_id,approval_number) values('${replacement}',${930001+counter})`);
    assert.equal(JSON.parse(await start()).status,'active');
  });
}
""".replace('ALLOW_TABLE',allow).replace('FIRST',lit(sibling)).replace('NEXT_service',service+'_service').replace('NEXT',lit(service))
        with p.open('x') as file:
            file.write(helper_src.replace("'../functions/", "'"+(repo/'supabase/functions').as_uri()+"/")+supplement)
        result=subprocess.run(cmd[:-1]+[str(p)],stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,
             stderr=subprocess.STDOUT,env=env,timeout=180)
        report=re.sub(r'\x1b\[[0-9;]*m','',result.stdout.decode(errors='replace'))
        tallies=re.findall(r'(\d+) passed \| (\d+) failed',report)
        self.note('withdraw-without-admission',dict(exit=result.returncode,counts=tallies,
                  categories=re.findall('AssertionError|TypeError|SyntaxError|ReferenceError|[45]00 !== 200',report)))
        assert result.returncode==0 and tallies[-1]==('2','0')
        with self.db('rejoin-summary') as db:
            for n in (22,24):
                person=self.person(n)
                eq(db.query(f"select count(*) from {allow} where user_id={person} and revoked_at is null;"),'1','reapproved')
                for table in [ai+'.consents_v2',ai+'.settings_v2','postona_x_resv.reservations','postona_threads_resv.reservations']:
                    eq(db.query(f"select count(*) from {table} where user_id={person};"),'0','fresh-account-'+table)
            self.note('new_subject',dict(returned=2,required_new_approval=2,prior_settings=0,prior_consents=0,prior_schedule=0))

    def apply_candidate(self,n,op,label):
        path,=(candidate/('down' if op=='down' else '.')).glob(f'{n:02d}_*.sql')
        self.psql(label,'-f',path,role=owner)

    def compare_releases(self):
        def compare(lhs,rhs):
            for ext in ['schema.sql','roles.sql','databases.txt']:
                eq((self.root/(lhs+'-'+ext)).read_bytes(),(self.root/(rhs+'-'+ext)).read_bytes(),'diff-'+lhs+'-'+ext)
        self.snapshot('original27')
        self.apply_candidate(28,'up','install28')
        self.snapshot('active28')
        self.apply_candidate(29,'up','install29')
        self.snapshot('limited29')
        self.apply_candidate(29,'down','remove29')
        self.snapshot('restored28')
        compare('active28','restored28')
        self.apply_candidate(28,'down','remove28')
        self.snapshot('restored27')
        compare('original27','restored27')
        self.apply_candidate(28,'up','restore28')
        self.snapshot('again28')
        compare('active28','again28')
        self.apply_candidate(29,'up','restore29')
        self.snapshot('again29')
        compare('limited29','again29')
        self.result['roundtrip']=dict(remove29=0,remove28=0,reapply28=0,reapply29=0)
        self.save()

    def new(self, tag='user'):
        who,session = str(uuid4()),str(uuid4())
        brand,x,threads = m4.g4.seed_identity(self.operator,who,session)
        return dict(user=who,session=session,brand=brand,x=x,threads=threads,tag=tag)

    def sign(self, actor, f):
        actor.query(a.claims(f['user'],f['session']))

    def enroll(self,f,expected='active',rpc=None,actor=None):
        db = actor or self.person_api
        self.sign(db,f)
        sql=rpc or 'public.start_'+service+'_service()'
        val = parse(db.query('SELECT '+sql+';'))
        if expected=='blocked':
            eq(val,dict(status='blocked',reason='SERVICE_NOT_READY'),'blocked-'+f['tag'])
        else: eq(val['status'],expected,'enroll-'+f['tag'])
        return val

    def admit(self, f, revoked=False):
        now='clock_timestamp()' if revoked else 'null'
        self.seq+=1
        self.admin.query(f"insert into {allow} (user_id,approval_number,revoked_at) values({uid(f['user'])},{self.seq},{now});")

    def version(self,f):
        return self.admin.query(f"select lifecycle_version from public.common_accounts where user_id={uid(f['user'])};")

    def again(self,f):
        return 'public.reactivate_'+service+'_service('+self.version(f)+')'

    def state(self,f):
        return self.admin.query(f"select coalesce((select status from public.service_entitlements where user_id={uid(f['user'])} and service_key='{service}'),'none');")

    def freeze(self,f,inside=False):
        self.sign(self.backend,f)
        call(self.backend,'begin_service_deletion',uid(f['user'])+','+lit(service),'started')
        if not inside:eq(self.state(f),'deleting','service-pending')

    def fingerprint(self):
        # All live rows in application schemas, not just balance and reservation counts.
        q=self.admin.query
        if not hasattr(self,'inventory'):
            self.inventory=parse(q("""SELECT json_agg(format('%I.%I',n.nspname,c.relname) ORDER BY 1::text,n.nspname,c.relname)
              FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
              WHERE c.relkind='r' and c.relpersistence<>'t' and n.nspname not like 'pg_%'
                and n.nspname not in ('information_schema','vault','pgsodium','extensions');"""))
            assert len(self.inventory)>55
        queries=[f"select {lit(name)} AS name, (select md5(coalesce(string_agg(to_jsonb(t)::text,'|' order by to_jsonb(t)::text collate \"C\"),'')) from only {name} t) d" for name in self.inventory]
        return parse(q("select json_object_agg(name,d) from ("+' union all '.join(queries)+") z;"))

    def unchanged(self, before, name):
        after=self.fingerprint()
        diffs=[t for t in before if before[t]!=after[t]]
        assert not diffs,name+' changed '+','.join(diffs[:3])

    def actions(self,f):
        b=lit(f['brand'])
        return dict(
           edit=f"""update_settings_v2({b},'x','{{"theme":"synthetic edit"}}',0)""",
           edit_after=f"""update_settings_v2({b},'x','{{"theme":"changed"}}',1)""",
           consent=f"grant_consent_v2({b},'x',1,repeat('a',64))",
           atomic=f"""update_settings_with_consent_v2({b},'x','{{"theme":"synthetic","tone":"plain"}}',0,repeat('a',64))""",
           enable=f"set_enabled_v2({b},'x',true)", disable=f"set_enabled_v2({b},'x',false)",
           pause=f"stop_v2({b},'x',true)", resume=f"stop_v2({b},'x',false)",
           resume_all=f"stop_v2({b},'all',false)", pause_all=f"stop_v2({b},'all',true)")

    def ai(self,f,key,expect='ok',db=None):
        db=db or self.person_api
        self.sign(db,f)
        answer=parse(db.query(f"select {ai}.{self.actions(f)[key]};"))
        eq(answer.get('code'),expect,f['tag']+'-'+key)

    def no_entitlement(self,f,stage):
        before=self.fingerprint()
        labels=['edit','enable','resume','resume_all','consent','atomic']
        for key in labels:
            self.ai(f,key,'SERVICE_NOT_ACTIVE')
        self.unchanged(before,stage)
        self.note(stage,dict(refused=labels,changed_tables=0))

    def begin_data(self,f):
        self.enroll(f,rpc='public.start_'+sibling+'_service()')
        # Pending legacy workspace with a common account, before its service has been enrolled.
        if f['tag'] in ('absent','mutants'):
            self.q(f"""insert into public.brands(id,code_profile_key) values ({lit(f['brand'])},'social_mobile_user_v1') on conflict do nothing;
                    insert into public.brand_memberships(brand_id,user_id,role) values ({lit(f['brand'])},{uid(f['user'])},'owner') on conflict do nothing;""")
        if f['tag']=='returning':return
        if f['tag'] not in ('absent','mutants'):
            self.enroll(f)
            gen=m4.g4.seed_providers(self.operator,f['user'],f['session'],f['brand'],f['x'],f['threads'])
            assert gen['x_verified'] and gen['threads_verified']
        eq(self.q(f"select private.account_lifecycle_brand_owner({lit(f['brand'])}) is not distinct from {uid(f['user'])};"),'t','brand-'+f['tag'])
        eq(self.person_api.query(f"select auth.uid() is not distinct from {uid(f['user'])};"),'t','login-'+f['tag'])
        if f['tag'] in ('absent','ended','mutants','returning'): return

    def cycle(self,f):
        self.ai(f,'atomic')
        self.ai(f,'enable')
        self.ai(f,'pause')
        self.ai(f,'resume')
        self.ai(f,'consent')
        self.ai(f,'edit_after')

    def controls(self, actor, f):
        # Use only the pinned pre-change function from the immutable local migration.
        # Each negative control lives inside a rolled-back fixture transaction.
        variants=[]
        for sig,action in zip(contracts,['resume','edit','enable','start','rejoin']):
            db=self.admin
            db.query('begin;')
            try:
                name,sig0,old_sha,current_sha=sig
                body=self.q("select prosrc from pg_proc where oid="+lit(name)+"::regprocedure;")
                assert hashlib.sha256(body.encode()).hexdigest()==current_sha
                body0=Path(sig0).read_text()
                candidate_bodies=re.findall(r'(?is)\bas\s+\$\$(.*?)\$\$\s*;',body0)
                original,=[v for v in candidate_bodies if hashlib.sha256(v.encode()).hexdigest()==old_sha]
                new_sql=self.q("select pg_get_functiondef("+lit(name)+"::regprocedure);")
                assert new_sql.count(body)==1
                self.q(new_sql.replace(body,original)+';')
                self.sign(db, self.test_again if action=='rejoin' else f if action in ('enable','resume') else actor)
                db.query("set local role authenticated;")
                who=f if action in ('enable','resume') else actor
                if action in ('start','rejoin'):
                    v='public.start_'+service+'_service()' if action=='start' else self.restart_actor_rpc
                    result=parse(self.q('select '+v+';'))
                    hit=result['status']=='active'
                else:
                    result=parse(self.q("select "+ai+'.'+self.actions(who)[action]+";"))
                    hit=result['code']=='ok'
                eq(hit,True,'missing-guard-not-observed-'+action)
                variants.append(action)
            finally:
                db.query("rollback;")
            assert self.q("select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc where oid="+lit(name)+"::regprocedure;")==current_sha
        self.note('C9-negative',dict(baseline_rejected=True,detected=variants))

    def late_revoke(self,f):
        # Exercise both enrollment RPCs before approval even if a common account exists.
        before=self.fingerprint()
        self.enroll(f,'blocked')
        self.enroll(f,'blocked',self.again(f))
        self.unchanged(before,'denied-return')
        self.note('rejected-stopped',dict(writes=0))

    def permissions(self):
        q=self.admin.query
        roles=['anon','authenticated','service_role']
        for role in roles:
            eq(q(f"""select not has_table_privilege('{role}','{allow}','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
              and not has_any_column_privilege('{role}','{allow}','SELECT,INSERT,UPDATE,REFERENCES')
              and not has_function_privilege('{role}','private.postona_admitted(uuid)','execute');"""),'t','private-role')
        eq(q(f"select count(*) from pg_attribute where attrelid='{allow}'::regclass and attnum>0 and not attisdropped;"),'4','approval-columns')
        eq(q(f"select relrowsecurity and relnamespace='private'::regnamespace from pg_class where oid='{allow}'::regclass;"),'t','closed')
        self.note('B1',dict(rls=True,denied=roles,columns=4))
        self.note('A4-acl',dict(app_surface='original',helper_execute='stop owner only added'))


    def ended(self,f):
        # The simple case has no queued work, credentials or other effects.
        self.freeze(f)
        op=self.q(f"select id from private.account_lifecycle_operations where user_id={uid(f['user'])} and service_key={lit(service)} and status='in_progress';")
        self.sign(self.backend,f)
        params=uid(f['user'])+','+lit(service)+','+uid(op)
        claimed=call(self.backend,'claim_service_deletion',params,'acquired')
        owned=params+','+uid(claimed['lease'])
        call(self.backend,'record_owned_service_deletion_provider_result',owned+",'x','done'",'recorded')
        eq(call(self.backend,baseline.erase,uid(f['user'])+','+uid(op)+','+uid(claimed['lease'])+',NULL::uuid,NULL::uuid')['code'],'ok','erase-empty')
        ans=call(self.backend,'finish_owned_service_deletion',owned)
        eq(ans['status'],'ended','end-empty')
        eq(self.state(f),'ended','ended')
        return op

    def locks(self):
        with self.db('competing-person',a.PERSON) as p, self.db('cancel-owner') as writer:
            for restart in (False,True):
                f=self.new('start-during-revocation')
                self.admit(f)
                if restart:
                    self.enroll(f)
                    self.ended(f)
                rpc=self.again(f) if restart else 'public.start_'+service+'_service()'
                self.sign(p,f)
                writer.query(f"begin;update {allow} set revoked_at=clock_timestamp() where user_id={uid(f['user'])};")
                p.send('select '+rpc+';')
                wait_for_lock(self.admin,p,writer)
                writer.query('commit;')
                eq(parse(p.receive()),dict(status='blocked',reason='SERVICE_NOT_READY'),'revocation-wins')
                eq(self.state(f),'ended' if restart else 'none','no-grant')
                self.note('revocation-first-'+str(restart),dict(waited=True,started=False))
            starter=self.new('started-first')
            self.admit(starter)
            self.person_api.query('BEGIN;')
            self.enroll(starter)
            writer.send(f"update {allow} set revoked_at=clock_timestamp() where user_id={uid(starter['user'])};")
            wait_for_lock(self.admin,writer,self.person_api)
            self.person_api.query("COMMIT;")
            writer.receive()
            eq(self.state(starter),'active','prior-committed-start')
            self.enroll(starter,'blocked')
            self.note('start-first','revocation waited, active unchanged, next start denied')
            for key in ('enable','resume'):
                f=self.new('ending-'+key)
                self.admit(f)
                self.begin_data(f)
                self.enroll(f)
                self.ai(f,'atomic')
                self.sign(p,f)
                self.backend.query("BEGIN;")
                self.freeze(f,inside=True)
                p.send('select '+ai+'.'+self.actions(f)[key]+';')
                wait_for_lock(self.admin,p,self.backend)
                self.backend.query("COMMIT;")
                eq(parse(p.receive())['code'],'SERVICE_NOT_ACTIVE','end-first-'+key)
                self.note('end-first-'+key,dict(waited=True,declined=True))
        self.note('C8',dict(waited=5,stale_writes=0))

    def existing_run(self,f):
        who=uid(f['user'])
        brand=lit(f['brand'])
        run=uid(str(uuid4()))
        self.q(f"insert into {ai}.plans_v2 values({who},true,true,20);")
        code=self.ai_runner.query(f"""select {ai}.generate_save_v2({who},{brand},date_trunc('minute',now())+interval '3 minutes',
             jsonb_build_array(jsonb_build_object('provider','x','runId',{run},'reservationId',gen_random_uuid(),
                                'body','synthetic queued body','intentSha256',repeat('a',64))))->>'code';""")
        eq(code,'ok','positive-run')
        eq(self.q(f"select count(*) from {ai}.runs_v2 where id={run};"),'1','before-real-run')
        self.runs[f['user']]=run

    def seed_pending(self,f):
        th=lit(f['threads'])
        self.operator.query(f"""
              INSERT INTO public.social_account_oauth_states(id,social_account_id,brand_id,state_hash,initiated_by_user_id,consumed_at)
                SELECT oauth_state_id,social_account_id,brand_id,md5(oauth_state_id::text)||md5(oauth_state_id::text),bound_by,now()
                FROM postona_threads_binding.bindings WHERE social_account_id={th};
              INSERT INTO postona_threads_binding.state_generations(oauth_state_id,initiated_by,brand_id,social_account_id,lifecycle_version,attested_at)
                SELECT oauth_state_id,bound_by,brand_id,social_account_id,lifecycle_version,now()
                FROM postona_threads_binding.bindings WHERE social_account_id={th};
              UPDATE public.social_accounts SET verified_at=clock_timestamp()-interval '3 days' WHERE id={th};
              UPDATE public.threads_account_credential_custody SET recorded_at=clock_timestamp()-interval '2 days',expires_at=clock_timestamp()+interval '6 days' WHERE social_account_id={th};
           UPDATE public.x_account_refresh_state_v2 SET access_expires_at=now()+interval '2 hours' WHERE social_account_id={lit(f['x'])};""")
        self.sign(self.api,f)
        rid=self.plan(f,'planned')
        self.api.query(f"select count(*) from postona_x_resv.submit_approval({lit(f['x'])},gen_random_uuid(),'fixture pending',now()+interval '31 hours');")
        a1,b,c=self.q(f"select id,revision,content_sha256 from postona_x_resv.reservations where id={rid};").split('|')
        d,e,g=self.q(f"select id,revision,content_sha256 from postona_x_resv.approval_candidates where user_id={uid(f['user'])};").split('|')
        text='synthetic pending'
        digest=hashlib.sha256(text.encode()).hexdigest()
        part=uid(str(uuid4()))
        stamp="now()+interval '33 hours'"
        tid=uid(self.api.query(f"select reservation_id from postona_threads_resv.create_reservation({th},{part},{lit(text)},'{digest}',{stamp});"))
        self.th_pending[f['user']]=tid
        self.pending[f['user']]=(uid(a1),int(b),c,uid(d),int(e),g)

        self.due[f['user']]=(rid,tid)

    def advance(self,f):
        self.due_refresh(f)
        self.mark_due(f)

    def due_refresh(self,f):
        # Make the synthetic renewal due while the service is active. Never project any material.
        x=lit(f['x'])
        self.operator.query(f"""INSERT INTO public.x_account_refresh_state_v2(social_account_id,last_refreshed_at,access_expires_at)
               VALUES({x},statement_timestamp(),statement_timestamp()+interval '5 minutes')
               ON CONFLICT (social_account_id) DO UPDATE SET last_refreshed_at=excluded.last_refreshed_at,
                   access_expires_at=excluded.access_expires_at;""")
        self.q(f"insert into {ai}.x_refresh_requests_v2(social_account_id,user_id,requested_at) values({x},{uid(f['user'])},now()) on conflict(social_account_id) do update set requested_at=now();")
        assert self.q(f"select {ai}.x_refresh_reason_v2({x}) is not null;")=='t'

    def mark_due(self,f):
        rid,tid=self.due[f['user']]
        self.q(f"update postona_threads_resv.reservations set scheduled_at=now()-interval '2 minutes' where id={tid};")
        self.q(f"update postona_x_resv.reservations set scheduled_at=now()-interval '2 minutes',consent_scheduled_at=now()-interval '2 minutes',expires_at=now()+interval '4 hours' where id={rid};")

    def fenced(self,f,phase):
        # Real owner, synthetic request, non-networked SQL only. Return only status fields and counts.
        q=self.q
        self.sign(self.person_api,f)
        self.sign(self.api,f)
        self.sign(self.backend,f)
        b=lit(f['brand'])
        who=uid(f['user'])
        x,th=map(lit,(f['x'],f['threads']))
        part=uid(str(uuid4()))
        text='synthetic local hold'
        digest=hashlib.sha256(text.encode()).hexdigest()
        stamp="statement_timestamp()+interval '32 hours'"
        date_arg="'https://example.invalid/h1',statement_timestamp()+interval '5 minutes'"
        args=f"repeat('a',64),{date_arg}"
        plan=f"""SELECT count(*) FROM postona_x_resv.create_batch({lit(f['x'])},{part},1,'manual_exact',NULL,
                jsonb_build_array(jsonb_build_object('draft_id','manual:'||{part}::text,'scheduled_at',clock_timestamp()+interval '30 hours',
                 'body',{lit(text)},'consent',jsonb_build_object('confirmed',true,'content_sha256','{digest}'))));"""
        q("""create or replace function pg_temp.h1_signal(command text) returns text language plpgsql
            security invoker set search_path='' as $proc$
            declare res text;
            begin
              execute command into res;
              return coalesce(res,'EMPTY');
            exception when sqlstate 'P0001' or sqlstate '42501' then
              if sqlerrm ~ '^[A-Z][A-Z_0-9]{2,87}$' then return sqlerrm; end if;
              return 'UNEXPECTED_'||SQLSTATE;
            end $proc$;""")
        def probe(role,stmt):
            self.sign(self.admin,f)
            res=q('set role '+role+';select pg_temp.h1_signal('+lit(stmt)+');reset role;')
            return res
        addr='authenticated'
        resv=a.API
        worker=a.WORKER
        daily=a.DAILY
        self.q('begin;')
        aborted=self.q('select pg_current_xact_id();')
        self.q('rollback;')
        assert aborted.isdigit()
        # Cases without an existing reservation / candidate / run must not create one.
        rid,rev,sha,ap,ver,bodyhash = self.pending.get(f['user'],(part,1,digest,part,1,digest))
        lease=uid(str(uuid4()))
        claim=uid(str(uuid4()))
        run=self.runs.get(f['user'],uid(str(uuid4())))
        tid=self.th_pending.get(f['user'],part)
        self.q(f"""insert into postona_ai.generation_claims_v2(id,user_id,brand_id,slot_at,state,items,claimed_at,lease_expires_at)
                  values({claim},{who},{b},now(),'claimed',jsonb_build_array(jsonb_build_object('provider','x',
                    'consentId',(select id from {ai}.consents_v2 where user_id={who} and revoked_at is null limit 1),
                    'settingsVersion',(select settings_version from {ai}.settings_v2 where user_id={who} and provider='x'))),now(),now()+interval '10 minutes');""")
        entries={
          'X.connect':(addr,f"select count(*) from public.begin_social_mobile_x_oauth_connection({args})"),
          'Threads.connect':(owner,f"select count(*) from public.begin_social_mobile_threads_oauth_connection({args})"),
          'X.now':(resv,f"select count(*) from postona_x_resv.post_now_begin({x},{part},{lit(text)},'{digest}')"),
          'Threads.now':(addr,f"select public.begin_threads_manual_publish({th},{part},{lit(text)})->>'code'"),
          'X.schedule':(resv,plan.rstrip(';')),
          'X.approval-submit':(resv,f"select count(*) from postona_x_resv.submit_approval({x},{part},{lit(text)},{stamp})"),
          'Threads.schedule':(resv,f"select count(*) from postona_threads_resv.create_reservation({th},{part},{lit(text)},'{digest}',{stamp})"),
          'X.refresh-request':(resv,f"select {ai}.x_refresh_request_v2({x})"),
          'X.refresh-start':('postona_x_refresh_runner',f"select code from postona_ai.x_refresh_begin_v2({x},gen_random_uuid())"),
          'Threads.refresh-start':('postona_threads_refresh_runner',f"select code from postona_ai.threads_refresh_begin_v2({th},gen_random_uuid())"),
          'AI.claim':(daily,f"select jsonb_array_length(postona_ai.generation_claim_v2(1)->'claims')"),
          'AI.save':(daily,f"select {ai}.generate_save_v2({who},{b},date_trunc('minute',statement_timestamp()),jsonb_build_array(jsonb_build_object('provider','x','intentSha256',repeat('a',64),'runId',gen_random_uuid(),'reservationId',gen_random_uuid(),'body','synthetic fixture')))->>'code'"),
          'AI.save-retry':(daily,f"select {ai}.generate_save_retry_v2({who},{b},date_trunc('minute',statement_timestamp()),jsonb_build_array(jsonb_build_object('provider','threads','intentSha256',repeat('a',64),'runId',gen_random_uuid(),'reservationId',gen_random_uuid(),'body','synthetic fixture')),'{aborted}'::xid8)->>'code'"),
          'X.claim':(worker,"select count(*) from postona_x_resv.claim_due('offline-worker',120,1)"),
          'Threads.claim':(worker,"select count(*) from postona_threads_resv.claim_due('postona-threads-worker',120,1)"),
          'AI.generation-context':(daily,f"select {ai}.generation_context_v2({claim})->>'code'"),
          'AI.send':(worker,f"select {ai}.start_v2({run},gen_random_uuid())->>'code'"),
          'AI.check':(worker,f"select {ai}.publish_check_v2(gen_random_uuid(),gen_random_uuid())->>'code'"),
        }
        entries.update({
          'X.reschedule':(resv,f"select count(*) from postona_x_resv.reschedule({rid},{rev},{stamp})"),
          'X.reconfirm':(resv,f"select count(*) from postona_x_resv.reconfirm({rid},{rev},'{sha}')"),
          'X.revise':(resv,f"select count(*) from postona_x_resv.revise_approval({ap},{ver},{lit(text)},{stamp})"),
          'X.approve':(resv,f"select count(*) from postona_x_resv.approve_candidate({ap},{ver},'{bodyhash}')"),
          'X.now-check':(resv,f"select verdict from postona_x_resv.post_now_preflight({rid},{lease})"),
          'X.due-check':(worker,f"select postona_x_resv.pre_publish_check({rid},{lease})"),
          'Threads.due-check':(worker,f"select verdict from postona_threads_resv.preflight({tid},{lease})"),
          'X.now-access':(resv,f"select code from postona_ai.x_credential_for_manual_now_v2({rid},{lease})"),
          'X.scheduled-access':(worker,f"select code from postona_ai.x_credential_for_manual_scheduled_v2({rid},{lease})"),
          'Threads.access':(worker,f"select count(*) from postona_ai.threads_manual_credential_v2({tid},{lease},{th})"),
          'AI.reserve':(daily,f"select {ai}.generation_ai_reserve_v2({claim},1,'synthetic',0.01)->>'code'"),
          'AI.mark':(daily,f"select {ai}.generation_ai_mark_sent_v2({claim},1)->>'code'"),
          'AI.persist':(daily,f"""select {ai}.generation_save_v2({claim},'[{{"provider":"x","body":"synthetic"}}]',false)->>'code'"""),
        })
        # SQL connection callbacks use only sentinel inputs and cannot leave the disposable cluster.
        entries.update({
            'X.return':(addr,"select count(*) from public.consume_social_mobile_x_oauth_state(repeat('a',64))"),
            'Threads.return':(owner,"select count(*) from public.consume_social_mobile_threads_oauth_state(repeat('a',64))"),
            'X.finalize':(addr,"select public.complete_social_mobile_x_oauth_connection(gen_random_uuid(),'123','fixture',repeat('a',32),repeat('b',32))"),
            'Threads.finalize':(owner,"select public.complete_social_mobile_threads_oauth_connection(gen_random_uuid(),'123','fixture',repeat('a',32),repeat('b',64))"),
            'X.binding':(ai+'_g4_owner',f"select {ai}.credential_begin_v2({rid},{lease})->>'code'"),
        })
        if f['user'] in self.bound:
            first,token1,second,token2=self.bound[f['user']]
            entries.update({
                'X.held-lease':(worker,f"select verdict from postona_x_resv.pre_publish_check_bound({first},{token1})"),
                'Threads.held-lease':(worker,f"select verdict from postona_threads_resv.preflight({second},{token2})"),
                'X.held-access':(worker,f"select code from postona_ai.x_credential_for_manual_scheduled_v2({first},{token1})"),
                'Threads.held-access':(worker,f"select count(*) from postona_ai.threads_manual_credential_v2({second},{token2},{th})"),
            })
        before=self.fingerprint()
        answers={}
        for label,(role,sql) in entries.items():
            prior=(self.fingerprint() if label in ('X.claim','Threads.claim','AI.persist','X.held-lease','Threads.held-lease') else None)
            code=probe(role,sql)
            if prior is not None:
                snapshot=self.fingerprint()
                delta=sorted(k for k in prior if prior[k]!=snapshot[k])
                self.note('delta-'+phase+'-'+label,delta)
                if delta:
                    # Only terminalization of an existing due reservation / stale claim is allowed.
                    assert all(k in ('postona_x_resv.reservations','postona_threads_resv.reservations','postona_x_resv.reservation_events','postona_ai.generation_claims_v2') for k in delta)
                    before=snapshot
            answers[label]=code if re.fullmatch('[a-zA-Z0-9_]{1,72}',code) else 'unexpected-result'
        self.note('entries-'+phase,answers)
        self.unchanged(before,'entry-check-'+phase)
        if f['user'] in self.runs:
            assert answers['AI.send'] in ('SERVICE_NOT_ACTIVE','CONSENT_REVOKED','CONSENT_CHANGED'), 'inactive-start-'+answers['AI.send']
        if f['user'] in self.pending:
            eq(self.q(f"select count(*) from {ai}.x_refresh_ops_v2 where user_id={who};"),'0','no-x-advance')
            eq(self.q(f"select count(*) from {ai}.threads_refresh_ops_v2 where user_id={who};"),'0','no-thread-advance')
        self.note('writes-'+phase,dict(tables=len(before),new_work=0))
        eq(answers['AI.persist'],'CONSENT_CHANGED','stale-claim')
        eq(self.q(f"select state from {ai}.generation_claims_v2 where id={claim};"),'failed','final-claim')
        if f['user'] in self.pending:
            for tab,r in [('postona_x_resv',rid),('postona_threads_resv',tid)]:
                state=self.q(f"select status from {tab}.reservations where id={r};")
                self.note('after-'+phase+'-'+tab,state)
                assert state in ('planned','failed','canceled','cancelled','expired'), 'stale-'+tab
        assert not any(code.startswith(('UNEXPECTED_','INVALID_','unexpected-')) for code in answers.values())
        assert all(code.lower() not in ('ok','requested','active','ready','1','success','allowed') for code in answers.values())
        for key in ('X.connect','Threads.connect','X.return','Threads.return','X.finalize','Threads.finalize'):
            assert answers[key].startswith('SERVICE_') and answers[key] not in ('SERVICE_ACTIVE','SERVICE_ENABLED')
        assert answers['X.refresh-start'] not in ('ok','requested','started')
        assert answers['Threads.refresh-start'] not in ('ok','requested','started')
        for key in ('X.claim','Threads.claim','AI.claim','Threads.access'):
            eq(answers[key],'0','zero-'+key)
        for key in ('AI.save','AI.save-retry'):
            eq(answers[key],'SERVICE_NOT_ACTIVE','actor-'+key)
        if f['user'] in self.bound:
            for key in ('X.held-lease','Threads.held-lease'):
                eq(answers[key],'NOT_PUBLISHABLE','expired-right-'+key)
            eq(answers['X.held-access'],'UNAVAILABLE','no-X')
            eq(answers['Threads.held-access'],'0','no-threads')
            self.note('leased-refused-'+phase,True)

    def regression_paths(self,absent,deleting):
        self.fenced(absent,'unregistered')
        self.mark_due(deleting)
        self.fenced(deleting,'deleting')
        # Seed an empty-ended user through the real begin/claim/finalize saga.
        returned=self.new('returning')
        self.begin_data(returned)
        self.admit(returned)
        self.enroll(returned)
        self.ended(returned)
        self.note('real-ended-empty','service-end cleanup verified before testing legacy owner')
        # A legacy workspace can outlive a service; isolate this existing owner fixture.
        self.q(f"""insert into public.brands(id,code_profile_key) values({lit(returned['brand'])},'social_mobile_user_v1') on conflict do nothing;
                 insert into public.brand_memberships(brand_id,user_id,role) values({lit(returned['brand'])},{uid(returned['user'])},'owner') on conflict do nothing;""")
        self.no_entitlement(returned,'ended-empty')
        self.fenced(returned,'ended')
        self.note('service-end',dict(stopped=True,ended=True))

    def prior_control(self):
        for order in (28,29):
            self.apply_candidate(order,'up','no27-'+str(order))
        for order in (29,28):
            self.apply_candidate(order,'down','no27-remove-'+str(order))

    def lifecycle(self):
        f=self.new('returning')
        self.admit(f)
        self.enroll(f)
        self.ended(f)
        self.q(f"update {allow} set revoked_at=clock_timestamp() where user_id={uid(f['user'])};")
        before=self.fingerprint()
        self.enroll(f,'blocked',self.again(f))
        self.enroll(f,'blocked')
        self.unchanged(before,'declined-reenroll')
        self.restart_actor_rpc=self.again(f)
        self.test_again=f
        self.controls(self.missing,self.in_progress)
        self.seq+=1
        self.q(f"update {allow} set granted_at=clock_timestamp(),approval_number={self.seq},revoked_at=null where user_id={uid(f['user'])};")
        self.enroll(f,'reenroll_required')
        self.enroll(f,rpc=self.again(f))
        self.note('reactivation',dict(denied=2,explicit_restart=True,service=self.state(f)))

    def fail_closed(self):
        p=self.new('undecidable')
        self.admit(p)
        self.person_api.query('BEGIN ISOLATION LEVEL REPEATABLE READ;')
        try:
            self.enroll(p,'blocked')
        finally:
            self.person_api.query('ROLLBACK;')
        self.q('begin;alter table '+allow+' rename to h1_fixture_absent;')
        try:
            eq(self.q("select private.postona_admitted("+uid(p['user'])+");"),'f','unknown-refused')
        finally:self.q('rollback;')
        self.note('fail_closed',dict(unsupported_snapshot=True,lookup_unavailable=True))

    def reads(self,f):
        self.sign(self.person_api,f)
        brand=lit(f['brand'])
        eq(self.person_api.query(f"""select ({ai}.ai_overview_v2({brand}) is not null and
             {ai}.ai_posts_v2({brand},now()-interval '12 hours',now()+interval '12 hours') is not null);"""),'t','read-after')
        self.note('read-after-'+f['tag'], True)

    def stopping(self):
        f=self.new('lack-of-service')
        self.admit(f)
        self.begin_data(f)
        self.ai(f,'atomic')
        self.ai(f,'enable')
        self.q(f"update {allow} set revoked_at=clock_timestamp() where user_id={uid(f['user'])};")
        self.q(f"update public.service_entitlements set status='suspended' where user_id={uid(f['user'])} and service_key={lit(service)};")
        self.ai(f,'pause_all')
        self.ai(f,'disable')
        self.sign(self.person_api,f)
        self.reads(f)
        eq(self.q(f"select count(*) from {ai}.consents_v2 where user_id={uid(f['user'])} and revoked_at is not null;"),'1','consent-revoked')
        eq(self.q(f"select count(*) from {ai}.settings_v2 where user_id={uid(f['user'])} and enabled;"),'0','off')
        # Exercise the original closed answers first. Then open only the two local
        # fixture switches, inside a transaction that is unconditionally rolled back.
        eq(self.q("select public.threads_disconnect_gate_open();"),'f','default-off')
        eq(self.q("select x_disconnect_enabled from postona_g4_x_oauth.settings where id=1;"),'f','default-X-off')
        self.q("begin;")
        try:
            self.q("select postona_g4_x_oauth.set_x_disconnect_enabled(true);")
            self.q("create or replace function public.threads_disconnect_gate_open() returns boolean language sql immutable set search_path='' as $$select true$$;")
            handle=self.q(f"select handle from public.social_accounts where id={lit(f['threads'])};")
            self.sign(self.admin,f)
            self.q('set local role authenticated;')
            eq(self.q(f"select public.disconnect_threads_account({lit(f['threads'])},{lit(handle)})->>'code';"),'LOCAL_REMOVED','local-threads-disconnect')
            eq(self.q("select public.disconnect_social_mobile_x_connection();"),'unconnected','local-X-disconnect')
        finally:
            self.q('rollback;')
        eq(self.q("select public.threads_disconnect_gate_open();"),'f','reset-off')
        eq(self.q("select x_disconnect_enabled from postona_g4_x_oauth.settings where id=1;"),'f','reset-X-off')
        self.note('x_threads_disconnect','synthetic transaction only, rolled back')
        self.note('off-no-entitlement',dict(revoked=1,disabled=True,stopped=True,read=True))

    def run_matrix(self):
        self.q=self.admin.query
        f=dict(self.fixture_data[self.fixture_additional[0]],tag='matrix-prepare')
        u=uid(f['user'])
        with self.db('consent-before-end') as actor:
            self.person_api=actor
            actor.query("set role authenticated;")
            if self.q(f"select count(*) from {ai}.settings_v2 where user_id={u} and provider='x';")=='0':
                self.ai(f,'atomic')
                self.ai(f,'enable')
            eq(self.q(f"select (count(*)>0)::int from {ai}.consents_v2 where user_id={u} and revoked_at is null;"),'1','positive-consent-pre')
            self.note('prior-consent',True)
        super().run_matrix()
        # Separate from the original 26+3. Reuse an ended workspace only after baseline assertions.
        f=self.fixture_data[self.fixture_additional[0]]
        f=dict(f,tag='matrix-rejoin')
        user=uid(f['user'])
        q=self.admin.query
        eq(self.state(f),'ended','restart-pre')
        eq(q(f"select count(*) from {allow} where user_id={user} and revoked_at is null;"),'1','existing-admission')
        with self.db('rejoin-actor') as actor:
            self.person_api=actor
            actor.query("set role authenticated;")
            self.enroll(f,rpc=self.again(f))
            eq(self.state(f),'active','restart-live')
            for table in [ai+'.consents_v2',ai+'.settings_v2','postona_x_resv.reservations','postona_threads_resv.reservations']:
                eq(q(f"select count(*) from {table} where user_id={user};"),'0','prior-work-'+table)
            self.note('restart_no_revival',dict(active=True,prior_reservations=0,prior_consents=0,prior_settings=0))

    def check_access(self):
        self.q=self.admin.query
        self.seq=900
        self.note('world',dict(up=29,pg=int(self.q('show server_version_num;')),TCP=False))
        self.pending={}
        self.th_pending={}
        self.due={}
        self.bound={}
        self.runs={}
        self.permissions()
        s=self.new('other')
        self.enroll(s,rpc='public.start_'+sibling+'_service()')
        eq(call(self.backend,'withdraw_'+sibling+'_service',uid(s['user']))['status'],'ended','sibling-withdraw')
        self.enroll(s,'reenroll_required',rpc='public.start_'+sibling+'_service()')
        self.enroll(s,rpc='public.reactivate_'+sibling+'_service('+self.version(s)+')')
        self.note("C7",dict(start=True,withdraw=True,restart=True,approval=False))
        self.note('pinned_bodies',6)
        denied=self.new('absent')
        before=self.fingerprint()
        self.enroll(denied,'blocked')
        self.enroll(denied,'blocked',rpc='public.reactivate_'+service+'_service(1)')
        self.unchanged(before,'before-creation')
        self.note('zero-first',dict(tables=len(before),start=True,restart=True))
        self.begin_data(denied)
        self.no_entitlement(denied,'never')
        self.admit(denied,True)
        before=self.fingerprint()
        self.enroll(denied,'blocked')
        self.enroll(denied,'blocked',rpc=self.again(denied))
        self.unchanged(before,'revoked')
        self.note('revoked',dict(changed_tables=0,blocked=2))
        current=self.new('approved')
        self.admit(current)
        self.begin_data(current)
        self.enroll(current)
        self.seed_pending(current)
        self.cycle(current)
        self.note('positive','enrollment, save with consent, enable, pause, resume, new consent, edit')
        self.q(f"update {allow} set revoked_at=clock_timestamp() where user_id={uid(current['user'])};")
        self.enroll(current,'blocked')
        eq(self.state(current),'active','permit-only')
        self.ai(current,'enable')
        self.ai(current,'resume')
        self.ai(current,'disable')
        self.ai(current,'pause')
        self.note('C5','only start and restart stop; active functions remain')
        self.due_refresh(current)
        self.freeze(current)
        self.no_entitlement(current,'deleting')
        self.ai(current,'pause_all')
        self.ai(current,'disable')
        self.note('safe_controls','pause, off and revoke')
        self.fail_closed()
        self.missing=denied
        self.in_progress=current
        self.lifecycle()
        self.locks()
        self.stopping()
        self.regression_paths(denied,current)
        # Adversarial synthetic legacy data. Preserve real leases and outstanding work
        # while varying only entitlement; the normal service-end tests above really erase it.
        for phase in ('unregistered','deleting'):
            f=self.new('legacy-'+phase)
            self.admit(f)
            self.begin_data(f)
            self.seed_pending(f)
            self.ai(f,'atomic')
            self.ai(f,'enable')
            self.existing_run(f)
            self.advance(f)
            first,second=self.due[f['user']]
            worker=self.worker.query
            token1=uid(worker(f"select lease_token from postona_x_resv.claim_due('h1-m10',240,30) where reservation_id={first};"))
            token2=uid(worker(f"select lease_token from postona_threads_resv.claim_due('postona-threads-worker',240,30) where reservation_id={second};"))
            assert token1 and token2
            self.bound[f['user']]=(first,token1,second,token2)
            who=uid(f['user'])
            where=f"user_id={who} and service_key={lit(service)}"
            if phase=='unregistered':
                self.q(f"delete from public.service_entitlements where {where};")
            else:
                self.freeze(f)
            self.no_entitlement(f,'prior-'+phase)
            self.fenced(f,'prior-'+phase)
            self.note('fence-prior-'+phase,dict(already_claimed=2,service_state=self.state(f)))
        self.note('matrix_errors',[])

if __name__ == '__main__':
    assert re.fullmatch(r'[a-zA-Z0-9_-]+', sys.argv[1])
    root = folder / sys.argv[1]
    assert not root.exists() and not root.is_symlink() and not folder.is_symlink()
    now = datetime.now(ZoneInfo('Asia/Tokyo'))
    assert 10 <= now.hour * 60 + now.minute < 1430
    helper.start_world(root)
    # The integration manifest includes the G4R prerequisites and already pins the corrected 007.
    # Stage only the disposable input chain. Never patch the manifest.
    import shutil
    chain = root / 'chain'
    (chain / 'down').mkdir(parents=True)
    for i in range(1, 30):
        for part in ['.', 'down']:
            path, = (candidate / part).glob(f"{i:02d}_*.sql")
            shutil.copyfile(path, chain / part / path.name)
    assert len(list(chain.glob('*.sql')))==29
    baseline.m4.CORE = chain
    run = Rig(helper.run_args(None), [], [], [], {})
    sys.exit(run.execute())
