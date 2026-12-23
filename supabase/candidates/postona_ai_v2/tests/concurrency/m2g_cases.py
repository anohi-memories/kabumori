#!/usr/bin/env python3
"""Independent M2g v2.8 scenarios. Real local SQL; synthetic credentials only."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import time
import uuid

from run import eq, code, rpc, uid, DEADLOCKS
from acl import audit, lit
import fixture
import m2f_fixture as g4
from m2f_cases import M2fTests
from session import wait_for_lock

RUNNER='postona_x_refresh_runner'
LOGIN='h3_m2_refresh'
GATES=('start','claim','instant','save')
CASES=('begin_begin',*(f'begin_{x}' for x in GATES),
       'commit_reconnect','commit_disconnect','commit_publish','commit_stop',
       *(f'{writer}_{gate}' for writer in ('reconnect','disconnect') for gate in GATES),
       'legacy_begin','legacy_commit','sweep_commit',
       'reconnect_commit','reconnect_invalid_grant','reconnect_uncertain',
       'reconnect_not_rotated','reconnect_sweep','disconnect_release',
       'same_invalid_grant','same_identity_changed',
       'expiry','op_reuse','release_error','stop_missing','stop_candidates','epoch_only')

class RefreshTests(M2fTests):
    def runner(self):
        return self.connection(LOGIN)

    def prepare(self,o,label,planned=True):
        self.setup(o,label)
        self.mutate_fixture(f"""INSERT INTO public.x_account_refresh_rollout(social_account_id,mode,reason_code)
          VALUES({lit(self.x_account)},'enabled','SYNTHETIC_LOCAL')
          ON CONFLICT(social_account_id) DO UPDATE SET mode='enabled',reason_code='SYNTHETIC_LOCAL',
          pilot_expires_at=NULL,pilot_max_generation=NULL;
          UPDATE public.x_account_refresh_state_v2 SET last_refreshed_at=clock_timestamp(),
           access_expires_at=clock_timestamp()+interval '10 minutes' WHERE social_account_id={lit(self.x_account)};""")
        if planned:self.save(o)
        self.op=uid()
        self.legacy_post=None

    def begin_sql(self,op=None):
        return f"""SELECT jsonb_build_object('code',code,'lease_present',lease_token IS NOT NULL,
            'token_match',coalesce(refresh_token={lit(g4.token(self.x_account,'refresh'))},false),
            'empty',lease_token IS NULL AND oauth_client_ref IS NULL AND refresh_token IS NULL)
          FROM postona_ai.x_refresh_begin_v2({lit(self.x_account)},{lit(op or self.op)}::uuid);"""

    def begin_check(self,raw,expected='ok'):
        data=json.loads(raw.splitlines()[-1])
        if expected=='ok':
            eq(data,{'code':'ok','lease_present':True,'token_match':True,'empty':False},'refresh begin')
        else:
            eq(data,{'code':expected,'lease_present':False,'token_match':False,'empty':True},'refresh begin refusal')
        return data['code']

    def observed_begin(self,o):
        with self.runner() as r:self.begin_check(r.query(self.begin_sql()))
        eq(o.query(f"SELECT outcome FROM postona_ai.x_refresh_ops_v2 WHERE id={lit(self.op)}::uuid;"),'started','refresh ledger')
        eq(self.status(o)['status'],'refreshing','one refresh active')

    def lease(self):
        return f"(SELECT lease_token FROM postona_ai.x_refresh_ops_v2 WHERE id={lit(self.op)}::uuid)"

    def bind_lease(self,o):
        # Read only the synthetic lease capability into memory, never stdout.
        import subprocess
        from session import PG
        # psql directly on the already-checked isolated socket, with no output log.
        p=subprocess.run([PG,'-X','-w','-qAt','-v','ON_ERROR_STOP=1','-h',str(self.socket),'-p',str(self.port),'-U','postgres','-d','postgres','-c',
          f"SELECT lease_token FROM postona_ai.x_refresh_ops_v2 WHERE id={lit(self.op)}::uuid"],capture_output=True,text=True,check=True,env={'PATH':'/usr/bin:/bin','LC_ALL':'C'})
        self.lease_id=str(uuid.UUID(p.stdout.strip()))

    def commit_sql(self):
        return f"""SELECT postona_ai.x_refresh_commit_v2({lit(self.op)}::uuid,{lit(self.lease_id)}::uuid,
          {lit(g4.token(self.x_account,'rotated'))},{lit(g4.token(self.x_account,'rotated-refresh'))},7200);"""

    def release_sql(self,outcome='not_rotated',reason='X_REFRESH_RATE_LIMITED'):
        return f"SELECT postona_ai.x_refresh_release_v2({lit(self.op)}::uuid,{lit(self.lease_id)}::uuid,{lit(outcome)},{lit(reason)});"

    def settle(self,o):
        if self.status(o)['kind']=='postona':
            self.bind_lease(o)
            with self.runner() as r:
                eq(r.query(self.release_sql()),'not_rotated','fixture terminal refresh')

    def status(self,o):
        return json.loads(o.query(f"""SELECT jsonb_build_object('status',r.status,'kind',r.lease_kind,
          'generation',r.generation,'error',r.last_error_code,'account_error',s.last_connection_error_code,
          'connection',s.connection_status,'epoch',c.connection_epoch,'enabled',s.publish_enabled,
          'access_original',coalesce((SELECT secret={lit(g4.token(self.x_account))} FROM vault.secrets WHERE id=s.vault_access_token_secret_id),false),
          'access_new',coalesce((SELECT secret={lit(g4.token(self.x_account,'new'))} FROM vault.secrets WHERE id=s.vault_access_token_secret_id),false),
          'access_rotated',coalesce((SELECT secret={lit(g4.token(self.x_account,'rotated'))} FROM vault.secrets WHERE id=s.vault_access_token_secret_id),false),
          'refresh_new',coalesce((SELECT secret={lit(g4.token(self.x_account,'new-refresh'))} FROM vault.secrets WHERE id=s.vault_refresh_token_secret_id),false),
          'refresh_rotated',coalesce((SELECT secret={lit(g4.token(self.x_account,'rotated-refresh'))} FROM vault.secrets WHERE id=s.vault_refresh_token_secret_id),false))
          FROM public.x_account_refresh_state_v2 r JOIN public.social_accounts s ON s.id=r.social_account_id
          JOIN postona_g4_x_oauth.connections c ON c.social_account_id=s.id WHERE s.id={lit(self.x_account)};"""))

    def counts(self,o):
        user=lit(self.user)+'::uuid'
        return json.loads(o.query(f"""SELECT jsonb_build_object(
          'starts',(SELECT count(*) FROM postona_ai.daily_starts_v2 WHERE user_id={user}),
          'quota',(SELECT count(*) FROM postona_ai.x_daily_quota_v2 WHERE user_id={user}),
          'receipts',(SELECT count(*) FROM postona_ai.generation_receipts_v2 WHERE user_id={user}),
          'runs',(SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id={user}),
          'reservations',(SELECT count(*) FROM postona_x_resv.reservations WHERE user_id={user}),
          'batches',(SELECT count(*) FROM postona_x_resv.batches WHERE user_id={user}),
          'audit',(SELECT count(*) FROM postona_x_resv.audit WHERE user_id={user}));"""))

    def op_result(self,o,expected,reason=None):
        raw=o.query(f"SELECT outcome||':'||coalesce(outcome_code,'') FROM postona_ai.x_refresh_ops_v2 WHERE id={lit(self.op)}::uuid;")
        eq(raw,expected+':'+(reason or ''),'operation terminal state')

    def gate_sql(self,o,gate):
        if gate=='start':return self.writer_role,f"SELECT postona_ai.start_v2({lit(self.item('x')['runId'])}::uuid,{lit(self.attempt['x'])}::uuid)->>'code';"
        if gate=='claim':
            self.prepare_manual(o)
            return self.writer_role,f"SELECT count(*) FROM postona_x_resv.claim_due('h3-m2g',120,50) WHERE reservation_id={lit(self.manual_id)}::uuid;"
        if gate=='instant':
            call=self.instant_begin(uid(),'synthetic instant m2g')
            return fixture.API,f"""CREATE FUNCTION pg_temp.h3_gate() RETURNS text LANGUAGE plpgsql SECURITY INVOKER AS $$
              DECLARE v_state text; BEGIN SELECT state INTO v_state FROM {call}; RETURN v_state;
              EXCEPTION WHEN SQLSTATE 'P0001' THEN
                IF SQLERRM IN ('POSTONA_RESV_SERVICE_BUSY','POSTONA_RESV_X_REFRESH_REQUIRED','POSTONA_RESV_X_ACCOUNT_NOT_VERIFIED') THEN RETURN SQLERRM; END IF; RAISE;
              END $$; SELECT pg_temp.h3_gate();"""
        if gate=='save':
            items=[dict(item,runId=uid(),reservationId=uid()) for item in self.items]
            slot=o.query(f"SELECT ({lit(self.slot)}::timestamptz+interval '1 minute')::text;")
            return self.daily_role,self.save_sql(slot,items).replace(')::text;',")->>'code';")
        raise ValueError(gate)

    def gate_expected(self,gate,mode):
        return {'start':{'ready':'ok','busy':'CREDENTIAL_BUSY'},
                'claim':{'ready':'1','busy':'0'},
                'instant':{'ready':'claimed','busy':'POSTONA_RESV_SERVICE_BUSY'},
                'save':{'ready':'ok','busy':'CREDENTIAL_BUSY'}}[gate][mode]

    def begin_gate(self,o,gate):
        # Begin is first: the gate MUST respond without waiting for the account.
        # Gate is first: begin waits on L9 until the gate's transaction commits.
        for begin_first in (True,False):
            self.prepare(o,gate)
            role,sql=self.gate_sql(o,gate)
            # Keep due reason even after claim/start wins.
            o.query(f"INSERT INTO postona_ai.x_refresh_requests_v2 VALUES({lit(self.x_account)},{lit(self.user)}::uuid,clock_timestamp());")
            before=self.counts(o)
            with self.runner() as r,self.connection(role) as w:
                if begin_first:
                    r.query('BEGIN;')
                    self.begin_check(r.query(self.begin_sql()))
                    w.query('BEGIN;')
                    w.send(sql)
                    # SKIP LOCKED: the gate must return while begin holds L9.
                    # G4's instant pre-fence may have its own wait, which is
                    # still a contract fail if the call exceeds lock timeout.
                    eq(w.receive(timeout=8),self.gate_expected(gate,'busy'),gate+' begin-first')
                    w.query('COMMIT;')
                    eq(self.counts(o),before,gate+' busy no writes')
                    r.query('COMMIT;')
                else:
                    w.query('BEGIN;')
                    eq(w.query(sql),self.gate_expected(gate,'ready'),gate+' gate-first')
                    r.query('BEGIN;')
                    r.send(self.begin_sql())
                    wait_for_lock(o,r,w,2)
                    w.query('COMMIT;')
                    expected='ok' if gate=='save' else 'X_SEND_IN_FLIGHT'
                    self.begin_check(r.receive(),expected)
                    r.query('COMMIT;')
            self.settle(o)

    def begin_begin(self,o):
        for same_id in (True,False):
            self.prepare(o,'begin race')
            second=self.op if same_id else uid()
            first,other=self.race(o,LOGIN,self.begin_sql(),LOGIN,self.begin_sql(second))
            self.begin_check(first)
            # Different operation cannot obtain tokens while refreshing.
            self.begin_check(other,'X_REFRESH_OP_USED' if same_id else 'X_REFRESH_PRECHECK_REFUSED')
            eq(o.query(f"SELECT count(*) FROM postona_ai.x_refresh_ops_v2 WHERE social_account_id={lit(self.x_account)};"),'1','only one refresh op')
            self.settle(o)

    def reconnect_prepare(self,o):
        # Use the real G4 begin/consume/complete RPCs with fake transport result.
        state=hashlib.sha256(uid().encode()).hexdigest()
        with self.connection(fixture.PERSON) as person:
            eq(person.query(f"SELECT count(*) FROM public.begin_social_mobile_x_oauth_connection({lit(state)},'kabumori-social://oauth-callback',now()+interval '5 minutes');"),'1','G4 begin reconnect')
            self.reconnect_state=person.query(f"SELECT oauth_state_id FROM public.consume_social_mobile_x_oauth_state({lit(state)});")
        self.platform_id=o.query(f"SELECT platform_user_id FROM public.social_accounts WHERE id={lit(self.x_account)};")
        uuid.UUID(self.reconnect_state)

    def reconnect_command(self):
        return fixture.PERSON,f"""SELECT public.complete_social_mobile_x_oauth_connection({lit(self.reconnect_state)}::uuid,
         {lit(self.platform_id)},'synthetic',{lit(g4.token(self.x_account,'new'))},{lit(g4.token(self.x_account,'new-refresh'))}); SELECT 'reconnected';"""

    def disconnect_command(self):
        with self.connection(fixture.WORLD_OWNER) as owner: owner.query('SELECT postona_g4_x_oauth.set_x_disconnect_enabled(true);')
        return fixture.PERSON,"SELECT public.disconnect_social_mobile_x_connection();"

    def commit_writer(self,o,kind):
        for commit_first in (True,False):
            self.prepare(o,kind)
            self.observed_begin(o);self.bind_lease(o)
            if kind=='reconnect':
                self.reconnect_prepare(o);role,sql=self.reconnect_command()
            elif kind=='disconnect':role,sql=self.disconnect_command()
            elif kind=='publish':role=fixture.WORLD_OWNER;sql=self.account_sql('x','publish_enabled=false,updated_at=now()')+" SELECT 'off';"
            else:role,sql=self.actor('stop',o)
            if kind=='stop':
                # STOP must be independent of L9, in both transaction orders.
                with self.runner() as r,self.connection(role) as person:
                    a,b=(r,person) if commit_first else (person,r)
                    a.query('BEGIN;');first=a.query(self.commit_sql() if commit_first else sql)
                    b.query('BEGIN;');second=b.query(sql if commit_first else self.commit_sql())
                    b.query('COMMIT;');a.query('COMMIT;')
                    result=first if commit_first else second
            elif commit_first:
                result,_=self.race(o,LOGIN,self.commit_sql(),role,sql)
            else:
                _,result=self.race(o,role,sql,LOGIN,self.commit_sql())
            expected='account_changed' if kind in ('reconnect','disconnect') and not commit_first else 'committed'
            eq(result,expected,kind+' commit order')
            state=self.status(o)
            if kind=='reconnect':
                eq((state['access_new'],state['refresh_new']),(True,True),'reconnect credentials preserved')
            elif expected=='committed':
                eq((state['generation'],state['access_rotated'],state['refresh_rotated']),(8,True,True),'rotation atomic')
            else:
                eq((state['generation'],state['access_original']),(7,True),'stale commit discarded')
            if kind in ('publish','stop'):self.op_result(o,'refreshed')

    def connection_gate(self,o,kind,gate):
        for writer_first in (True,False):
            self.prepare(o,kind+gate)
            role,sql=self.gate_sql(o,gate)
            if kind=='reconnect':
                state=hashlib.sha256(uid().encode()).hexdigest()
                platform=o.query(f"SELECT platform_user_id FROM public.social_accounts WHERE id={lit(self.x_account)};")
                writer=fixture.PERSON
                change=f"""SELECT count(*) FROM public.begin_social_mobile_x_oauth_connection({lit(state)},'kabumori-social://oauth-callback',now()+interval '5 minutes');
                  SELECT public.complete_social_mobile_x_oauth_connection((SELECT oauth_state_id FROM public.consume_social_mobile_x_oauth_state({lit(state)})),{lit(platform)},'synthetic',{lit(g4.token(self.x_account,'new'))},{lit(g4.token(self.x_account,'new-refresh'))}); SELECT 'reconnected';"""
            else:writer,change=self.disconnect_command()
            before=self.counts(o)
            with self.connection(writer) as a,self.connection(role) as b:
                if writer_first:
                    a.query('BEGIN;');a.query(change)
                    b.query('BEGIN;');b.send(sql)
                    if kind=='reconnect' and gate in ('start','save'):
                        # G4's begin/complete holds the existing lifecycle
                        # lock before L9. Observe that wait, then commit before
                        # the 3s deadline. The new gate cannot skip L1.
                        wait_for_lock(o,b,a,2)
                        a.query('COMMIT;')
                        result=b.receive(timeout=8)
                        eq(result,'ok',kind+' '+gate+' after lifecycle wait')
                        b.query('COMMIT;')
                        if gate=='start':
                            with self.connection(self.writer_role) as worker:
                                actual=json.loads(worker.query(self.credential_probe('x')))
                            self.assert_denied(o,'x',actual,'CREDENTIAL_GENERATION_CHANGED')
                        else:
                            eq(o.query(f"SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id={lit(self.user)}::uuid AND provider='x';"),'1','new X save rejected after reconnect')
                    else:
                        result=b.receive(timeout=8)
                        eq(result,self.gate_expected(gate,'busy'),kind+' '+gate+' writer first')
                        b.query('COMMIT;');eq(self.counts(o),before,kind+' gate refusal no writes')
                        a.query('COMMIT;')
                else:
                    b.query('BEGIN;');eq(b.query(sql),self.gate_expected(gate,'ready'),kind+' gate first')
                    a.query('BEGIN;');a.send(change);wait_for_lock(o,a,b,2);b.query('COMMIT;');a.receive();a.query('COMMIT;')
                    if gate=='start':
                        with self.connection(self.writer_role) as worker:
                            actual=json.loads(worker.query(self.credential_probe('x')))
                        self.assert_denied(o,'x',actual,'CREDENTIAL_GENERATION_CHANGED' if kind=='reconnect' else 'ACCOUNT_NOT_CONNECTED')

    def reconnect_terminal(self,o,outcome,disconnect=False,replace=True):
        self.prepare(o,outcome)
        initial=self.status(o)
        self.observed_begin(o);self.bind_lease(o)
        if replace:
            if disconnect:role,sql=self.disconnect_command()
            else:self.reconnect_prepare(o);role,sql=self.reconnect_command()
            with self.connection(role) as person:person.query(sql)
        elif outcome=='commit':
            self.mutate_fixture(self.account_sql('x',f"platform_user_id={lit('changed'+uid())}"))
        if outcome=='sweep':
            self.mutate_fixture(self.refresh_state_sql("leased_at=clock_timestamp()-interval '11 minutes'"))
            sql="SELECT postona_ai.x_refresh_sweep_v2();";want='1';end='uncertain';reason='X_REFRESH_LEASE_STALE'
        elif outcome=='commit':
            sql=self.commit_sql();want='account_changed';end='uncertain';reason='X_REFRESH_ACCOUNT_CHANGED'
        else:
            end,reason={'invalid_grant':('reauth_required','X_REFRESH_INVALID_GRANT'),'uncertain':('uncertain','X_REFRESH_OUTCOME_UNKNOWN'),'not_rotated':('not_rotated','X_REFRESH_REJECTED_400')}[outcome]
            sql=self.release_sql(end,reason);want=end
        with self.runner() as r:eq(r.query(sql),want,'old operation terminal reply')
        self.op_result(o,end,reason)
        final=self.status(o);eq(final['generation'],initial['generation'],'old operation does not rotate')
        if replace:
            eq((final['status'],final['error'],final['account_error'],final['kind']),('idle',None,None,None),'replaced connection healthy')
            if disconnect:eq(final['connection'],'unconnected','disconnect remains')
            else:
                eq((final['access_new'],final['refresh_new']),(True,True),'new tokens preserved')
                eq(o.query(f"SELECT public.postona_x_refresh_precheck_v1({lit(self.x_account)});"),'allow','new connection G4 allow')
                eq(o.query(f"SELECT postona_ai.x_access_gate_v2({lit(self.x_account)});"),'ready','new connection ready')
        else:eq(final['status'],end,'same connection retains actual failure')

    def epoch_only(self,o):
        self.prepare(o,'epoch-only replacement')
        self.observed_begin(o);self.bind_lease(o)
        self.mutate_fixture(f"UPDATE postona_g4_x_oauth.connections SET connection_epoch=connection_epoch+1 WHERE social_account_id={lit(self.x_account)};")
        with self.runner() as r:eq(r.query(self.commit_sql()),'account_changed','epoch fence')
        self.op_result(o,'uncertain','X_REFRESH_ACCOUNT_CHANGED')
        eq(self.status(o)['generation'],7,'epoch change cannot rotate')

    def expiry(self,o):
        self.prepare(o,'expiry')
        self.mutate_fixture(self.refresh_state_sql("last_refreshed_at=now()-interval '2 days',access_expires_at=now()-interval '1 day'"))
        eq(o.query(f"SELECT postona_ai.x_access_expiry_v2({lit(self.x_account)})=verified_at+interval '90 minutes' FROM public.social_accounts WHERE id={lit(self.x_account)};"),'t','ignore stale expiry')
        self.mutate_fixture(self.refresh_state_sql("last_refreshed_at=now(),access_expires_at=NULL"))
        eq(o.query(f"SELECT postona_ai.x_access_expiry_v2({lit(self.x_account)})=last_refreshed_at+interval '90 minutes' FROM public.x_account_refresh_state_v2 WHERE social_account_id={lit(self.x_account)};"),'t','NULL expiry fallback')
        self.mutate_fixture(self.refresh_state_sql("last_refreshed_at=now(),access_expires_at=now()+interval '180 seconds'"))
        eq(o.query(f"SELECT postona_ai.x_access_gate_v2({lit(self.x_account)});"),'refresh','180 second boundary')

    def op_reuse(self,o):
        self.prepare(o,'op reuse')
        self.observed_begin(o);self.bind_lease(o)
        with self.runner() as r:self.begin_check(r.query(self.begin_sql()),'X_REFRESH_OP_USED')
        self.settle(o)
        with self.runner() as r:self.begin_check(r.query(self.begin_sql()),'X_REFRESH_OP_USED')

    def release_error(self,o):
        for reason in ('X_REFRESH_RATE_LIMITED','X_REFRESH_CLIENT_REJECTED_401'):
            self.prepare(o,reason);self.observed_begin(o);self.bind_lease(o)
            with self.runner() as r:eq(r.query(self.release_sql('not_rotated',reason)),'not_rotated','release code')
            eq(self.status(o)['account_error'],None,'client failure cleared')
            eq(o.query(f"SELECT public.postona_x_refresh_precheck_v1({lit(self.x_account)});"),'allow','G4 usable after no rotation')

    def stop_missing(self,o):
        self.prepare(o,'missing controls')
        o.query(f"DELETE FROM postona_ai.controls_v2 WHERE user_id={lit(self.user)}::uuid AND scope='all';")
        eq(o.query(f"SELECT postona_ai.ai_not_stopped_v2({lit(self.user)}::uuid,{lit(self.brand)},'x');"),'f','missing STOP row')
        with self.runner() as r:self.begin_check(r.query(self.begin_sql()),'X_REFRESH_NOT_NEEDED')

    def stop_candidates(self,o):
        self.prepare(o,'stop candidates')
        with self.connection(fixture.PERSON) as p:eq(code(p.query(rpc('stop_v2',lit(self.brand),"'x'",'true'))),'ok','stop X')
        with self.runner() as r:
            eq(r.query(f"SELECT count(*) FROM postona_ai.x_refresh_candidates_v2(50) WHERE social_account_id={lit(self.x_account)};"),'0','stopped no candidates')
            self.begin_check(r.query(self.begin_sql()),'X_REFRESH_NOT_NEEDED')
        self.prepare(o,'Threads stop')
        with self.connection(fixture.PERSON) as p:eq(code(p.query(rpc('stop_v2',lit(self.brand),"'threads'",'true'))),'ok','stop Threads')
        with self.runner() as r:eq(r.query(f"SELECT count(*) FROM postona_ai.x_refresh_candidates_v2(50) WHERE social_account_id={lit(self.x_account)};"),'1','Threads stop leaves X')

    def legacy_prepare(self,o):
        self.legacy_post=uid()
        with self.connection(fixture.WORLD_OWNER) as owner:
            owner.query(f"INSERT INTO public.scheduled_posts(id,brand_id,status,attempt_count) VALUES({lit(self.legacy_post)}::uuid,{lit(self.brand)},'running',1);")
        self.legacy_sql=f"""CREATE FUNCTION pg_temp.h3_old_begin() RETURNS text LANGUAGE plpgsql SECURITY INVOKER AS $$
          DECLARE valid boolean; BEGIN SELECT refresh_token={lit(g4.token(self.x_account,'refresh'))} INTO valid
          FROM public.begin_x_account_refresh_legacy_post({lit(self.legacy_post)}::uuid,{lit(self.x_account)},{lit(self.brand)});
          IF valid THEN RETURN 'ok'; END IF; RETURN 'wrong_token';
          EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM IN ('X_REFRESH_IN_PROGRESS','X_REFRESH_PRECHECK_REFUSED','X_REFRESH_UNAVAILABLE') THEN RETURN SQLERRM; END IF; RAISE; END $$;
          SELECT pg_temp.h3_old_begin();"""

    def legacy_begin(self,o):
        for old_first in (True,False):
            self.prepare(o,'legacy begin');self.legacy_prepare(o)
            if old_first:
                a,b=self.race(o,fixture.SERVICE,self.legacy_sql,LOGIN,self.begin_sql())
                eq(a,'ok','legacy wins');self.begin_check(b,'X_REFRESH_PRECHECK_REFUSED')
            else:
                a,b=self.race(o,LOGIN,self.begin_sql(),fixture.SERVICE,self.legacy_sql)
                self.begin_check(a);eq(b,'X_REFRESH_IN_PROGRESS','legacy cannot duplicate')
            self.settle(o)

    def legacy_commit(self,o):
        for commit_first in (True,False):
            self.prepare(o,'legacy commit');self.legacy_prepare(o)
            with self.connection(fixture.SERVICE) as service:eq(service.query(self.legacy_sql),'ok','legacy lease')
            # Only a synthetic lease UUID is retrieved, use same direct
            # pg client path and no credential log.
            import subprocess
            from session import PG
            res=subprocess.run([PG,'-X','-w','-qAt','-h',str(self.socket),'-p',str(self.port),'-U','postgres','-d','postgres','-c',f"SELECT lease_token FROM public.x_account_refresh_state_v2 WHERE social_account_id={lit(self.x_account)}"],capture_output=True,text=True,check=True)
            lease=str(uuid.UUID(res.stdout.strip()))
            sql=f"""SELECT public.commit_x_account_refresh_legacy_post({lit(lease)}::uuid,{lit(self.x_account)},{lit(g4.token(self.x_account,'rotated'))},{lit(g4.token(self.x_account,'rotated-refresh'))},7200);"""
            if commit_first:
                a,b=self.race(o,fixture.SERVICE,sql,LOGIN,self.begin_sql());eq(a,'committed','legacy committed');self.begin_check(b,'X_REFRESH_NOT_NEEDED')
            else:
                with self.runner() as r,self.connection(fixture.SERVICE) as service:
                    r.query('BEGIN;');self.begin_check(r.query(self.begin_sql()),'X_REFRESH_PRECHECK_REFUSED')
                    service.query('BEGIN;');eq(service.query(sql),'committed','legacy committed after refused begin')
                    service.query('COMMIT;');r.query('COMMIT;')
            eq(self.status(o)['generation'],8,'one old commit generation')

    def sweep_commit(self,o):
        for sweep_first in (True,False):
            self.prepare(o,'sweep commit');self.observed_begin(o);self.bind_lease(o)
            self.mutate_fixture(self.refresh_state_sql("leased_at=clock_timestamp()-interval '11 minutes'"))
            sweep='SELECT postona_ai.x_refresh_sweep_v2();'
            with self.runner() as a,self.runner() as b:
                a.query('BEGIN;')
                first=a.query(sweep if sweep_first else self.commit_sql())
                b.query('BEGIN;');b.send(self.commit_sql() if sweep_first else sweep)
                # Sweep may skip when commit owns the row. Table lock can
                # delay sweep, so permit either lock or immediate zero.
                if sweep_first:
                    wait_for_lock(o,b,a,2);a.query('COMMIT;');second=b.receive();b.query('COMMIT;')
                    eq((first,second),('1','lease_lost'),'sweep first')
                else:
                    # Commit holds SHARE ROW EXCLUSIVE on social_accounts.
                    wait_for_lock(o,b,a,2);a.query('COMMIT;');second=b.receive();b.query('COMMIT;')
                    eq((first,second),('committed','0'),'commit first')
            eq(self.status(o)['generation'],7 if sweep_first else 8,'sweep cannot rotate late result')

    def run_case(self,name):
        with self.connection('postgres') as o:
            checked=audit(o,self.expectation);eq(checked['ok'],True,'W-G4R ACL')
            fixture.install_actors(o)
            o.query(f'CREATE ROLE {LOGIN} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE; GRANT {RUNNER} TO {LOGIN};')
            before=o.query(DEADLOCKS);entry={'case':name,'status':'RUNNING'}
            try:
                getattr(self,name)(o)
                eq(o.query(DEADLOCKS),before,'deadlock delta')
                self.cleanup_test_data(o)
                self.scan_logs()
                for user in self.fixture_users:
                    brand='u_'+hashlib.md5(user.encode()).hexdigest()[:24]
                    account='sa_'+hashlib.md5((brand+':x').encode()).hexdigest()[:24]
                    for stage in ('new-refresh','rotated','rotated-refresh'):
                        marker=g4.token(account,stage)
                        eq(any(marker in log.read_text(errors='replace') for log in self.logs.iterdir() if log.is_file()),False,'synthetic rotation token absent in logs')
                entry.update(status='PASS',deadlocks_before=before,deadlocks_after=o.query(DEADLOCKS))
            except Exception as exc:
                entry.update(status='FAIL',error_type=type(exc).__name__,error=str(exc),deadlocks_before=before,deadlocks_after=o.query(DEADLOCKS))
                raise
            finally:
                (self.logs/'M2-CONCURRENCY.json').write_text(json.dumps([entry],indent=2)+'\n')
                o.query(f'DROP ROLE {LOGIN};')
                fixture.cleanup_actors(o)

for gate in GATES:
    setattr(RefreshTests,'begin_'+gate,lambda self,o,g=gate:self.begin_gate(o,g))
    for kind in ('reconnect','disconnect'):
        setattr(RefreshTests,kind+'_'+gate,lambda self,o,k=kind,g=gate:self.connection_gate(o,k,g))
for kind in ('reconnect','disconnect','publish','stop'):
    setattr(RefreshTests,'commit_'+kind,lambda self,o,k=kind:self.commit_writer(o,k))
for outcome in ('commit','invalid_grant','uncertain','not_rotated','sweep'):
    setattr(RefreshTests,'reconnect_'+outcome,lambda self,o,k=outcome:self.reconnect_terminal(o,k))
RefreshTests.disconnect_release=lambda self,o:self.reconnect_terminal(o,'invalid_grant',disconnect=True)
RefreshTests.same_invalid_grant=lambda self,o:self.reconnect_terminal(o,'invalid_grant',replace=False)
RefreshTests.same_identity_changed=lambda self,o:self.reconnect_terminal(o,'commit',replace=False)

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('socket');parser.add_argument('port');parser.add_argument('logs',type=Path)
    parser.add_argument('--cases',required=True,choices=CASES)
    parser.add_argument('--expect-contract',type=Path,required=True)
    args=parser.parse_args()
    test=RefreshTests(args.socket,args.port,args.logs)
    test.expectation=args.expect_contract
    test.run_case(args.cases)
