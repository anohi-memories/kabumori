"""Design 35 §3.7 independent future 14 tests. No adapter is fabricated.

Run only on a pinned tree with reviewed 14 and --ledger. Public permit field is maySend. Assertions on real ledger contents are independent.
"""
import hashlib
import json
from acl import lit
from run import eq,uid,code,rpc
from runtime import q
import fixture
from session import wait_for_lock

class LedgerCases:
    def ledger14_claim(self,o,with_policy=True):
        assert o.query("SELECT to_regprocedure('postona_ai.generation_ai_reserve_v2(uuid,integer,text,numeric)') IS NOT NULL;")=='t','NOT_RUN_14: approved migration is required'
        self.generation_setup(o)
        with self.connection(fixture.DAILY) as d:
            rows=json.loads(d.query(self.claims_sql())); eq(len(rows),1,'claim')
        c=rows[0]['claimId']; key='postona-auto:'+hashlib.sha256(('postona-autopilot-generation:'+c).encode()).hexdigest()
        if with_policy:
            o.query("INSERT INTO ai_ledger.budget_policies(policy_key,scope_provider,scope_application,scope_feature,scope_logical_role,scope_subject_kind,per_user,period,max_estimated_usd,max_usd_per_call,max_calls) VALUES('postona.autopilot.user.day','openai','postona','autopilot_generation','postona.autopilot.generate','user',true,'day',100,1,100),('postona.autopilot.all.day','openai','postona','autopilot_generation','postona.autopilot.generate','user',false,'day',100,1,100) ON CONFLICT DO NOTHING;")
        return c,key

    def ledger14_call(self,db,operation,claim,attempt=1,*extra):
        return json.loads(db.query(rpc('generation_ai_'+operation+'_v2',q(claim),str(attempt),*extra)))

    def ledger14_reserve(self,db,c,attempt=1):
        return self.ledger14_call(db,'reserve',c,attempt,"'gpt-6-luna'",'0.01::numeric')

    def ledger14_count(self,o,key,where='true'):
        return int(o.query(f"SELECT count(*) FROM ai_ledger.reservations WHERE request_id={lit(key)} AND ({where});"))

    def ledger14_assert_attribution(self,o,key):
        eq(self.ledger14_count(o,key,f"user_id={q(self.user)} AND brand_id IS NULL AND subject_kind='user' AND provider='openai' AND application='postona' AND feature='autopilot_generation' AND logical_role='postona.autopilot.generate' AND attempt=1"),1,'claim-derived exact attribution')

    def ledger14_outcome(self,db,c,status,attempt=1):
        payload={'outcome':'failed' if status else 'unknown','cost_basis':'measured' if status else 'upper_bound','estimated_cost_usd':0 if status else 0.01,'http_status':status,'price_catalog_version':'h3-fixture'}
        if status:payload.update(input_tokens=0,output_tokens=0)
        result=self.ledger14_call(db,'settle',c,attempt,lit(json.dumps(payload))+'::jsonb')
        eq(result['code'],'ok','settle after service end' if getattr(self,'ended_fixture',False) else 'settle real ledger')
        return result

    def ledger14_no_budget(self,o):
        c,key=self.ledger14_claim(o,False)
        with self.connection(fixture.DAILY) as d:
            answer=self.ledger14_reserve(d,c)
        eq(self.ledger14_count(o,key),0,'no budget no ledger row')
        eq(answer['code'],'NO_MATCHING_POLICY','budget denial')

    def ledger14_direct_denial(self,o):
        c,key=self.ledger14_claim(o)
        try:
            for function in ('ai_ledger_reserve','ai_ledger_mark_sent','ai_ledger_settle','ai_ledger_release','ai_ledger_erase_user','ai_calls_claim'):
                eq(o.query(f"SELECT has_function_privilege('postona_ai_daily_runner','public.{function}(jsonb)','EXECUTE');"),'f','daily cannot directly call '+function)
        finally:
            # Only the exact test mutation's extra grant is removed after
            # observing it, so rollback can check the unmodified shared ledger.
            manifest=self.product_root/'MUTATION.json'
            if manifest.exists() and json.loads(manifest.read_text())['mutation']=='M5-L4':
                with self.connection(fixture.WORLD_OWNER) as owner:
                    owner.query('REVOKE EXECUTE ON FUNCTION public.ai_ledger_reserve(jsonb) FROM postona_ai_daily_runner;')
        eq(o.query("SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('ai_ledger','ai_calls') AND c.relkind IN ('r','v','p') AND (has_table_privilege('postona_ai_daily_runner',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_any_column_privilege('postona_ai_daily_runner',c.oid,'SELECT,INSERT,UPDATE'));"),'0','no direct ledger read/write')
        with self.connection(fixture.DAILY) as d:
            assert self.ledger14_reserve(d,uid())['code']!='ok'
        eq(self.ledger14_count(o,key),0,'unknown claim no hold')

    def ledger14_concurrent(self,o):
        c,key=self.ledger14_claim(o)
        with self.connection(fixture.DAILY) as a,self.connection(fixture.DAILY) as b:
            eq(self.ledger14_reserve(a,c)['code'],'ok','first reserve')
            eq(self.ledger14_reserve(b,c)['code'],'ok','idempotent reserve')
            eq(self.ledger14_count(o,key),1,'single durable hold')
            self.ledger14_assert_attribution(o,key)
            a.query('BEGIN;'); first=self.ledger14_call(a,'mark_sent',c);eq(first.get('maySend'),True,'first permit')
            b.send(rpc('generation_ai_mark_sent_v2',q(c),'1'));wait_for_lock(o,b,a);a.commit_without_response()
            eq(json.loads(b.receive()).get('maySend',False),False,'second permit blocked after lost first result')
            eq(self.ledger14_count(o,key,"status='sent'"),1,'one sent attempt')
            self.ledger14_call(b,'release',c)
            eq(self.ledger14_count(o,key,"status='sent'"),1,'cannot release sent')
            self.ledger14_outcome(b,c,500)

    def ledger14_fence(self,o,mutation):
        c,key=self.ledger14_claim(o)
        with self.connection(fixture.DAILY) as d:eq(self.ledger14_reserve(d,c)['code'],'ok','hold before fence')
        with self.connection(fixture.PERSON) as p:
            if mutation=='stop':eq(code(p.query(rpc('stop_v2',lit(self.brand),"'all'",'true'))),'ok','stop')
            elif mutation=='consent':
                for provider in ('x','threads'):
                    o.query(f"UPDATE postona_ai.consents_v2 SET revoked_at=clock_timestamp(),revoke_reason='user_revoked' WHERE user_id={q(self.user)} AND provider={lit(provider)} AND revoked_at IS NULL;")
            elif mutation=='settings':
                for provider in ('x','threads'):
                    rev=o.query(f"SELECT settings_version FROM postona_ai.settings_v2 WHERE user_id={q(self.user)} AND provider={lit(provider)};")
                    eq(code(p.query(rpc('update_settings_with_consent_v2',lit(self.brand),lit(provider),lit('{"theme":"new fixture","tone":"plain"}')+'::jsonb',rev+'::bigint',lit(fixture.TERMS)))),'ok','new setting')
            elif mutation=='service':self.begin_delete(o)
            elif mutation=='expiry':o.query(f"UPDATE postona_ai.generation_claims_v2 SET claimed_at=now()-interval '9 minutes 30 seconds',lease_expires_at=now()+interval '30 seconds' WHERE id={q(c)};")
            else:raise ValueError(mutation)
        with self.connection(fixture.DAILY) as d:
            denied=self.ledger14_call(d,'mark_sent',c);eq(denied.get('maySend',False),False,'mark_sent must recheck '+mutation)
            eq(self.ledger14_count(o,key,"status='sent'"),0,'no send after '+mutation)
            self.ledger14_call(d,'release',c)
            assert self.ledger14_reserve(d,c)['code']!='ok','reserve recheck must reject '+mutation

    def ledger14_stop(self,o):self.ledger14_fence(o,'stop')
    def ledger14_consent(self,o):self.ledger14_fence(o,'consent')
    def ledger14_settings(self,o):self.ledger14_fence(o,'settings')
    def ledger14_service(self,o):self.ledger14_fence(o,'service')
    def ledger14_expiry(self,o):self.ledger14_fence(o,'expiry')

    def ledger14_retry(self,o,status):
        c,key=self.ledger14_claim(o)
        with self.connection(fixture.DAILY) as d:
            eq(self.ledger14_reserve(d,c)['code'],'ok','first hold')
            assert self.ledger14_reserve(d,c,2)['code']!='ok','attempt2 before settlement must refuse'
            eq(self.ledger14_call(d,'mark_sent',c).get('maySend'),True,'send permit')
            self.ledger14_outcome(d,c,status)
            second=self.ledger14_reserve(d,c,2)
            eq(second['code']=='ok',status==429,'only settled HTTP429 permits attempt2')
            eq(self.ledger14_count(o,key,'attempt=2'),int(status==429),'second hold count')
            assert self.ledger14_reserve(d,c,3)['code']!='ok','third attempt forbidden'
            if status==429:self.ledger14_call(d,'release',c,2)

    def ledger14_429(self,o):self.ledger14_retry(o,429)
    def ledger14_500(self,o):self.ledger14_retry(o,500)
    def ledger14_timeout(self,o):self.ledger14_retry(o,None)

    def ledger14_end_settle(self,o):
        c,key=self.ledger14_claim(o)
        with self.connection(fixture.DAILY) as d:
            eq(self.ledger14_reserve(d,c)['code'],'ok','hold');eq(self.ledger14_call(d,'mark_sent',c).get('maySend'),True,'sent')
        self.begin_delete(o);self.cleanup_providers(o)
        # As specified, settlement cannot depend on still having claim rows.
        eq(self.erase()['code'],'ok','erase service rows');eq(self.finish_service()['status'],'ended','ended')
        eq(self.claim_count(o),0,'claim no longer exists')
        self.ended_fixture=True
        with self.connection(fixture.DAILY) as d:self.ledger14_outcome(d,c,500)
        eq(self.ledger14_count(o,key,"status='settled'"),1,'settle after service end')
        with self.connection(fixture.SERVICE) as s:
            eq(json.loads(s.query(f"SELECT public.ai_calls_forget_user(jsonb_build_object('user_id',{q(self.user)}));"))['forgotten'],True,'forget call store')
            eq(json.loads(s.query(f"SELECT public.ai_ledger_erase_user(jsonb_build_object('user_id',{q(self.user)}));"))['erased'],True,'erase ledger identity')
        eq(self.ledger14_count(o,key,f'user_id={q(self.user)}'),0,'no original user in ledger')

    def ledger14_erasure_race(self,o):
        c,key=self.ledger14_claim(o)
        user=self.user
        def erase_sql():return f"SELECT public.ai_ledger_erase_user(jsonb_build_object('user_id',{q(user)}));"
        with self.connection(fixture.DAILY) as d,self.connection(fixture.SERVICE) as e:
            d.query('BEGIN;');eq(self.ledger14_reserve(d,c)['code'],'ok','reserve holds user shared lock')
            e.send(erase_sql());wait_for_lock(o,e,d);d.query('COMMIT;')
            eq(json.loads(e.receive())['reason'],'LEDGER_IN_FLIGHT','erase waits then refuses live hold')
            eq(self.ledger14_call(d,'release',c)['released'],True,'release unsent')
        # End the service through actual lifecycle calls. With the same user
        # erasure lock held, an old claim cannot recreate a ledger reservation.
        self.begin_delete(o);self.cleanup_providers(o);eq(self.erase()['code'],'ok','erase service rows');eq(self.finish_service()['status'],'ended','ended')
        with self.connection(fixture.SERVICE) as e,self.connection(fixture.DAILY) as d:
            e.query('BEGIN;');eq(json.loads(e.query(erase_sql()))['erased'],True,'erase after released hold')
            eq(self.ledger14_reserve(d,c)['code'],'CLAIM_NOT_ELIGIBLE','ended claim cannot reserve during erasure')
            e.query('COMMIT;')
        eq(self.ledger14_count(o,key,f'user_id={q(user)}'),0,'erasure leaves no original user')
        eq(self.ledger14_count(o,key),1,'no duplicate after erase')

    def ledger14_authority_access(self,o):
        names=('postona_ai_daily_runner','service_role','anon','authenticated','postona_resv_worker')
        for role in names:
            for signature in ('postona_ai.generation_ai_authorize_v2(uuid)','postona_ai.generation_ai_ledger_internal_v2(text,uuid,integer,uuid,timestamptz,text,numeric,jsonb)'):
                eq(o.query(f"SELECT has_function_privilege({lit(role)},{lit(signature)},'EXECUTE');"),'f',role+' cannot call internal authority')
        eq(o.query("SELECT has_function_privilege('postona_ai_g5_owner','postona_ai.generation_ai_ledger_internal_v2(text,uuid,integer,uuid,timestamptz,text,numeric,jsonb)','EXECUTE');"),'t','G5 only cross-owner bridge')
        self.m5_daily_acl(o)

    def ledger14_erasure_lock_timeout(self,o):
        c,key=self.ledger14_claim(o)
        # Hold exactly the same exclusive advisory key as erase_user, with
        # no ledger row written. A competing reserve must wait then BUSY.
        with self.connection(fixture.SERVICE) as e,self.connection(fixture.DAILY) as d:
            e.query(f"BEGIN; SELECT pg_advisory_xact_lock(hashtextextended('ai_calls:user:'||{q(self.user)}::text,0));")
            d.send(rpc('generation_ai_reserve_v2',q(c),'1',"'gpt-6-luna'",'0.01::numeric'))
            wait_for_lock(o,d,e)
            eq(code(d.receive()),'BUSY','erasure-first shared-lock timeout')
            eq(self.ledger14_count(o,key),0,'no hold while erase locked')
            e.query('ROLLBACK;')
            eq(self.ledger14_reserve(d,c)['code'],'ok','reserve can retry after unlock')
            eq(self.ledger14_call(d,'release',c)['released'],True,'release unsent')
