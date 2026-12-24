"""Independent design 31/35 fixtures for pinned M5 candidates."""
import json
import subprocess
from pathlib import Path
from deno_env import deno_env
from acl import lit
from run import eq,uid,code,rpc
from runtime import q
import fixture

class M5Cases:
    def m5_slots(self,o):
        product=self.product_root.parent.parent
        cases=json.loads((product/'docs/postona/m4/m4b-app/slot-times-cases.json').read_text())['cases']
        for i,(n,start,end) in enumerate([(True,'09:00','21:00'),(-1,'09:00','21:00'),(2,'09:00','09:29'),(6,'09:00','21:00'),(1,'09:00:00','21:00'),(3,'09:60','21:00'),(2,'21:00','09:00'),(1,{},'21:00')]):
            cases.append({'case':f'H3-invalid-{i}','frequency':{'perDay':n},'posting_window':{'start':start,'end':end},'expected':None})
        for case in cases:
            f=lit(json.dumps(case['frequency']))+'::jsonb'; w=lit(json.dumps(case['posting_window']))+'::jsonb'
            raw=o.query(f"SELECT CASE WHEN a IS NULL THEN 'null'::jsonb ELSE (SELECT jsonb_agg(to_char(date '2000-01-01'+t,'HH24:MI') ORDER BY n) FROM unnest(a) WITH ORDINALITY u(t,n)) END FROM (SELECT postona_ai.slot_times_v2({f},{w}) a) s;")
            eq(json.loads(raw),case['expected'],'DB '+case['case'])
        print('DB slot cases:',len(cases),flush=True)
        # The probe imports the actual app implementation relative to the isolated tree.
        wire=Path('apps/social-mobile/src/features/autopilot/wire.ts')
        target=product/wire
        target.parent.mkdir(parents=True,exist_ok=True)
        source=Path(__file__).resolve().parents[5]/wire
        if not target.exists():
            target.write_bytes(source.read_bytes())
        assert target.read_bytes()==source.read_bytes(),'slot preview source mismatch'
        path=product/'h3_m5_slots.ts'
        path.write_bytes((Path(__file__).parent/'m5_slots.ts').read_bytes())
        subprocess.run(['/opt/homebrew/bin/deno','run','--cached-only','--no-config','--no-lock','--node-modules-dir=none','--no-prompt',str(path),json.dumps(cases)],check=True,timeout=20,env=deno_env())

    def context_claim(self,o,items=None):
        c=uid(); u=q(self.user); b=lit(self.brand)
        items=items or [{'provider':'x'},{'provider':'threads'}]
        o.query(f"INSERT INTO postona_ai.generation_claims_v2(id,user_id,brand_id,slot_at,state,items,claimed_at,lease_expires_at) VALUES({q(c)},{u},{b},clock_timestamp(),'claimed',{lit(json.dumps(items))}::jsonb,now(),now()+interval '10 minutes');")
        return c

    def context(self,c):
        with self.connection(fixture.DAILY) as d:
            result=d.query(rpc('generation_context_v2',q(c)))
            return json.loads(result) if result else None

    def m5_context(self,o):
        self.generation_setup(o)
        self.save(o)
        base=self.user; original=self.brand
        # Create historical receipts and runs from an actual stored run. Keep
        # exact owner, provider, consent and FK; new synthetic UUIDs and time.
        # At 14 days we use +/-1 second to avoid race with clock_timestamp.
        u=q(self.user); b=lit(self.brand)
        for index,delta in enumerate(['1 minute','2 minutes','3 minutes','4 minutes','5 minutes','6 minutes','7 minutes','8 minutes','9 minutes','10 minutes','11 minutes','13 days 23 hours 59 minutes 50 seconds','14 days 1 second','-1 hour']):
            receipt=uid(); body=f'history {index}'
            o.query(f"""INSERT INTO postona_ai.generation_receipts_v2 SELECT * FROM jsonb_populate_record(NULL::postona_ai.generation_receipts_v2,(SELECT to_jsonb(r)||jsonb_build_object('id',{q(receipt)},'generation_run_id',gen_random_uuid(),'slot_at',clock_timestamp()-interval '{delta}') FROM postona_ai.generation_receipts_v2 r WHERE user_id={u} ORDER BY slot_at DESC LIMIT 1));
            INSERT INTO postona_ai.runs_v2 SELECT * FROM jsonb_populate_record(NULL::postona_ai.runs_v2,(SELECT to_jsonb(r)||jsonb_build_object('id',gen_random_uuid(),'receipt_id',{q(receipt)},'reservation_id',gen_random_uuid(),'body',{lit(body)},'body_sha256',encode(sha256(convert_to({lit(body)},'UTF8')),'hex')) FROM postona_ai.runs_v2 r WHERE user_id={u} AND provider='x' LIMIT 1));""")
        # Separate provider boundary: only Threads history seeded around 14d.
        for label,delta in [('inside','13 days 23 hours 59 minutes 50 seconds'),('outside','14 days 1 second')]:
            receipt=uid();o.query(f"""INSERT INTO postona_ai.generation_receipts_v2 SELECT * FROM jsonb_populate_record(NULL::postona_ai.generation_receipts_v2,(SELECT to_jsonb(r)||jsonb_build_object('id',{q(receipt)},'generation_run_id',gen_random_uuid(),'slot_at',clock_timestamp()-interval '{delta}') FROM postona_ai.generation_receipts_v2 r WHERE user_id={u} LIMIT 1));
            INSERT INTO postona_ai.runs_v2 SELECT * FROM jsonb_populate_record(NULL::postona_ai.runs_v2,(SELECT to_jsonb(r)||jsonb_build_object('id',gen_random_uuid(),'receipt_id',{q(receipt)},'reservation_id',gen_random_uuid(),'body',{lit(label)},'body_sha256',encode(sha256(convert_to({lit(label)},'UTF8')),'hex')) FROM postona_ai.runs_v2 r WHERE user_id={u} AND provider='threads' LIMIT 1));""")
        c=self.context_claim(o); expected={'x':['synthetic M2 test']+[f'history {i}' for i in range(9)],'threads':['synthetic M2 test','inside']}
        eq(self.context(c),expected,'history exact body lists 10 / 14d / future excluded')
        c_other=self.context_claim(o,[{'provider':'x','skip':'STOPPED'},{'provider':'threads'}]);eq(self.context(c_other),{'threads':expected['threads']},'skipped provider excluded')
        eq(self.context(uid()),None,'unknown random claim')
        with self.connection(fixture.PERSON) as p:
            # Privilege assertion through catalog observer below, not a leaked claim.
            eq(o.query("SELECT has_function_privilege('authenticated','postona_ai.generation_context_v2(uuid)','EXECUTE');"),'f','person cannot read context')
            eq(code(p.query(rpc('stop_v2',b,"'all'",'true'))),'ok','post-claim STOP')
        # §31 only active valid claim and active service gate; STOP after
        # claim is rechecked by 14 reserve/mark, not a new claim authority.
        eq(self.context(c),expected,'post-claim STOP still returns own history per 31')
        print('STOP after claim: context present; 14 must refuse paid reserve/mark',flush=True)
        o.query(f"UPDATE postona_ai.generation_claims_v2 SET claimed_at=now()-interval '11 min',lease_expires_at=now()-interval '1 min' WHERE id={q(c)};")
        eq(self.context(c),None,'expired claim')
        # Save a real new claim for a second user, no first-user history.
        self.generation_setup(o)
        new=self.user;other=self.context_claim(o)
        eq(self.context(other),{'x':[],'threads':[]},'other person history isolation')
        eq(self.context(c_other),{'threads':expected['threads']},'known claim capability scoped to original owner')
        # Separate saved claim with real generation entry and save.
        # Global claim batch may include first user but first is stopped.
        with self.connection(fixture.DAILY) as d:
            cs=json.loads(d.query(self.claims_sql()));eq(len(cs),1,'fresh eligible claim')
            cid=cs[0]['claimId'];eq(code(d.query(rpc('generation_save_v2',q(cid),lit(json.dumps([{'provider':'x','body':'new X'},{'provider':'threads','body':'new Threads'}]))+'::jsonb'))),'ok','save actual claim')
        eq(self.context(cid),None,'saved claim unavailable')

    def m5_context_service_instance(self,o):
        self.generation_setup(o); self.save(o)
        u=q(self.user)
        # Retain old rows for a legacy-corruption fixture; genuine service-end
        # operations must normally remove all of them.
        tables=('controls_v2','plans_v2','settings_v2','consents_v2','generation_receipts_v2','runs_v2')
        data={t:json.loads(o.query(f"SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM postona_ai.{t} r WHERE user_id={u};")) for t in tables}
        c=self.context_claim(o); assert self.context(c)['x']
        self.begin_delete(o);eq(self.context(c),None,'deleting service cannot read history')
        self.cleanup_providers(o);eq(self.erase()['code'],'ok','service end erase');eq(self.finish_service()['status'],'ended','service ended');eq(self.context(c),None,'old claim erased')
        self.rejoin(o)
        for table in tables:
            if data[table]:o.query(f"INSERT INTO postona_ai.{table} SELECT * FROM jsonb_populate_recordset(NULL::postona_ai.{table},{lit(json.dumps(data[table]))}::jsonb);")
        other=self.context_claim(o);eq(self.context(other),{'x':[],'threads':[]},'previous service-instance history excluded')

    def m5_daily_acl(self,o):
        # Every non-system callable routine, including PUBLIC grants and
        # effective inherited privileges. Only application schemas matter;
        # built-in pg_catalog functions cannot enumerate claim rows.
        role='postona_ai_daily_runner'
        rows=json.loads(o.query(f"""SELECT coalesce(jsonb_agg(jsonb_build_object('schema',n.nspname,'function',p.proname,'signature',oidvectortypes(p.proargtypes),'result',pg_get_function_result(p.oid)) ORDER BY n.nspname,p.proname,oidvectortypes(p.proargtypes)),'[]') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_temp%' AND has_schema_privilege('{role}',n.oid,'USAGE') AND has_function_privilege('{role}',p.oid,'EXECUTE');"""))
        print('daily callable application functions:',json.dumps(rows,ensure_ascii=False),flush=True)
        expected={'slot_times_v2','generation_claim_v2','generation_save_v2','generation_fail_v2','generation_sweep_v2','generation_context_v2','generate_save_v2','generate_save_retry_v2'}
        if o.query("SELECT to_regprocedure('postona_ai.generation_ai_reserve_v2(uuid,integer,text,numeric)') IS NOT NULL;")=='t':
            expected.update({'generation_ai_reserve_v2','generation_ai_mark_sent_v2','generation_ai_settle_v2','generation_ai_release_v2'})
        if o.query("SELECT to_regprocedure('postona_ai.generation_ledger_recover_v2(integer)') IS NOT NULL;")=='t':
            expected.add('generation_ledger_recover_v2')
        actual={r['function'] for r in rows if r['schema']=='postona_ai'}
        eq(actual,expected,'exact daily runner v2 functions')
        # No relation privileges anywhere in v2 / ledger / calls. No use of
        # arbitrary claim table or results from any other app RPC.
        eq(o.query(f"SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('postona_ai','ai_ledger','ai_calls') AND c.relkind IN ('r','p','v','m','f') AND (has_table_privilege('{role}',c.oid,'SELECT') OR has_any_column_privilege('{role}',c.oid,'SELECT'));"),'0','daily cannot read any privileged table')
        eq(o.query(f"SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND (p.proname LIKE 'ai_ledger_%' OR p.proname LIKE 'ai_calls_%') AND has_function_privilege('{role}',p.oid,'EXECUTE');"),'0','direct ledger calls forbidden')
        assert not [r for r in rows if r['schema']!='postona_ai' and ('claim' in r['function'] or 'generation' in r['function'])],rows
        self.generation_setup(o)
        with self.connection(fixture.DAILY) as d:
            res=json.loads(d.query(self.claims_sql()));eq(len(res),1,'claim returns one')
        eq(set(res[0]),{'claimId','slotAt','items'},'only designated claim return')
        c=res[0]['claimId']
        with self.connection(fixture.DAILY) as d:
            value=json.loads(d.query(rpc('generation_context_v2',q(c))));eq(value,{'x':[],'threads':[]},'context cannot enumerate IDs')
            answer=json.loads(d.query(rpc('generation_save_v2',q(c),lit('[{"provider":"x","body":"X synthetic"},{"provider":"threads","body":"Threads synthetic"}]')+'::jsonb')))
        assert answer['code']=='ok' and c not in json.dumps(answer),'save result does not disclose claim ID'
        # Legacy entry returns receipt/run/reservation IDs and accepts explicit
        # user/brand/slot, never a generated claim ID. Fail if those gateways
        # expose claim references or directly query the claims table.
        for name in ('generate_save_v2','generate_save_retry_v2','generation_fail_v2','generation_sweep_v2','slot_times_v2','generation_context_v2'):
            definition=o.query(f"SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='postona_ai' AND p.proname={lit(name)};")
            assert "'claimId'" not in definition,(name,'claims output key')
        print('other callable functions inspected for claim ID projection',flush=True)

    def m5_ledger_base(self,o):
        """Actual shared ledger prerequisite smoke, no 14 adapter implied."""
        import hashlib
        user=uid()
        owners=json.loads(o.query("SELECT jsonb_object_agg(nspname,nspowner::regrole::text) FROM pg_namespace WHERE nspname IN ('ai_calls','ai_ledger');"))
        eq(owners,{'ai_calls':fixture.WORLD_OWNER,'ai_ledger':fixture.WORLD_OWNER},'ledger same world owner')
        eq(o.query("SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND (p.proname LIKE 'ai_ledger_%' OR p.proname LIKE 'ai_calls_%') AND p.proowner<> 'kb_postona_rb41_owner'::regrole;"),'0','RPC same world owner')
        req='postona-auto:'+hashlib.sha256(('postona-autopilot-generation:'+uid()).encode()).hexdigest()
        args={'request_id':req,'attempt':1,'provider':'openai','model':'gpt-6-luna','application':'postona','feature':'post_generation','logical_role':'postona.post.generate','subject_kind':'user','user_id':user,'amount_usd':0.01}
        def call(db,name,args):return json.loads(db.query(f"SELECT public.{name}({lit(json.dumps(args))}::jsonb);"))
        with self.connection(fixture.SERVICE) as s:
            eq(call(s,'ai_ledger_reserve',args)['reason'],'NO_MATCHING_POLICY','budget absent denies')
        o.query("INSERT INTO ai_ledger.budget_policies(policy_key,scope_application,scope_feature,scope_subject_kind,per_user,period,max_estimated_usd,max_calls) VALUES('h3-m5-fixture','postona','post_generation','user',true,'day',1,10);")
        with self.connection(fixture.SERVICE) as s:
            r=call(s,'ai_ledger_reserve',args);eq(r['allowed'],True,'real ledger reserves');id=r['reservation_id']
            eq(call(s,'ai_ledger_reserve',args)['reservation_id'],id,'reserve replay same id')
        with self.connection(fixture.SERVICE) as a,self.connection(fixture.SERVICE) as b:
            a.query('BEGIN;');eq(call(a,'ai_ledger_mark_sent',{'reservation_id':id})['may_send'],True,'first send permit')
            b.send(f"SELECT public.ai_ledger_mark_sent(jsonb_build_object('reservation_id',{lit(id)}));")
            a.commit_without_response();eq(json.loads(b.receive())['may_send'],False,'lost permit cannot resend')
        result={'reservation_id':id,'outcome':'failed','cost_basis':'measured','estimated_cost_usd':0,'input_tokens':0,'output_tokens':0,'http_status':429,'price_catalog_version':'h3-synthetic'}
        with self.connection(fixture.SERVICE) as s:
            eq(call(s,'ai_ledger_settle',result)['status'],'settled','real settlement')
            eq(call(s,'ai_ledger_settle',result)['duplicate'],True,'settlement replay')
            eq(call(s,'ai_ledger_erase_user',{'user_id':user})['erased'],True,'actual erasure')
        eq(o.query(f"SELECT count(*) FROM ai_ledger.reservations WHERE user_id={q(user)};"),'0','original ledger subject removed')
        eq(o.query(f"SELECT count(*) FROM ai_ledger.usage_events WHERE user_id={q(user)};"),'0','original ledger usage subject removed')
        eq(o.query(f"SELECT count(*) FROM ai_ledger.usage_events WHERE request_id={lit(req)};"),'1','pseudonymised billing evidence remains')
        # Repeat daily-runner enumeration with actual ledger now present.
        self.m5_daily_acl(o)

    def m5_evidence_access(self,o):
        # SQL 17 adds the Threads count; 18 adds a manual evidence trigger.
        # Rollback DO blocks are transient, not callable routines.
        roles=('anon','authenticated','authenticator','service_role','postona_resv_api','postona_ai_daily_runner','postona_resv_worker','postona_x_refresh_runner')
        names=','.join(lit(r) for r in roles)
        self.evidence_acl(o)
        eq(o.query(f"SELECT count(*) FROM pg_roles r WHERE r.rolname IN ({names}) AND has_function_privilege(r.oid,'public.social_mobile_account_deletion_subject(uuid)','EXECUTE');"),'0','runtime cannot compute evidence subject via RPC')
        # PostgreSQL SQL-body string references are not always tracked in
        # pg_depend. Combine catalog dependency and normalized definition
        # search and include functions in every non-system schema.
        functions=json.loads(o.query("""SELECT coalesce(jsonb_agg(jsonb_build_object('schema',n.nspname,'name',p.proname,'args',oidvectortypes(p.proargtypes),'returns',pg_get_function_result(p.oid),'owner',p.proowner::regrole::text) ORDER BY n.nspname,p.proname),'[]')
          FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
          WHERE p.prokind IN ('f','p') AND n.nspname NOT IN ('pg_catalog','information_schema')
          AND (lower(pg_get_functiondef(p.oid)) LIKE '%unconfirmed_posts_v2%' OR EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.refclassid='pg_class'::regclass AND d.refobjid='postona_ai.unconfirmed_posts_v2'::regclass));"""))
        expected={('postona_ai','unconfirmed_keep_v2','', 'trigger'),('postona_ai','unconfirmed_purge_v2','integer','integer'),('public','postona_ai_service_end_erase','uuid','jsonb')}
        expected.update({
            ('public','postona_ai_unconfirmed_threads_v2','uuid','integer'),
            ('postona_ai','unconfirmed_manual_keep_v2','','trigger'),
        })
        print('evidence function inventory:',json.dumps(functions),flush=True)
        try:
            eq({(r['schema'],r['name'],r['args'],r['returns']) for r in functions},expected,'only approved evidence access routines')
        finally:
            # Clean up only the exact H3 N49 test object after inventory;
            # the oracle observes it first. Original candidate has no such object.
            if any(r['name']=='h3_mutant_read_evidence' and r['schema']=='postona_ai' for r in functions):
                assert json.loads((self.product_root/'MUTATION.json').read_text())['mutation']=='N49_evidence_reader','unexpected synthetic mutation identity'
                with self.connection(fixture.WORLD_OWNER) as owner:
                    owner.query('DROP FUNCTION postona_ai.h3_mutant_read_evidence();')
        eq({r['owner'] for r in functions},{fixture.WORLD_OWNER},'evidence routines owner')
        eq(o.query(f"SELECT count(*) FROM pg_roles r WHERE r.rolname IN ({names}) AND has_function_privilege(r.oid,'postona_ai.unconfirmed_keep_v2()','EXECUTE');"),'0','trigger cannot be invoked')
        eq(o.query(f"SELECT string_agg(r.rolname,',' ORDER BY r.rolname) FROM pg_roles r WHERE r.rolname IN ({names}) AND has_function_privilege(r.oid,'postona_ai.unconfirmed_purge_v2(integer)','EXECUTE');"),'postona_resv_worker','purge count only worker')
        eq(o.query(f"SELECT string_agg(r.rolname,',' ORDER BY r.rolname) FROM pg_roles r WHERE r.rolname IN ({names}) AND has_function_privilege(r.oid,'public.postona_ai_service_end_erase(uuid)','EXECUTE');"),'service_role','erase counts only service')
        eq(o.query(f"SELECT count(*) FROM pg_roles r WHERE r.rolname IN ({names}) AND has_function_privilege(r.oid,'postona_ai.unconfirmed_manual_keep_v2()','EXECUTE');"),'0','manual evidence trigger cannot be invoked')
        eq(o.query(f"SELECT string_agg(r.rolname,',' ORDER BY r.rolname) FROM pg_roles r WHERE r.rolname IN ({names}) AND has_function_privilege(r.oid,'public.postona_ai_unconfirmed_threads_v2(uuid)','EXECUTE');"),'service_role','Threads evidence count only service')
        # Confirm the count-only result contract via actual calls with a
        # generated synthetic evidence row; existing M3a tests validate all
        # erase outcome keys. A non-expired row must not be returned by purge.
        self.setup(o,'evidence access result')
        self.save(o);eq(self.start('x'),'ok','start');eq(self.credential('x')['code'],'ok','credential');self.complete('x','uncertain')
        rid=self.item('x')['reservationId'];o.query(f"DELETE FROM postona_x_resv.reservations WHERE id={q(rid)};")
        evidence=self.evidence(o,rid);eq(len(evidence),1,'synthetic evidence stored')
        subject=evidence[0]['subject_sha256']
        with self.connection(fixture.WORKER) as w:eq(w.query('SELECT postona_ai.unconfirmed_purge_v2(100);'),'0','purge only returns integer count')
        self.begin_delete(o);self.cleanup_providers(o)
        result=self.erase();eq(result['code'],'ok','actual erase')
        assert isinstance(result['unknown'],dict) and all(isinstance(v,int) for v in result['unknown'].values()),result
        assert rid not in json.dumps(result) and subject not in json.dumps(result),'erase does not return evidence content/hash'
        eq(self.finish_service()['status'],'ended','erase service completed')

    def m5_strict_probe(self,o,mode):
        self.generation_setup(o)
        with self.connection(fixture.PERSON) as person:
            for provider in ('x','threads'):
                current=json.loads(o.query(f"SELECT jsonb_build_object('version',settings_version,'frequency',frequency,'posting_window',posting_window) FROM postona_ai.settings_v2 WHERE user_id={q(self.user)} AND provider={lit(provider)};"))
                settings={'theme':'synthetic-private-theme-marker','tone':'plain','frequency':current['frequency'],'posting_window':current['posting_window']}
                eq(code(person.query(rpc('update_settings_with_consent_v2',lit(self.brand),lit(provider),lit(json.dumps(settings))+'::jsonb',str(current['version'])+'::bigint',lit(fixture.TERMS)))),'ok','private marker actually included in synthetic claim')
        # Preserve real scheduling and consent. The probe's assertions use a
        # genuine claim ID in each failure case and no claim for the path.
        o.query("INSERT INTO ai_ledger.budget_policies(policy_key,scope_provider,scope_application,scope_feature,scope_logical_role,scope_subject_kind,per_user,period,max_estimated_usd,max_usd_per_call,max_calls) VALUES('postona.autopilot.user.day','openai','postona','autopilot_generation','postona.autopilot.generate','user',true,'day',100,1,100),('postona.autopilot.all.day','openai','postona','autopilot_generation','postona.autopilot.generate','user',false,'day',100,1,100) ON CONFLICT DO NOTHING;")
        who={'user':self.user,'brand':self.brand}
        if mode!='path':
            with self.connection(fixture.DAILY) as d:
                rows=json.loads(d.query(self.claims_sql()));eq(len(rows),1,'one claim for TS probe')
                who['claim']=rows[0]
        path=self.product_root.parent.parent/'h3_m5_strict_probe.ts'
        path.write_bytes((Path(__file__).parent/'m5_strict_probe.ts').read_bytes())
        command=['/opt/homebrew/bin/deno','run','--cached-only','--no-config','--no-lock','--node-modules-dir=none','--no-prompt',f'--allow-net=unix:{self.socket}/.s.PGSQL.{self.port}',f'--allow-read={self.socket}',f'--allow-write={self.socket}/.s.PGSQL.{self.port}',str(path),str(self.socket),str(self.port),json.dumps(who),mode]
        subprocess.run(command,check=True,timeout=90,env=deno_env())

    def m5_path(self,o):self.m5_strict_probe(o,'path')
    def m5_lost_reserve(self,o):self.m5_strict_probe(o,'lost_reserve')
    def m5_lost_mark(self,o):self.m5_strict_probe(o,'lost_mark')
    def m5_lost_settle(self,o):self.m5_strict_probe(o,'lost_settle')
    def m5_abort_reserve(self,o):self.m5_strict_probe(o,'abort_reserve')
    def m5_abort_mark(self,o):self.m5_strict_probe(o,'abort_mark')
    def m5_abort_transport(self,o):self.m5_strict_probe(o,'abort_transport')
    def m5_provider_error(self,o):self.m5_strict_probe(o,'provider_error')

    def m4_pending_handle(self,o):
        self.generation_setup(o)
        # Verify both providers and keep identity and credential readiness
        # intact. The fixture changes only handle text on synthetic accounts.
        for provider,account in [('x',self.x_account),('threads',self.threads_account)]:
            self.mutate_fixture(f"UPDATE public.social_accounts SET handle='pending' WHERE id={lit(account)};")
            eq(self.provider(provider)['accountHandle'],None,provider+' pending suppressed')
            name='synthetic_'+provider
            self.mutate_fixture(f"UPDATE public.social_accounts SET handle={lit(name)} WHERE id={lit(account)};")
            eq(self.provider(provider)['accountHandle'],name,provider+' real handle preserved')
