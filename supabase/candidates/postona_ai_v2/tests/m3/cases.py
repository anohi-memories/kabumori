"""Independent M3 design-v1.0 oracles. All identities are synthetic."""
import hashlib
import json
from pathlib import Path
import sys
import uuid

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[4]
sys.path[:0]=[str(ROOT/'supabase/candidates/postona_ai_v2/tests/concurrency'),
              str(ROOT/'tools/postona-pg17/concurrency')]
from m2f_cases import M2fTests
from run import eq, code, rpc, uid
from acl import lit
import fixture
from session import wait_for_lock

def q(value):
    return lit(value)+'::uuid'


from evidence import EvidenceCases


from runtime import RuntimeCases


from boundaries import BoundaryCases


from readers import ReaderCases


from m5_cases import M5Cases

from m5_ledger_cases import LedgerCases

from m6_maintenance import MaintenanceCases

from m6_threads_driver import ThreadsCases

from m6_x_regression import XRegression

class Cases(XRegression,ThreadsCases,MaintenanceCases,LedgerCases,M5Cases,ReaderCases,EvidenceCases,RuntimeCases,BoundaryCases,M2fTests):
    def seed_identity(self,owner):
        ids=super().seed_identity(owner)
        # Before X enrolment and credential fixture (no unrelated epoch change).
        with self.connection(fixture.PERSON) as person:
            eq(person.query("SELECT public.start_kabumori_service()->>'status';"),'active','Kabumori entitlement')
        return ids

    def prepare(self,o):
        self.setup(o,'independent M3')
        self.slot=o.query("SELECT date_trunc('minute',clock_timestamp())::text;")

    def counts(self,o):
        tables=json.loads(o.query("""SELECT coalesce(jsonb_agg(c.relname ORDER BY c.relname),'[]') FROM pg_class c
          JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
          WHERE n.nspname='postona_ai' AND c.relkind IN ('r','p') AND a.attname='user_id' AND a.attnum>0 AND NOT a.attisdropped;"""))
        assert tables, 'no user-scoped tables discovered'
        return {name:int(o.query(f'SELECT count(*) FROM postona_ai."{name}" WHERE user_id={q(self.user)};')) for name in tables}

    def snapshot(self,o):
        # Hash exact rows without outputting synthetic credential references.
        return {name:o.query(f"""SELECT md5(coalesce(string_agg(to_jsonb(t)::text,'|' ORDER BY to_jsonb(t)::text),'')) FROM postona_ai."{name}" t WHERE user_id={q(self.user)};""")
                for name in self.counts(o)}

    def begin_delete(self,o):
        with self.connection(fixture.SERVICE) as s:
            result=json.loads(s.query(f"SELECT public.begin_service_deletion({q(self.user)},'x_autopost');"))
            assert result['status'] in ('started','in_progress'),result
            self.operation=result['operation_id']
            claim=json.loads(s.query(f"SELECT public.claim_service_deletion({q(self.user)},'x_autopost',{q(self.operation)});"))
            self.lease=claim['lease']

    def erase(self):
        with self.connection(fixture.SERVICE) as s:
            return json.loads(s.query(f'SELECT public.postona_ai_service_end_erase({q(self.user)});'))

    def start(self,provider='x'):
        with self.connection(self.writer_role) as w:
            return code(w.query(self.start_sql(provider)))

    def credential(self,provider='x'):
        with self.connection(self.writer_role) as w:
            return json.loads(w.query(f"""SELECT jsonb_build_object('code',code,'null',access_token IS NULL)
              FROM postona_ai.{provider}_credential_for_ai_start_v2({self.reservation(provider)},{q(self.attempt[provider])});"""))

    def complete(self,provider='x',outcome='uncertain'):
        with self.connection(self.writer_role) as w:
            result=code(w.query(rpc('complete_v2',self.reservation(provider),q(self.attempt[provider]),
                lit(outcome), 'NULL' if outcome!='published' else "'123456'", "'PROVIDER_UNKNOWN'" if outcome=='uncertain' else 'NULL')))
        eq(result,'ok',provider+' complete')

    def sqlstate(self,o,statement):
        # Catch expected SQL errors in a subtransaction, no persistent change.
        text=lit(statement)
        return o.query(f"""CREATE OR REPLACE FUNCTION pg_temp.h3_error(p text) RETURNS text LANGUAGE plpgsql SECURITY INVOKER AS $$
          BEGIN EXECUTE p; RETURN 'unexpected_success'; EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE||':'||SQLERRM; END $$;
          SELECT pg_temp.h3_error({text});""")

    def cleanup_threads(self):
        with self.connection(fixture.WORLD_OWNER) as s:
            return json.loads(s.query(f'SELECT public.cleanup_threads_provider_footprint({q(self.user)});'))

    def cleanup_providers(self,o):
        # Real provider cleanup and G5 ownership RPCs. Remote revocation is
        # represented only by its existing synthetic checkpoint.
        result=self.cleanup_threads()
        eq(result['outcome'],'local_removed_remote_unverified','Threads cleanup')
        refs=json.loads(o.query(f"""SELECT jsonb_build_array(jsonb_build_object('id',id,
          'access_sha256',public.social_mobile_account_deletion_fingerprint(vault_access_token_secret_id),
          'refresh_sha256',public.social_mobile_account_deletion_fingerprint(vault_refresh_token_secret_id)))
          FROM public.social_accounts WHERE id={lit(self.x_account)};"""))
        with self.connection(fixture.SERVICE) as s:
            args=f"{q(self.user)},'x_autopost',{q(self.operation)},{q(self.lease)}"
            eq(json.loads(s.query(f"SELECT public.acknowledge_owned_remote_unverified({args},ARRAY['threads']);"))['status'],'recorded','ack simulated Threads local deletion')
            eq(json.loads(s.query(f"SELECT public.record_owned_service_deletion_provider_result({args},'threads','local_removed_remote_unverified');"))['status'],'recorded','Threads recorded')
            acquire=json.loads(s.query(f"SELECT public.social_mobile_account_deletion_acquire({q(self.user)},'social_only',false);"))
            eq(acquire['status'],'acquired','X acquired')
            lease=q(acquire['lease'])
            eq(json.loads(s.query(f"SELECT public.social_mobile_account_deletion_stop_x({q(self.user)},{lease});"))['status'],'stopped','X stopped')
            eq(json.loads(s.query(f"SELECT public.social_mobile_account_deletion_mark_x_revoked({q(self.user)},{lease},{lit(json.dumps(refs))}::jsonb);"))['status'],'x_revoked','simulated revoke checkpoint')
            eq(json.loads(s.query(f"SELECT public.social_mobile_account_deletion_stop_x({q(self.user)},{lease});"))['status'],'stopped','X prepurge stopped')
            eq(json.loads(s.query(f"SELECT public.social_mobile_account_deletion_purge({q(self.user)},{lease});"))['status'],'purged','X purged')
            eq(json.loads(s.query(f"SELECT public.social_mobile_account_deletion_finalize({q(self.user)},{lease});"))['status'],'completed','X finalize')
            eq(json.loads(s.query(f"SELECT public.record_owned_service_deletion_provider_result({args},'x','done');"))['status'],'recorded','X recorded')

    def finish_service(self):
        args=f"{q(self.user)},'x_autopost',{q(self.operation)},{q(self.lease)}"
        with self.connection(fixture.SERVICE) as s:
            return json.loads(s.query(f"SELECT public.finish_owned_service_deletion({args});"))

    def rejoin(self,o):
        version=o.query(f'SELECT lifecycle_version FROM public.common_accounts WHERE user_id={q(self.user)};')
        previous=o.query(f"SELECT activated_at FROM public.service_entitlements WHERE user_id={q(self.user)} AND service_key='x_autopost';")
        # A new physical connection and autocommit RPC establish a distinct
        # transaction from the service-end call. No clock adjustment.
        new_identity=str(int(uuid.UUID(self.user)) % 10**20)
        with self.connection(fixture.PERSON) as p:
            eq(json.loads(p.query(f"SELECT public.reactivate_x_autopost_service({version});"))['status'],'active','reactivate in separate transaction')
            state_hash=hashlib.sha256((self.user+'new-x').encode()).hexdigest()
            self.x_account=p.query(f"SELECT social_account_id FROM public.begin_social_mobile_x_oauth_connection({lit(state_hash)},'https://example.invalid/callback',now()+interval '10 minutes');")
            state=p.query(f"SELECT oauth_state_id FROM public.consume_social_mobile_x_oauth_state({lit(state_hash)});")
            # Only synthetic arguments; never return tokens from a real call.
            p.query(f"SELECT public.complete_social_mobile_x_oauth_connection({q(state)},{lit(new_identity)},'synthetic_restart','synthetic-restart-access-0001','synthetic-restart-refresh-0001');")
        with self.connection(fixture.WORLD_OWNER) as owner:
            owner.query(f"UPDATE public.social_accounts SET publish_enabled=true WHERE id={lit(self.x_account)};")
        eq(o.query(f"SELECT (activated_at>{lit(previous)}::timestamptz)::text FROM public.service_entitlements WHERE user_id={q(self.user)} AND service_key='x_autopost';"),'true','new activation is strictly later')
        eq(o.query(f"SELECT platform_user_id FROM public.social_accounts WHERE id={lit(self.x_account)};"),new_identity,'different X identity')

    def deletion_guards(self,o):
        self.setup(o,'M3a claimed delete guards')
        self.save(o)
        for provider in ('x','threads'):
            eq(self.start(provider),'ok',provider+' start')
            eq(self.credential(provider)['code'],'ok',provider+' credential')
            before=self.ledger(o,provider)
            table='postona_'+provider+'_resv.reservations'
            # Attempt exact synthetic deletion through a separate connection.
            eq(self.sqlstate(o,f'DELETE FROM {table} WHERE id={self.reservation(provider)}'),
               '55P03:POSTONA_POST_IN_FLIGHT',provider+' claimed delete refusal')
            eq(self.row(o,provider)['status'],'claimed',provider+' reservation survived')
            eq(self.ledger(o,provider),before,provider+' ledger unchanged')
        self.begin_delete(o)
        before=self.snapshot(o)
        eq(self.cleanup_threads().get('code'),'BUSY','existing Threads delete retry code')
        eq(self.erase()['code'],'POSTONA_POST_IN_FLIGHT','erase refuses active send')
        eq(self.snapshot(o),before,'erase refusal atomic')
        for provider in ('x','threads'):
            self.complete(provider,'published')
        eq(self.row(o,'threads')['status'],'published','completion after refused deletion preserved')

    def public_acl(self,o):
        eq(o.query("""SELECT count(*) FROM pg_proc p
          WHERE p.oid='public.postona_ai_service_end_erase(uuid)'::regprocedure
          AND p.proowner='kb_postona_rb41_owner'::regrole AND p.prosecdef
          AND p.proconfig @> ARRAY['search_path=""','lock_timeout=3s'];"""),'1','public erase owner and config')
        eq(o.query("""SELECT coalesce(string_agg(r.rolname,',' ORDER BY r.rolname),'')
          FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','authenticator','service_role','postona_resv_worker','postona_resv_api','postona_ai_daily_runner','postona_x_refresh_runner','postona_ai_g5_owner','postona_ai_g3_owner','postona_ai_g4_owner','postona_ai_stop_owner')
          AND has_function_privilege(r.oid,'public.postona_ai_service_end_erase(uuid)','EXECUTE');"""),'service_role','public RPC only service_role')
        eq(o.query("""SELECT count(*) FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
          WHERE p.oid='public.postona_ai_service_end_erase(uuid)'::regprocedure AND a.grantee<>p.proowner
           AND (a.grantee=0 OR a.is_grantable);"""),'0','no PUBLIC/grant option')
        self.evidence_acl(o)

    def erase_refusals(self,o):
        self.setup(o,'erase refusals')
        self.save(o)
        before=self.snapshot(o)
        eq(self.erase()['code'],'DELETION_NOT_IN_PROGRESS','no deletion authorization')
        eq(self.snapshot(o),before,'unauthorized erase atomic')
        self.begin_delete(o)
        before=self.snapshot(o)
        eq(self.erase()['code'],'POSTONA_RESERVATIONS_REMAIN','remaining planned reservation')
        eq(self.snapshot(o),before,'remaining reservation refusal atomic')

    def refresh_erase_refusal(self,o):
        # A live orphan refresh op after actual provider purge must make the
        # entire erase fail. The fixture models an already recorded operation
        # without reaching a transport. Then age just that synthetic op.
        self.prepare(o)
        self.save(o)
        self.begin_delete(o)
        self.cleanup_providers(o)
        op=uid()
        o.query(f"""INSERT INTO postona_ai.x_refresh_ops_v2(id,social_account_id,user_id,reason,lease_token,connection_epoch,verified_at,refresh_generation_before,started_at,outcome)
          VALUES({q(op)},{lit(self.x_account)},{q(self.user)},'person_request',gen_random_uuid(),2,clock_timestamp(),7,clock_timestamp(),'started');""")
        before=self.snapshot(o)
        eq(self.erase()['code'],'CREDENTIAL_REFRESH_IN_PROGRESS','live refresh refuses erase')
        eq(self.snapshot(o),before,'refresh refusal atomic')
        o.query(f"UPDATE postona_ai.x_refresh_ops_v2 SET started_at=clock_timestamp()-interval '11 minutes' WHERE id={q(op)};")
        eq(self.erase()['code'],'ok','expired orphan refresh resolves')
        eq(sum(self.counts(o).values()),0,'all user rows removed')
        eq(self.finish_service()['status'],'ended','end after expired op')

    def residual_erase_refusal(self,o):
        # A separate rollback-contained fixture uses a refusing table trigger.
        # This does not alter any product routine and only makes a known
        # fixture row resist deletion so the residual check can be observed.
        self.prepare(o)
        self.save(o)
        self.begin_delete(o)
        self.cleanup_providers(o)
        before=self.snapshot(o)
        with self.connection('postgres') as db:
            db.query('BEGIN;')
            db.query("""CREATE FUNCTION pg_temp.skip_delete() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN NULL; END;$$;
              CREATE TRIGGER h3_refuse_delete BEFORE DELETE ON postona_ai.plans_v2 FOR EACH ROW EXECUTE FUNCTION pg_temp.skip_delete();""")
            eq(json.loads(db.query(f'SELECT public.postona_ai_service_end_erase({q(self.user)});'))['code'],'POSTONA_AI_DATA_REMAINS','residual row refused')
            eq(self.snapshot(db),before,'all deletes rolled back')
            db.query('ROLLBACK;')
        eq(self.snapshot(o),before,'fixture and rows unchanged')
        eq(self.erase()['code'],'ok','retry after blocker removed')
        eq(self.finish_service()['status'],'ended','normal end')

    def erase_all(self,o):
        self.m6_setup(o,'service end with both refresh histories')
        self.slot=o.query("SELECT date_trunc('minute',clock_timestamp())::text;")
        self.age(o)
        with self.connection('postgres') as runner:
            runner.query('SET ROLE postona_threads_refresh_runner;')
            op=uid()
            lease=runner.query(f"SELECT code||':'||lease_token FROM postona_ai.threads_refresh_begin_v2({lit(self.threads_account)},{q(op)});").split(':')
            eq(lease[0],'ok','Threads refresh start')
            eq(runner.query(f"SELECT postona_ai.threads_refresh_release_v2({q(op)},{q(lease[1])},'THREADS_REFRESH_REJECTED');"),'not_rotated','Threads refresh release')
        self.save(o)
        # Fill refresh tables through existing production candidate entrypoints.
        o.query(f"""UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+interval '100 seconds',last_refreshed_at=clock_timestamp() WHERE social_account_id={lit(self.x_account)};
          INSERT INTO public.x_account_refresh_rollout(social_account_id,mode,reason_code) VALUES({lit(self.x_account)},'enabled','FIXTURE_LOCAL') ON CONFLICT(social_account_id) DO NOTHING;""")
        with self.connection(fixture.API) as a:
            eq(a.query(f'SELECT postona_ai.x_refresh_request_v2({lit(self.x_account)});'),'requested','refresh request')
        op=uid()
        with self.connection('postgres') as r:
            r.query('SET ROLE postona_x_refresh_runner;')
            begin=r.query(f"SELECT code||':'||lease_token FROM postona_ai.x_refresh_begin_v2({lit(self.x_account)},{q(op)});").split(':')
            eq(begin[0],'ok','refresh start')
            eq(r.query(f"SELECT postona_ai.x_refresh_release_v2({q(op)},{q(begin[1])},'not_rotated','X_REFRESH_RATE_LIMITED');"),'not_rotated','refresh release')
        o.query(f"UPDATE public.x_account_refresh_state_v2 SET access_expires_at=now()+interval '1 hour' WHERE social_account_id={lit(self.x_account)};")
        for provider in ('x','threads'):
            eq(self.start(provider),'ok',provider+' start')
            eq(self.credential(provider)['code'],'ok',provider+' credential')
            self.complete(provider)
        before=self.counts(o)
        assert all(n>0 for name,n in before.items() if name!='generation_claims_v2'),before
        self.begin_delete(o)
        self.cleanup_providers(o)
        # Refuse both old completion and account deletion while user rows remain.
        statement=f"SELECT public.finish_owned_service_deletion({q(self.user)},'x_autopost',{q(self.operation)},{q(self.lease)})"
        assert self.sqlstate(o,statement).endswith(':POSTONA_AI_DATA_REMAINS'),'finish must refuse leftovers'
        account_error=self.sqlstate(o,f'DELETE FROM auth.users WHERE id={q(self.user)}')
        assert account_error.endswith(':POSTONA_AI_DATA_REMAINS'),account_error
        erased=self.erase()
        eq(erased['code'],'ok','erase after provider cleanup')
        eq(erased.get('unknown'),{'x':1,'threads':1},'unknown evidence count')
        eq(self.counts(o),{name:0 for name in before},'catalog-driven all rows zero')
        eq(self.erase()['code'],'ok','erase replay')
        for provider in ('x','threads'):
            eq(len(self.evidence(o,self.item(provider)['reservationId'])),1,'service-end evidence retained')

        # Prototype intentionally lacks unknown accounting; this is tested separately.
        eq(self.finish_service()['status'],'ended','owned service end')
        self.rejoin(o)
        with self.connection(self.daily_role) as d:
            raw=code(d.query(self.save_sql(slot=o.query("SELECT date_trunc('minute',clock_timestamp())::text;"))))
        assert raw!='ok','old consent cannot save after proper erase'
        eq(self.start('x'),'RUN_NOT_FOUND','old run cannot start after erase')
        eq(self.credential('x'),{'code':'START_NOT_ACTIVE','null':True},'old attempt cannot issue after erase')
        # The evidence survives another enrollment and eventual Auth deletion.
        for provider in ('x','threads'):
            eq(len(self.evidence(o,self.item(provider)['reservationId'])),1,'evidence after restart')


    def account_evidence(self,o):
        self.prepare(o)
        self.save(o)
        for provider in ('x','threads'):
            eq(self.start(provider),'ok',provider+' start')
            eq(self.credential(provider)['code'],'ok',provider+' credential')
            self.complete(provider)
        self.begin_delete(o)
        self.cleanup_providers(o)
        eq(self.erase()['code'],'ok','erase after providers')
        eq(self.finish_service()['status'],'ended','service ended')
        # An auth.users delete is a synthetic local model of account removal.
        o.query(f'DELETE FROM auth.users WHERE id={q(self.user)};')
        eq(o.query(f'SELECT count(*) FROM public.common_accounts WHERE user_id={q(self.user)};'),'0','account deleted')
        eq(sum(self.counts(o).values()),0,'all user rows absent')
        for provider in ('x','threads'):
            eq(len(self.evidence(o,self.item(provider)['reservationId'])),1,'evidence survives account deletion')

    def kabumori_only(self,o):
        self.user=uid();self.fixture_users.append(self.user);self.session_id=uid()
        with self.connection(fixture.WORLD_OWNER) as owner:
            self.seed_identity(owner)
        with self.connection(fixture.PERSON) as p:
            eq(p.query("SELECT public.start_kabumori_service()->>'status';"),'active','Kabumori enroll')
        eq(sum(self.counts(o).values()),0,'no AI rows')
        with self.connection(fixture.SERVICE) as s:
            eq(json.loads(s.query(f"SELECT public.withdraw_kabumori_service({q(self.user)});"))['status'],'ended','Kabumori withdrawal')
        eq(o.query(f'SELECT count(*) FROM auth.users WHERE id={q(self.user)};'),'1','withdrawal preserves login')
        # Offline FK model of Auth deletion.
        o.query(f'DELETE FROM auth.users WHERE id={q(self.user)};')
        eq(o.query(f'SELECT count(*) FROM public.common_accounts WHERE user_id={q(self.user)};'),'0','Kabumori-only auth cascade allowed')

    def consent_instance(self,o):
        self.prepare(o)
        self.save(o)
        # Test the stale-consent invariant independently of the erase guard.
        # A normal end cannot leave old data. Model a legacy stale row by
        # placing the exact old consent timestamp under a real new enrollment.
        old=o.query(f"SELECT activated_at FROM public.service_entitlements WHERE user_id={q(self.user)} AND service_key='x_autopost';")
        original_generation=o.query(f"SELECT credential_generation FROM postona_ai.consents_v2 WHERE user_id={q(self.user)} AND provider='x';")
        self.begin_delete(o)
        self.cleanup_providers(o)
        # Preserve legacy rows in an in-memory synthetic snapshot. The actual
        # guard remains active during shutdown and the actual erase succeeds.
        data=json.loads(o.query(f"""SELECT jsonb_build_object(
          'controls_v2',(SELECT jsonb_agg(to_jsonb(t)) FROM postona_ai.controls_v2 t WHERE user_id={q(self.user)}),
          'plans_v2',(SELECT jsonb_agg(to_jsonb(t)) FROM postona_ai.plans_v2 t WHERE user_id={q(self.user)}),
          'settings_v2',(SELECT jsonb_agg(to_jsonb(t)) FROM postona_ai.settings_v2 t WHERE user_id={q(self.user)}),
          'consents_v2',(SELECT jsonb_agg(to_jsonb(t)) FROM postona_ai.consents_v2 t WHERE user_id={q(self.user)}),
          'generation_receipts_v2',(SELECT jsonb_agg(to_jsonb(t)) FROM postona_ai.generation_receipts_v2 t WHERE user_id={q(self.user)}),
          'runs_v2',(SELECT jsonb_agg(to_jsonb(t)) FROM postona_ai.runs_v2 t WHERE user_id={q(self.user)}));"""))
        eq(self.erase()['code'],'ok','normal erase')
        eq(self.finish_service()['status'],'ended','normal end')
        self.rejoin(o)
        # Inject an old consent/run only as a regression fixture. No guard is
        # disabled, no time rewritten, and no product SQL is changed.
        for name in ('controls_v2','plans_v2','settings_v2','consents_v2','generation_receipts_v2','runs_v2'):
            rows=data[name]
            if rows:
                o.query(f"INSERT INTO postona_ai.{name} SELECT * FROM jsonb_populate_recordset(NULL::postona_ai.{name},{lit(json.dumps(rows))}::jsonb);")
        eq(o.query(f"SELECT (service_started_at={lit(old)}::timestamptz)::text FROM postona_ai.consents_v2 WHERE user_id={q(self.user)} AND provider='x';"),'true','legacy consent time retained')
        eq(o.query(f"SELECT postona_x_resv.x_credential_generation({lit(self.x_account)});"),original_generation,'recycled connection generation')
        self.slot=o.query("SELECT date_trunc('minute',clock_timestamp())-interval '1 minute';")
        new_item={'provider':'x','runId':uid(),'reservationId':uid(),'body':'synthetic stale consent','intentSha256':'a'*64}
        before=self.snapshot(o)
        with self.connection(self.daily_role) as d:
            eq(code(d.query(self.save_sql(items=[new_item]))),'CONSENT_REVOKED','old consent save refusal')
        eq(self.snapshot(o),before,'refusal writes nothing')
        eq(self.start('x'),'CONSENT_REVOKED','stale run refusal before missing reservation')
        eq(self.credential('x'),{'code':'START_NOT_ACTIVE','null':True},'stale attempt cannot request credentials')

    def cleanup_case(self,o):
        # Test-only cleanup of exact owned rows. Settle any started lease via
        # the product sweep before removing fixture reservations.
        if not self.fixture_users:return
        users=','.join(q(u) for u in self.fixture_users)
        # generation_claim_v2 scans every enabled person. Retire only this
        # case's settings so its next slot cannot fill another case's batch.
        o.query(f"UPDATE postona_ai.settings_v2 SET enabled=false WHERE user_id IN ({users});")
        with self.connection(fixture.WORKER) as w:
            w.query("SELECT postona_ai.sweep_v2(clock_timestamp()+interval '2 hours');")
        for schema in ('postona_x_resv','postona_threads_resv'):
            o.query(f"DELETE FROM {schema}.reservations WHERE user_id IN ({users});")
            o.query(f"DELETE FROM {schema}.audit WHERE user_id IN ({users});")
        o.query(f"DELETE FROM postona_x_resv.approval_candidates WHERE user_id IN ({users});")
        o.query(f"DELETE FROM postona_x_resv.notifications WHERE user_id IN ({users});")
        o.query(f"DELETE FROM postona_x_resv.batches WHERE user_id IN ({users});")
        if o.query("SELECT to_regclass('postona_ai.unconfirmed_posts_v2') IS NOT NULL;")=='t':
            # Advance only our synthetic evidence age, then use product purge.
            known_ids=getattr(self,'evidence_fixture_ids',[])
            exact_ids=(' OR reservation_id IN ('+','.join(q(r) for r in known_ids)+')') if known_ids else ''
            o.query(f"UPDATE postona_ai.unconfirmed_posts_v2 SET recorded_at=clock_timestamp()-interval '91 days',expires_at=clock_timestamp()-interval '1 day' WHERE subject_sha256 IN (SELECT public.social_mobile_account_deletion_subject(u) FROM unnest(ARRAY[{users}]) u){exact_ids};")

            with self.connection(fixture.WORKER) as w:
                w.query('SELECT postona_ai.unconfirmed_purge_v2(1000);')
        o.query(f"DELETE FROM public.social_mobile_account_deletion_x_unconfirmed WHERE subject_sha256 IN (SELECT public.social_mobile_account_deletion_subject(u) FROM unnest(ARRAY[{users}]) u);")


    def execute(self,name):
        # Closing the observer first rolls back any uncommitted test probe,
        # including a failed assertion inside an evidence transaction.
        try:
            with self.connection('postgres') as o:
                fixture.install_actors(o)
                getattr(self,name)(o)
                print('PASS',name,flush=True)
        finally:
            with self.connection('postgres') as cleanup:
                self.cleanup_case(cleanup)
            with self.connection('postgres') as cleanup:
                fixture.cleanup_actors(cleanup)

if __name__=='__main__':
    socket,port,log,case,*product=sys.argv[1:]
    case_logs=Path(log)/case
    case_logs.mkdir()
    tests=Cases(socket,port,case_logs)
    if product: tests.product_root=Path(product[0])
    tests.execute(case)
