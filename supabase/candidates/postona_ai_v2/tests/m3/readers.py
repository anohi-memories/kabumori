"""Independent M4b oracles from design 29 §2.1 and 26 §6.1."""
import json
import hashlib
from datetime import datetime
from acl import lit
from run import eq, uid, code, rpc
import fixture
from runtime import q

class ReaderCases:
    def overview(self,brand=None):
        with self.connection(fixture.PERSON) as p:
            v=p.query(rpc('ai_overview_v2',lit(brand or self.brand)))
            return json.loads(v) if v else None

    def posts(self,o,brand=None,days=8):
        with self.connection(fixture.PERSON) as p:
            v=p.query(rpc('ai_posts_v2',lit(brand or self.brand),f"clock_timestamp()-interval '{days} days'","clock_timestamp()+interval '1 day'"))
            return json.loads(v) if v else None

    def provider(self,provider='x'):
        v=self.overview()
        eq(set(v),{'checkedAt','stopAll','providers','xToday'},'overview exact keys')
        eq({p['provider'] for p in v['providers']},{'x','threads'},'two providers')
        p=next(p for p in v['providers'] if p['provider']==provider)
        eq(set(p),{'provider','accountHandle','state','stopped','settings','settingsVersion','slotTimes'},'provider exact keys')
        if p['settings'] is not None:
            eq(set(p['settings']),{'theme','tone','perDay','start','end'},'settings exact keys')
        return p

    def overview_states(self,o):
        self.generation_setup(o)
        u=q(self.user)
        eq(self.provider()['state'],'running','running')
        eq(self.provider('threads')['state'],'running','Threads running')
        eq(self.overview()['xToday'],{'used':0,'limit':5},'quota exact keys')
        assert len(self.provider()['slotTimes'])==1
        with self.connection(fixture.PERSON) as p:
            eq(code(p.query(rpc('stop_v2',lit(self.brand),"'all'",'true'))),'ok','stop all')
            eq(self.provider()['state'],'paused','all STOP priority')
            eq(self.provider('threads')['state'],'paused','all STOP threads')
            eq(self.overview()['stopAll'],True,'all stop flag')
            eq(code(p.query(rpc('stop_v2',lit(self.brand),"'all'",'false'))),'ok','resume all')
            eq(code(p.query(rpc('stop_v2',lit(self.brand),"'x'",'true'))),'ok','stop X')
        eq(self.provider()['state'],'paused','provider STOP priority')
        eq(self.provider()['stopped'],True,'provider stop flag')
        eq(self.provider('threads')['state'],'running','unaffected Threads')
        o.query(f"UPDATE postona_ai.consents_v2 SET revoked_at=clock_timestamp(),revoke_reason='user_revoked' WHERE user_id={u} AND provider='x';")
        eq(self.provider()['state'],'needs_consent','consent takes priority over stop')
        o.query(f"UPDATE postona_ai.settings_v2 SET enabled=false WHERE user_id={u} AND provider='x';")
        eq(self.provider()['state'],'off','off takes priority over consent and stop')
        # A legacy incomplete schedule is a valid unconfigured case.
        o.query(f"UPDATE postona_ai.settings_v2 SET frequency='{{}}' WHERE user_id={u} AND provider='x';")
        eq(self.provider()['state'],'not_set_up','setup before off')
        eq(self.provider()['slotTimes'],[],'invalid slots empty')
        o.query(f"UPDATE public.social_accounts SET last_connection_error_code='SYNTHETIC_ERROR' WHERE id={lit(self.x_account)};")
        eq(self.provider()['state'],'needs_connection','connection takes precedence over setup')
        self.begin_delete(o)
        eq(self.provider()['state'],'unavailable','service unavailable takes precedence')
        eq(self.overview()['xToday'],None,'unavailable quota unknown')

    def reader_owner(self,o):
        self.generation_setup(o)
        first=(self.user,self.session_id,self.brand)
        self.generation_setup(o)
        second=(self.user,self.session_id,self.brand)
        eq(self.overview(first[2]),None,'other brand overview denied')
        eq(self.posts(o,first[2]),None,'other brand posts denied')
        self.user,self.session_id,self.brand=first
        eq(self.overview(second[2]),None,'reciprocal owner denial')
        with self.connection('postgres') as anonymous:
            # Catalog privilege check names the role directly; anon cannot resolve the schema.
            anonymous.query('SELECT 1;')
            eq(anonymous.query("SELECT has_function_privilege('anon','postona_ai.ai_overview_v2(text)','EXECUTE');"),'f','anon no overview execute')
            eq(anonymous.query("SELECT has_function_privilege('anon','postona_ai.ai_posts_v2(text,timestamptz,timestamptz)','EXECUTE');"),'f','anon no posts execute')
        with self.connection(fixture.PERSON) as p:
            p.query("SET request.jwt.claims='{}';")
            eq(p.query(rpc('ai_overview_v2',lit(first[2]))),'','missing session refused')
            eq(p.query(rpc('ai_posts_v2',lit(first[2]),"now()-interval '1 day'","now()")),'','missing session posts refused')

    def reader_posts(self,o):
        self.generation_setup(o)
        with self.connection(fixture.DAILY) as d:
            eq(len(json.loads(d.query(self.claims_sql()))),1,'one generating claim')
        c=self.claim_id(o)
        eq(self.posts(o,days=2),{'posts':[],'truncated':False},'generating hidden')
        with self.connection(fixture.PERSON) as p:
            eq(code(p.query(rpc('stop_v2',lit(self.brand),"'x'",'true'))),'ok','stop X')
        bodies=[{'provider':'x','body':'not exposed'},{'provider':'threads','body':'visible Threads'}]
        with self.connection(fixture.DAILY) as d:
            result=json.loads(d.query(rpc('generation_save_v2',q(c),lit(json.dumps(bodies))+'::jsonb','true')))
        eq(result['code'],'ok','partial save')
        entry=result['runs'][0]
        posts=self.posts(o,days=2)['posts']
        eq(len(posts),2,'partial save two visible outcomes')
        mapped={p['provider']:p for p in posts}
        for p in posts:
            eq(set(p),{'ref','provider','at','state','reason','body'},'post exact keys')
        eq((mapped['x']['state'],mapped['x']['reason'],mapped['x']['body']),('skipped','STOPPED',None),'skipped no plaintext')
        eq((mapped['threads']['state'],mapped['threads']['body']),('scheduled','visible Threads'),'saved body')
        eq(mapped['x']['ref'],hashlib.sha256(('postona-post:'+c+':x').encode()).hexdigest()[:32],'skip ref')
        eq(mapped['threads']['ref'],hashlib.sha256(('postona-post:'+entry['reservationId']).encode()).hexdigest()[:32],'reservation ref')
        # Add a stale claim-time item for the saved provider. A saved run
        # must remain authoritative even with a malformed historical skip.
        o.query(f"UPDATE postona_ai.generation_claims_v2 SET items=jsonb_build_array(items->0,jsonb_build_object('provider','threads','skip','GENERATION_FAILED')) WHERE id={q(c)};")
        eq(self.posts(o,days=2)['posts'],posts,'no duplicate saved run and stale skip')

    def reader_limits(self,o):
        self.generation_setup(o)
        u=q(self.user); b=lit(self.brand)
        # Historical synthetic claims (duplicates within one receipt and a
        # generating row) directly seed the history reader, no AI execution.
        base=o.query("SELECT date_trunc('minute',clock_timestamp())::text;")
        t=lit(base)+'::timestamptz'
        o.query(f"""INSERT INTO postona_ai.generation_claims_v2(user_id,brand_id,slot_at,state,items,reason_code,claimed_at,lease_expires_at,finished_at)
        SELECT {u},{b},{t}-i*interval '1 minute','failed','[{{"provider":"x"}},{{"provider":"x"}}]'::jsonb,'GENERATION_FAILED',
        {t}-i*interval '1 minute',{t}-i*interval '1 minute'+interval '10 minutes',{t}-i*interval '1 minute' FROM generate_series(1,105) i;
        INSERT INTO postona_ai.generation_claims_v2(user_id,brand_id,slot_at,state,items,reason_code,claimed_at,lease_expires_at,finished_at)
        VALUES({u},{b},{t}-interval '9 days','failed','[{{"provider":"threads"}}]','GENERATION_FAILED',{t}-interval '9 days',{t}-interval '9 days'+interval '10 minutes',{t}-interval '9 days');""")
        with self.connection(fixture.PERSON) as p:
            r=json.loads(p.query(rpc('ai_posts_v2',b,t+"-interval '10 days'",t)))
            eq(len(r['posts']),100,'100 maximum'); eq(r['truncated'],True,'truncated')
            times=[datetime.fromisoformat(x['at']) for x in r['posts']]
            eq(times,sorted(times,reverse=True),'descending')
            eq(len({x['ref'] for x in r['posts']}),100,'dedupe provider and claim')
            eq({x['provider'] for x in r['posts']},{'x'},'old outside clamp')
            r=json.loads(p.query(rpc('ai_posts_v2',b,t+"-interval '10 days'",t+"-interval '3 hours'")))
            eq(r,{'posts':[],'truncated':True},'eight day clamp with old row excluded')
            r=json.loads(p.query(rpc('ai_posts_v2',b,t+"-interval '1 hour'",t)))
            eq(len(r['posts']),60,'no missing rows in narrow range'); eq(r['truncated'],False,'no truncation')

    def reader_api(self,o):
        import subprocess
        from pathlib import Path
        self.generation_setup(o)
        self.save(o)
        who={'user':self.user,'session':self.session_id,'brand':self.brand}
        self.generation_setup(o)
        who['otherBrand']=self.brand
        # Stage our own TypeScript test only beside the pinned product's supabase tree.
        path=self.product_root.parent.parent/'h3_m4b_api_probe.ts'
        path.write_bytes((Path(__file__).parent/'api_probe.ts').read_bytes())
        # The imports are fixed in the independently merged local tree. Deno
        # cannot fetch modules, open TCP, read environment variables or access files outside its socket.
        command=['/opt/homebrew/bin/deno','run','--cached-only','--no-config','--no-lock','--node-modules-dir=none','--no-prompt',f'--allow-net=unix:{self.socket}/.s.PGSQL.{self.port}',f'--allow-read={self.socket}',f'--allow-write={self.socket}/.s.PGSQL.{self.port}',str(path),str(self.socket),str(self.port),json.dumps(who)]
        subprocess.run(command,check=True,timeout=80,env={'PATH':'/usr/bin:/bin','HOME':str(Path.home())})

    def reader_reservation_states(self,o):
        # Independent historical status fixtures plus genuine save/start/finish.
        self.setup(o,'status mappings')
        self.save(o)
        def by_ref(provider):
            ref=hashlib.sha256(('postona-post:'+self.item(provider)['reservationId']).encode()).hexdigest()[:32]
            return next(p for p in self.posts(o,days=2)['posts'] if p['ref']==ref)
        for provider in ('x','threads'):
            eq(by_ref(provider)['state'],'scheduled','planned mapped')
            eq(self.start(provider),'ok','start')
            eq(by_ref(provider)['state'],'sending','claimed mapped')
            eq(self.credential(provider)['code'],'ok','issued')
        self.complete('x','published'); eq(by_ref('x')['state'],'posted','published mapped')
        self.complete('threads','uncertain'); eq(by_ref('threads')['state'],'checking','uncertain mapped')
        self.setup(o,'final and manual')
        self.save(o)
        eq(self.start('x'),'ok','start failed X'); eq(self.credential('x')['code'],'ok','credential')
        with self.connection(fixture.WORKER) as w:
            eq(code(w.query(rpc('complete_v2',self.reservation('x'),q(self.attempt['x']),"'failed'",'NULL',"'SYNTHETIC_UNKNOWN_CODE'"))),'ok','failed')
        eq(by_ref('x')['state'],'failed','failed mapped')
        # 31 §2.2 precisely records the open issue; do not accept it as fixed.
        eq(by_ref('x')['reason'],'SEND_REFUSED','known 31 §2.2 unknown failure mapping')
        print('KNOWN 31 §2.2: unknown failure -> SEND_REFUSED',flush=True)
        self.fixture_update(o,'threads',"status='cancelled'")
        eq(by_ref('threads')['state'],'cancelled','cancelled mapping')
        self.setup(o,'expired and manual exclusion')
        self.save(o)
        with self.connection(fixture.WORKER) as w:
            w.query("SELECT postona_ai.sweep_v2(clock_timestamp()+interval '7 hours');")
        eq((by_ref('x')['state'],by_ref('x')['reason']),('failed','AI_SLOT_EXPIRED'),'expired mapping')
        before=self.posts(o,days=2)['posts']
        self.prepare_manual(o)
        eq(self.posts(o,days=2)['posts'],before,'X manual excluded')
        self.manual_unknown(o,'threads')
        eq(self.posts(o,days=2)['posts'],before,'Threads manual excluded')

    def reader_read_only(self,o):
        self.generation_setup(o)
        before=self.snapshot(o)
        with self.connection('postgres') as blocker,self.connection(fixture.PERSON) as p:
            blocker.query(f"BEGIN; SELECT 1 FROM postona_ai.controls_v2 WHERE user_id={q(self.user)} FOR UPDATE; SELECT 1 FROM postona_ai.settings_v2 WHERE user_id={q(self.user)} FOR UPDATE; SELECT 1 FROM public.social_accounts WHERE brand_id={lit(self.brand)} FOR UPDATE;")
            p.query("BEGIN READ ONLY; SET LOCAL lock_timeout='500ms'; SET LOCAL statement_timeout='2s';")
            eq(json.loads(p.query(rpc('ai_overview_v2',lit(self.brand))))['providers'][0]['state'],'running','overview no row locks')
            eq(json.loads(p.query(rpc('ai_posts_v2',lit(self.brand),"now()-interval '1 day'","now()+interval '1 day'"))),{'posts':[],'truncated':False},'posts read only')
            p.query('COMMIT;'); blocker.query('ROLLBACK;')
        eq(self.snapshot(o),before,'reader does not mutate v2 state')
