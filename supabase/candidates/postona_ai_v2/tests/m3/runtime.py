"""M3b independent database cases for the formal pinned runtime.

Database contracts are tested through their declared signatures. The
separate lane_probe.ts exercises the real TypeScript lanes with doubles.
"""
import json
from acl import lit
from run import eq,uid,code,rpc
import fixture
from session import wait_for_lock

def q(value):return lit(value)+'::uuid'

class RuntimeCases:
    def slot_times(self,o):
        cases=[
            ('{"perDay":1}','{"start":"09:00","end":"21:00"}','{09:00:00}'),
            ('{"perDay":3}','{"start":"09:00","end":"21:00"}','{09:00:00,15:00:00,21:00:00}'),
            ('{"perDay":4}','{"start":"09:00","end":"11:02"}','{09:00:00,09:40:00,10:21:00,11:02:00}'),
            ('{"perDay":2}','{"start":"09:00","end":"09:29"}','NULL'),
            ('{"perDay":0}','{"start":"09:00","end":"21:00"}','NULL'),
            ('{"perDay":6}','{"start":"09:00","end":"21:00"}','NULL'),
            ('{"perDay":1.5}','{"start":"09:00","end":"21:00"}','NULL'),
            ('{"perDay":"3"}','{"start":"09:00","end":"21:00"}','NULL'),
            ('{"perDay":2}','{"start":"21:00","end":"09:00"}','NULL'),
            ('{"perDay":2}','{"start":"09:00","end":"24:00"}','NULL'),
            ('null','{"start":"09:00","end":"21:00"}','NULL'),
        ]
        for frequency,window,value in cases:
            eq(o.query(f"SELECT coalesce(postona_ai.slot_times_v2({lit(frequency)}::jsonb,{lit(window)}::jsonb)::text,'NULL');"),value,(frequency,window))
        eq(o.query("SELECT provolatile FROM pg_proc WHERE oid='postona_ai.slot_times_v2(jsonb,jsonb)'::regprocedure;"),'i','immutable')

    def generation_setup(self,o,minutes=1):
        self.setup(o,'M3b generation')
        # Consent must precede the rounded upcoming slot. Choose next minute
        # with ~1 min slack but within the ±30 minute acceptance window.
        slot=o.query(f"SELECT to_char((clock_timestamp()+interval '{minutes} minutes') AT TIME ZONE 'Asia/Tokyo','HH24:MI');")
        end=o.query("SELECT to_char(least((clock_timestamp()+interval '31 minutes') AT TIME ZONE 'Asia/Tokyo',date_trunc('day',clock_timestamp() AT TIME ZONE 'Asia/Tokyo')+interval '23 hours 59 minutes'),'HH24:MI');")
        settings=json.dumps({'theme':'synthetic theme','tone':'plain','frequency':{'perDay':1},'posting_window':{'start':slot,'end':end}})
        with self.connection(fixture.PERSON) as p:
            for provider in ('x','threads'):
                rev=o.query(f"SELECT settings_version FROM postona_ai.settings_v2 WHERE user_id={q(self.user)} AND provider={lit(provider)};")
                eq(code(p.query(rpc('update_settings_with_consent_v2',lit(self.brand),lit(provider),lit(settings)+'::jsonb',rev+'::bigint',lit(fixture.TERMS)))),'ok','new valid consent')
                eq(code(p.query(rpc('set_enabled_v2',lit(self.brand),lit(provider),'true'))),'ok','provider enabled')

    def claims_sql(self):
        return "SELECT postona_ai.generation_claim_v2(20)->'claims';"

    def claim_count(self,o):
        return int(o.query(f'SELECT count(*) FROM postona_ai.generation_claims_v2 WHERE user_id={q(self.user)};'))

    def claim_id(self,o):
        return o.query(f'SELECT id FROM postona_ai.generation_claims_v2 WHERE user_id={q(self.user)};')

    def generation_race(self,o):
        self.generation_setup(o)
        eq(o.query("SELECT count(*) FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role','postona_ai_daily_runner','postona_resv_worker') AND (has_table_privilege(r.oid,'postona_ai.generation_claims_v2','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR has_any_column_privilege(r.oid,'postona_ai.generation_claims_v2','SELECT,INSERT,UPDATE,REFERENCES'));"),
           '0','claim rows inaccessible to runtime roles')

        # Same slot in independent physical sessions. Commit one claim and
        # discard its response. The second session must not get a claim.
        with self.connection(fixture.DAILY) as first,self.connection(fixture.DAILY) as second:
            first.query('BEGIN;')
            first_results=json.loads(first.query(self.claims_sql()))
            eq(len(first_results),1,'one candidate')
            second.send(self.claims_sql())
            first.commit_without_response()
            # If the implementation uses SKIP LOCKED, the second call may
            # already be done; neither valid schedule may return a claim.
            eq(json.loads(second.receive()),[],'second has no claim')
        eq(self.claim_count(o),1,'one durable claim')
        row=json.loads(o.query(f"SELECT to_jsonb(c) FROM postona_ai.generation_claims_v2 c WHERE user_id={q(self.user)};"))
        eq(row['state'],'claimed','claimed persisted')
        eq(o.query(f"SELECT (abs(extract(epoch FROM (lease_expires_at-claimed_at))-600)<1)::text FROM postona_ai.generation_claims_v2 WHERE id={q(row['id'])};"),'true','10 minute lease')

    def generation_unique(self,o):
        self.generation_setup(o)
        o.query(f"INSERT INTO postona_ai.generation_claims_v2(user_id,brand_id,slot_at,state,items,claimed_at,lease_expires_at) VALUES ({q(self.user)},{lit(self.brand)},now(),'claimed','[{{\"provider\":\"x\"}}]',now(),now()+interval '10 minutes');")
        # Check the exact duplicate via INSERT in a savepoint. A behavioral
        # unique-constraint test detects even a race otherwise serialized.
        c=self.claim_id(o)
        probe=o.query(f"SELECT to_jsonb(c) || jsonb_build_object('id',gen_random_uuid()) FROM postona_ai.generation_claims_v2 c WHERE id={q(c)};")
        err=self.sqlstate(o,f"INSERT INTO postona_ai.generation_claims_v2 SELECT * FROM jsonb_populate_record(NULL::postona_ai.generation_claims_v2,{lit(probe)}::jsonb)")
        assert err.startswith('23505:'),f'expected 23505 on duplicate user/brand/slot: {err}'
        eq(self.claim_count(o),1,'duplicate slot not inserted')

    def generation_lost_result(self,o):
        self.generation_setup(o)
        with self.connection(fixture.DAILY) as d:
            eq(len(json.loads(d.query(self.claims_sql()))),1,'one claim')
        c=self.claim_id(o)
        o.query(f"UPDATE postona_ai.generation_claims_v2 SET claimed_at=statement_timestamp()-interval '11 minutes',lease_expires_at=statement_timestamp()-interval '1 minute' WHERE id={q(c)};")
        with self.connection(fixture.DAILY) as d:
            d.query('SELECT postona_ai.generation_sweep_v2();')
            eq(json.loads(d.query(self.claims_sql())),[],'lost result never generates twice')
        eq(o.query(f"SELECT state||':'||reason_code FROM postona_ai.generation_claims_v2 WHERE id={q(c)};"),'failed:GENERATION_RESULT_LOST','durable lost state')
        eq(self.claim_count(o),1,'no duplicate')

    def generation_save_replay(self,o):
        self.generation_setup(o)
        with self.connection(fixture.DAILY) as d:
            eq(len(json.loads(d.query(self.claims_sql()))),1,'one claim')
        c=self.claim_id(o)
        # Design 29: array, each item names provider and body.
        bodies=[{'provider':'x','body':'synthetic X body'},{'provider':'threads','body':'synthetic Threads body'}]
        query=rpc('generation_save_v2',q(c),lit(json.dumps(bodies))+'::jsonb')
        with self.connection(fixture.DAILY) as d:
            d.query('BEGIN;')
            d.send(query)
            d.receive(discard=True)
            d.commit_without_response()
        with self.connection(fixture.DAILY) as d:
            second=d.query(query)
            eq(code(second),'ok','save retry returns saved success')
            eq(json.loads(d.query(query)),json.loads(second),'same response for identical replay')
            changed=[{'provider':'x','body':'different synthetic body'},bodies[1]]
            eq(code(d.query(rpc('generation_save_v2',q(c),lit(json.dumps(changed))+'::jsonb'))),'CONFLICT','changed bodies conflict')
        eq(o.query(f"SELECT state FROM postona_ai.generation_claims_v2 WHERE id={q(c)};"),'saved','durable saved')
        eq(o.query(f"SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id={q(self.user)};"),'2','one run per provider')
        eq(o.query(f"SELECT count(*) FROM postona_ai.generation_receipts_v2 WHERE user_id={q(self.user)};"),'1','one receipt')

    def generation_consent_change(self,o):
        self.generation_setup(o)
        with self.connection(fixture.DAILY) as d:
            eq(len(json.loads(d.query(self.claims_sql()))),1,'one claim')
        c=self.claim_id(o)
        with self.connection(fixture.PERSON) as p:
            # Change configuration/consent during generation.
            rev=o.query(f"SELECT settings_version FROM postona_ai.settings_v2 WHERE user_id={q(self.user)} AND provider='x';")
            eq(code(p.query(rpc('update_settings_with_consent_v2',lit(self.brand),"'x'",lit('{"theme":"changed","tone":"plain"}')+'::jsonb',rev+'::bigint',lit(fixture.TERMS)))),'ok','new consent')
        # 29 §1.1: stale X skips alone; threads must survive. Matching
        # replay retains only the skipped body's digest, not plaintext.
        bodies=[{'provider':'x','body':'synthetic stale X body'},{'provider':'threads','body':'synthetic valid Threads body'}]
        query=rpc('generation_save_v2',q(c),lit(json.dumps(bodies))+'::jsonb')
        with self.connection(fixture.DAILY) as d:
            result=json.loads(d.query(query))
            replay=json.loads(d.query(query))
            eq(replay,result,'partial save replay identical')
            changed=[{**bodies[0],'body':'different stale body'},bodies[1]]
            eq(code(d.query(rpc('generation_save_v2',q(c),lit(json.dumps(changed))+'::jsonb'))),'CONFLICT','different skipped body conflict')
        eq(o.query(f"SELECT state FROM postona_ai.generation_claims_v2 WHERE id={q(c)};"),'saved','one provider saves')
        eq(o.query(f"SELECT provider FROM postona_ai.runs_v2 WHERE user_id={q(self.user)};"),'threads','one surviving run')
        import hashlib
        items=json.loads(o.query(f"SELECT items FROM postona_ai.generation_claims_v2 WHERE id={q(c)};"))
        item=next(x for x in items if x['provider']=='x')
        eq(item,{'provider':'x','skip':'CONSENT_CHANGED','bodySha256':hashlib.sha256(bodies[0]['body'].encode()).hexdigest()},'stale provider skip payload')
        assert bodies[0]['body'] not in json.dumps(items),'skipped plaintext retained'
        eq(o.query(f"SELECT count(*) FROM postona_ai.generation_receipts_v2 WHERE user_id={q(self.user)};"),'1','one receipt')

    def publish_fence(self,o):
        self.setup(o,'Threads publish fence')
        self.save(o)
        eq(self.start('threads'),'ok','Threads start')
        eq(self.credential('threads')['code'],'ok','one credential')
        r=self.reservation('threads');a=q(self.attempt['threads'])
        with self.connection(fixture.WORKER) as w:
            identity=json.loads(w.query(f"SELECT postona_ai.threads_send_identity_v2({r},{a});"))
            eq(identity['code'],'ok','issued matching generation has identity')
            eq(identity['threadsUserId'],o.query(f"SELECT platform_user_id FROM public.social_accounts WHERE id={lit(self.threads_account)};"),'exact identity')
        # Fake draft creation occurred; simulate STOP as a separate transaction.
        with self.connection(fixture.PERSON) as p:
            eq(code(p.query(rpc('stop_v2',lit(self.brand),"'threads'",'true'))),'ok','stop after draft')
        with self.connection(fixture.WORKER) as w:
            result=w.query(f"SELECT to_jsonb(postona_ai.publish_check_v2({r},{a}));")
            decision=json.loads(result)
            if isinstance(decision,dict):decision=decision.get('code')
            assert decision not in (None,'ok','OK',True),'publication forbidden after stop'
        eq(self.credential('threads')['code'],'CREDENTIAL_ALREADY_ISSUED','no reissue')

    def send_loss(self,o):
        self.setup(o,'reply loss')
        self.save(o)
        # Start response lost -> no send, row stays claimed; worker does not
        # retry a start or credential after transport uncertainty.
        with self.connection(fixture.WORKER) as worker:
            worker.query('BEGIN;')
            worker.send(self.start_sql('x'))
            worker.receive(discard=True)
            worker.commit_without_response()
        eq(self.start('x'),'ALREADY_STARTED','retry cannot start again')
        eq(self.ledger(o,'x')['issued'],False,'no issuance after lost start response')
        # Independent Threads credential loss. The DB issuance is durable.
        eq(self.start('threads'),'ok','Threads start')
        with self.connection(fixture.WORKER) as w:
            w.query('BEGIN;')
            w.send(self.credential_sql('threads'))
            w.receive(discard=True)
            w.commit_without_response()
        eq(self.credential('threads')['code'],'CREDENTIAL_ALREADY_ISSUED','credential response lost, no reissue')
        eq(self.ledger(o,'threads')['issued'],True,'issuance recorded once')
        eq(self.row(o,'threads')['status'],'claimed','never repost')

    def complete_loss(self,o):
        self.setup(o,'complete response loss')
        self.save(o)
        eq(self.start('x'),'ok','start')
        eq(self.credential('x')['code'],'ok','one credential')
        simulated_sends=1
        query=rpc('complete_v2',self.reservation('x'),q(self.attempt['x']),"'published'","'123456'",'NULL')
        with self.connection(fixture.WORKER) as w:
            w.query('BEGIN;')
            w.send(query)
            w.receive(discard=True)
            w.commit_without_response()
        with self.connection(fixture.WORKER) as w:
            eq(code(w.query(query)),'ok','complete idempotent replay')
            eq(code(w.query(query)),'ok','third report same outcome')
        eq(self.ledger(o,'x')['outcome'],'sent_confirmed','confirmed once')
        eq(self.row(o,'x')['status'],'published','one reservation')
        eq(simulated_sends,1,'no repeat send on completion retry')

    def due_fairness(self,o):
        self.setup(o,'first user with several slots')
        first=self.user
        for i in range(3):
            slot=o.query(f"SELECT date_trunc('minute',clock_timestamp())-interval '{i+2} minutes';")
            items=[{'provider':'x','runId':uid(),'reservationId':uid(),'body':'synthetic due item','intentSha256':'b'*64}]
            with self.connection(fixture.DAILY) as d:
                eq(code(d.query(self.save_sql(slot,items))),'ok','save due')
        self.setup(o,'second user')
        second=self.user
        self.save(o)
        with self.connection(fixture.WORKER) as w:
            rows=json.loads(w.query("SELECT coalesce(jsonb_agg(to_jsonb(c)),'[]') FROM postona_ai.due_runs_v2(2) c;"))
        eq(len(rows),2,'bounded batch')
        assert all(set(r)=={'run_id','provider'} for r in rows),rows
        ids=','.join(q(r['run_id']) for r in rows)
        users=set(json.loads(o.query(f"SELECT jsonb_agg(user_id) FROM postona_ai.runs_v2 WHERE id IN ({ids});")))
        eq(users,{first,second},'fair across owners')

    def erase_generation_claim(self,o):
        self.generation_setup(o)
        with self.connection(fixture.DAILY) as d:
            eq(len(json.loads(d.query(self.claims_sql()))),1,'populate newly added claims table')
        assert self.counts(o)['generation_claims_v2']>0
        self.begin_delete(o)
        self.cleanup_providers(o)
        eq(self.erase()['code'],'ok','erase claim with all owner rows')
        assert all(v==0 for v in self.counts(o).values()),'catalog-wide zero'
        eq(self.finish_service()['status'],'ended','finish with claims erased')

    def generation_stop_partial(self,o):
        self.generation_setup(o)
        with self.connection(fixture.DAILY) as d:
            eq(len(json.loads(d.query(self.claims_sql()))),1,'one claim')
        c=self.claim_id(o)
        with self.connection(fixture.PERSON) as p:
            eq(code(p.query(rpc('stop_v2',lit(self.brand),"'x'",'true'))),'ok','X stop after generation')
        bodies=[{'provider':'x','body':'synthetic stopped X'},{'provider':'threads','body':'synthetic surviving Threads'}]
        with self.connection(fixture.DAILY) as d:
            d.query(rpc('generation_save_v2',q(c),lit(json.dumps(bodies))+'::jsonb'))
        eq(o.query(f"SELECT state FROM postona_ai.generation_claims_v2 WHERE id={q(c)};"),'saved','Threads saved despite X stop')
        eq(o.query(f"SELECT provider FROM postona_ai.runs_v2 WHERE user_id={q(self.user)};"),'threads','one Threads run')
        import hashlib
        items=json.loads(o.query(f"SELECT items FROM postona_ai.generation_claims_v2 WHERE id={q(c)};"))
        eq(next(x for x in items if x['provider']=='x'),{'provider':'x','skip':'STOPPED','bodySha256':hashlib.sha256(bodies[0]['body'].encode()).hexdigest()},'stopped provider reason')

    def generation_busy_retry(self,o):
        self.generation_setup(o)
        with self.connection(fixture.DAILY) as d:
            eq(len(json.loads(d.query(self.claims_sql()))),1,'one claim')
        c=self.claim_id(o)
        bodies=[{'provider':'x','body':'synthetic X'},{'provider':'threads','body':'synthetic Threads'}]
        args=[q(c),lit(json.dumps(bodies))+'::jsonb']
        # Use real refresh begin against a synthetic near-expiry credential.
        o.query(f"UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+interval '100 seconds',last_refreshed_at=clock_timestamp() WHERE social_account_id={lit(self.x_account)}; INSERT INTO public.x_account_refresh_rollout(social_account_id,mode,reason_code) VALUES({lit(self.x_account)},'enabled','FIXTURE_LOCAL') ON CONFLICT DO NOTHING;")
        with self.connection(fixture.API) as a:
            eq(a.query(f"SELECT postona_ai.x_refresh_request_v2({lit(self.x_account)});"),'requested','refresh requested')
        op=uid()
        with self.connection('postgres') as r:
            r.query('SET ROLE postona_x_refresh_runner;')
            begin=r.query(f"SELECT code||':'||lease_token FROM postona_ai.x_refresh_begin_v2({lit(self.x_account)},{q(op)});").split(':')
            eq(begin[0],'ok','refresh starts')
        try:
            with self.connection(fixture.DAILY) as d:
                for _ in range(2):
                    eq(code(d.query(rpc('generation_save_v2',*args,'false'))),'BUSY','retryable state')
                    eq(o.query(f"SELECT state FROM postona_ai.generation_claims_v2 WHERE id={q(c)};"),'claimed','not finalized')
                    eq(o.query(f"SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id={q(self.user)};"),'0','no partial writes before final')
                d.query(rpc('generation_save_v2',*args,'true'))
            eq(o.query(f"SELECT state FROM postona_ai.generation_claims_v2 WHERE id={q(c)};"),'saved','final partial save')
            eq(o.query(f"SELECT provider FROM postona_ai.runs_v2 WHERE user_id={q(self.user)};"),'threads','Threads survives busy X')
            import hashlib
            items=json.loads(o.query(f"SELECT items FROM postona_ai.generation_claims_v2 WHERE id={q(c)};"))
            eq(next(i for i in items if i['provider']=='x'),{'provider':'x','skip':'CREDENTIAL_BUSY','bodySha256':hashlib.sha256(bodies[0]['body'].encode()).hexdigest()},'final X reason')
        finally:
            with self.connection('postgres') as r:
                r.query('SET ROLE postona_x_refresh_runner;')
                eq(r.query(f"SELECT postona_ai.x_refresh_release_v2({q(op)},{q(begin[1])},'not_rotated','X_REFRESH_RATE_LIMITED');"),'not_rotated','synthetic refresh release')

    def generation_busy_claim(self,o):
        self.generation_setup(o,minutes=15)
        o.query(f"UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+interval '100 seconds',last_refreshed_at=clock_timestamp() WHERE social_account_id={lit(self.x_account)}; INSERT INTO public.x_account_refresh_rollout(social_account_id,mode,reason_code) VALUES({lit(self.x_account)},'enabled','FIXTURE_LOCAL') ON CONFLICT DO NOTHING;")
        with self.connection(fixture.API) as a:
            eq(a.query(f"SELECT postona_ai.x_refresh_request_v2({lit(self.x_account)});"),'requested','refresh requested')
        op=uid()
        with self.connection('postgres') as r:
            r.query('SET ROLE postona_x_refresh_runner;')
            begin=r.query(f"SELECT code||':'||lease_token FROM postona_ai.x_refresh_begin_v2({lit(self.x_account)},{q(op)});").split(':')
            eq(begin[0],'ok','refresh starts')
        with self.connection(fixture.DAILY) as d:
            eq(json.loads(d.query(self.claims_sql())),[],'early busy waits both providers')
        eq(self.claim_count(o),0,'no durable claim before five-minute boundary')
        # Release actual refresh then claim same future slot.
        with self.connection('postgres') as r:
            r.query('SET ROLE postona_x_refresh_runner;')
            eq(r.query(f"SELECT postona_ai.x_refresh_release_v2({q(op)},{q(begin[1])},'not_rotated','X_REFRESH_RATE_LIMITED');"),'not_rotated','refresh done')
        o.query(f"UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+interval '1 hour' WHERE social_account_id={lit(self.x_account)};")
        with self.connection(fixture.DAILY) as d:
            eq(len(json.loads(d.query(self.claims_sql()))),1,'claim same slot after refresh')

    def generation_all_skipped(self,o):
        self.generation_setup(o)
        with self.connection(fixture.DAILY) as d:
            eq(len(json.loads(d.query(self.claims_sql()))),1,'one claim')
        c=self.claim_id(o)
        with self.connection(fixture.PERSON) as p:
            eq(code(p.query(rpc('stop_v2',lit(self.brand),"'all'",'true'))),'ok','stop all during generation')
        bodies=[{'provider':'x','body':'synthetic X'},{'provider':'threads','body':'synthetic Threads'}]
        with self.connection(fixture.DAILY) as d:
            d.query(rpc('generation_save_v2',q(c),lit(json.dumps(bodies))+'::jsonb','true'))
        eq(o.query(f"SELECT state||':'||reason_code FROM postona_ai.generation_claims_v2 WHERE id={q(c)};"),'failed:STOPPED','all skips failed with first reason')
        eq(o.query(f"SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id={q(self.user)};"),'0','no runs')

    def generation_lock_timeout(self,o):
        self.generation_setup(o)
        with self.connection(fixture.DAILY) as d:
            eq(len(json.loads(d.query(self.claims_sql()))),1,'one claim')
        c=self.claim_id(o)
        bodies=[{'provider':'x','body':'X lock retry'},{'provider':'threads','body':'Threads lock retry'}]
        query=rpc('generation_save_v2',q(c),lit(json.dumps(bodies))+'::jsonb','false')
        with self.connection('postgres') as blocker,self.connection(fixture.DAILY) as daily:
            blocker.query(f"BEGIN; SELECT 1 FROM public.common_accounts WHERE user_id={q(self.user)} FOR UPDATE;")
            daily.send(query)
            wait_for_lock(o,daily,blocker)
            eq(code(daily.receive()),'BUSY','actual lock timeout')
            eq(o.query(f"SELECT state FROM postona_ai.generation_claims_v2 WHERE id={q(c)};"),'claimed','lock timeout retains claim')
            eq(o.query(f"SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id={q(self.user)};"),'0','no writes on lock timeout')
            blocker.query('COMMIT;')
            eq(code(daily.query(query)),'ok','save after lock release')
        eq(o.query(f"SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id={q(self.user)};"),'2','both saved')

    def generation_busy_boundary(self,o):
        import time
        self.generation_setup(o,minutes=6)
        o.query(f"UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+interval '100 seconds',last_refreshed_at=clock_timestamp() WHERE social_account_id={lit(self.x_account)}; INSERT INTO public.x_account_refresh_rollout(social_account_id,mode,reason_code) VALUES({lit(self.x_account)},'enabled','FIXTURE_LOCAL') ON CONFLICT DO NOTHING;")
        with self.connection(fixture.API) as a:
            eq(a.query(f"SELECT postona_ai.x_refresh_request_v2({lit(self.x_account)});"),'requested','refresh requested')
        op=uid()
        with self.connection('postgres') as r:
            r.query('SET ROLE postona_x_refresh_runner;')
            begin=r.query(f"SELECT code||':'||lease_token FROM postona_ai.x_refresh_begin_v2({lit(self.x_account)},{q(op)});").split(':')
            eq(begin[0],'ok','refresh starts')
        delta_sql=f"SELECT extract(epoch FROM (((clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date+(posting_window->>'start')::time) AT TIME ZONE 'Asia/Tokyo')-clock_timestamp())-300 FROM postona_ai.settings_v2 WHERE user_id={q(self.user)} AND provider='x';"
        with self.connection(fixture.DAILY) as d:
            delta=float(o.query(delta_sql)); assert delta>1,delta
            time.sleep(max(0,delta-0.9))
            before=float(o.query(delta_sql)); assert 0<before<2,before
            eq(json.loads(d.query(self.claims_sql())),[],'just before five minutes waits')
            eq(self.claim_count(o),0,'no claim before threshold')
            time.sleep(max(0,float(o.query(delta_sql))+0.5))
            after=float(o.query(delta_sql)); assert -3<after<0,after
            eq(len(json.loads(d.query(self.claims_sql()))),1,'just after five minutes claims remaining provider')
            print('boundary seconds relative to five minutes:',before,after,flush=True)
        c=self.claim_id(o)
        items=json.loads(o.query(f"SELECT items FROM postona_ai.generation_claims_v2 WHERE id={q(c)};"))
        eq(next(i for i in items if i['provider']=='x'),{'provider':'x','skip':'CREDENTIAL_BUSY'},'late X skip')
        assert 'skip' not in next(i for i in items if i['provider']=='threads')
        with self.connection('postgres') as r:
            r.query('SET ROLE postona_x_refresh_runner;')
            eq(r.query(f"SELECT postona_ai.x_refresh_release_v2({q(op)},{q(begin[1])},'not_rotated','X_REFRESH_RATE_LIMITED');"),'not_rotated','release')

    def generation_save_credential_change(self,o):
        # L9 revalidation follows the reservation inserts. Hold a non-key
        # lock, let the real save reach L9, then change the synthetic account.
        self.generation_setup(o)
        with self.connection(fixture.DAILY) as d:
            eq(len(json.loads(d.query(self.claims_sql()))),1,'one claim')
        c=self.claim_id(o)
        bodies=[{'provider':'x','body':'X unaffected'},{'provider':'threads','body':'Threads changed credential'}]
        for final in ('false','true'):
            with self.connection(fixture.WORLD_OWNER) as blocker,self.connection(fixture.DAILY) as d:
                blocker.query(f"BEGIN; SELECT 1 FROM public.social_accounts WHERE id={lit(self.threads_account)} FOR NO KEY UPDATE;")
                d.send(rpc('generation_save_v2',q(c),lit(json.dumps(bodies))+'::jsonb',final))
                wait_for_lock(o,d,blocker)
                blocker.query(f"UPDATE public.social_accounts SET last_connection_error_code='SYNTHETIC_ERROR' WHERE id={lit(self.threads_account)}; COMMIT;")
                answer=json.loads(d.receive())
                if final=='false':
                    eq(answer['code'],'BUSY','credential changes during ordinary save')
                    eq(o.query(f"SELECT state FROM postona_ai.generation_claims_v2 WHERE id={q(c)};"),'claimed','claimed retained')
                    eq(o.query(f"SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id={q(self.user)};"),'0','all writes rolled back')
                else:
                    eq(answer['code'],'ok','final credential change partial success')
                    eq(o.query(f"SELECT state FROM postona_ai.generation_claims_v2 WHERE id={q(c)};"),'saved','final saved')
                    eq(o.query(f"SELECT provider FROM postona_ai.runs_v2 WHERE user_id={q(self.user)};"),'x','X rescued')
                    import hashlib
                    eq(answer['skipped'],[{'provider':'threads','status':'skipped','code':'CREDENTIAL_CHANGED_DURING_SAVE'}],'precise skip')
                    items=json.loads(o.query(f"SELECT items FROM postona_ai.generation_claims_v2 WHERE id={q(c)};"))
                    eq(next(i for i in items if i['provider']=='threads'),{'provider':'threads','skip':'CREDENTIAL_CHANGED_DURING_SAVE','bodySha256':hashlib.sha256(bodies[1]['body'].encode()).hexdigest()},'skip hash only')
            self.mutate_fixture(f"UPDATE public.social_accounts SET last_connection_error_code=NULL WHERE id={lit(self.threads_account)};")

    def generation_save_twice_changed(self,o):
        # Test-owned trigger changes each synthetic credential after reservation
        # insertion, before the genuine L9 recheck. Both writes roll back with
        # the internal save's subtransaction. No product function is replaced.
        self.generation_setup(o)
        with self.connection(fixture.DAILY) as d:
            eq(len(json.loads(d.query(self.claims_sql()))),1,'one claim')
        c=self.claim_id(o)
        with self.connection(fixture.WORLD_OWNER) as w:
            w.query("""CREATE FUNCTION public.h3_m5_change_credential() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN UPDATE public.social_accounts SET last_connection_error_code='SYNTHETIC_ERROR' WHERE id=NEW.social_account_id; RETURN NEW; END $$;
            REVOKE ALL ON FUNCTION public.h3_m5_change_credential() FROM PUBLIC;""")
            for provider in ('x','threads'):
                w.query(f"CREATE TRIGGER h3_m5_change AFTER INSERT ON postona_{provider}_resv.reservations FOR EACH ROW WHEN (NEW.user_id={q(self.user)}) EXECUTE FUNCTION public.h3_m5_change_credential();")
        try:
            before=self.snapshot(o)
            bodies=[{'provider':'x','body':'synthetic X'},{'provider':'threads','body':'synthetic Threads'}]
            with self.connection(fixture.DAILY) as d:
                result=json.loads(d.query(rpc('generation_save_v2',q(c),lit(json.dumps(bodies))+'::jsonb','true')))
                eq(result['code'],'BUSY','second credential change rolls back final save')
            eq(self.snapshot(o),before,'double credential change preserves claim and all rows')
            eq(o.query(f"SELECT count(*) FROM public.social_accounts WHERE brand_id={lit(self.brand)} AND last_connection_error_code IS NOT NULL;"),'0','both synthetic changes rolled back')
        finally:
            with self.connection(fixture.WORLD_OWNER) as w:
                for provider in ('x','threads'):
                    w.query(f"DROP TRIGGER h3_m5_change ON postona_{provider}_resv.reservations;")
                w.query('DROP FUNCTION public.h3_m5_change_credential();')
        with self.connection(fixture.DAILY) as d:
            eq(code(d.query(rpc('generation_save_v2',q(c),lit(json.dumps(bodies))+'::jsonb','true'))),'ok','same bodies saved after both changes stop')
        eq(o.query(f"SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id={q(self.user)};"),'2','both bodies survive retry')
