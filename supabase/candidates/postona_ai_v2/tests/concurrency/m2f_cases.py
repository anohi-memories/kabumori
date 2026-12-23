#!/usr/bin/env python3
"""Independent §13.9.5 positive and refusal scenarios in W-G4.

All credentials are generated synthetic values; only booleans and codes are
read out of PostgreSQL, never token or Vault reference values.
"""
import argparse
import json
from pathlib import Path
import sys
import uuid

from run import Tests, eq, code, rpc, uid, DEADLOCKS
from acl import audit, lit
import fixture
import m2f_fixture as g4
from session import wait_for_lock

G4_OWNER = 'postona_ai_g4_owner'
EXPECTED = Path(__file__).resolve().parent.parent/'expected-acl-m2f-g4.json'
SECRET_ERROR = 'H3_SYNTHETIC_VAULT_EXCEPTION_MARKER'
CASES = ('manual_compat', 'both_providers', 'owner_refusal', 'verdict_refusals',
         'publish_refusals', 'expiry_refusals', 'vault_name', 'vault_shared',
         'vault_shape_and_token', 'vault_exception', 'source_lock_timeout', 'source_lock_timeout_threads',
         'reconnect_race', 'disconnect_race', 'refresh_race',
         'begin_l1_timeout_x', 'begin_l1_timeout_threads',
         'begin_l7_timeout_x', 'begin_l7_timeout_threads')


class M2fTests(Tests):
    def __init__(self, socket, port, logs):
        super().__init__(socket, port, logs, m2e=True, m2f=True)

    def seed_identity(self, owner):
        return g4.seed_identity(owner,self.user,self.session_id)

    def seed_providers(self, owner):
        return g4.seed_providers(owner,self.user,self.session_id,self.brand,self.x_account,self.threads_account)

    def account(self, provider):
        return self.x_account if provider=='x' else self.threads_account

    def account_sql(self, provider, assignments):
        return f"UPDATE public.social_accounts SET {assignments} WHERE id={lit(self.account(provider))};"

    def refresh_state_sql(self, assignments):
        return f"UPDATE public.x_account_refresh_state_v2 SET {assignments} WHERE social_account_id={lit(self.x_account)};"

    def custody_sql(self, assignments):
        return f"UPDATE public.threads_account_credential_custody SET {assignments} WHERE social_account_id={lit(self.threads_account)};"

    def mutate_fixture(self, sql):
        with self.connection(fixture.WORLD_OWNER) as owner:
            owner.query(sql)

    def get_source_sql(self, provider, user=None, account=None):
        account=account or self.account(provider)
        return f"""SELECT jsonb_build_object('code',code,'token_null',access_token IS NULL,
          'generation_null',refresh_generation IS NULL)
          FROM postona_ai.send_credential_read_v2({lit(user or self.user)}::uuid,{lit(provider)},{lit(account)});"""

    def credential_probe(self, provider, token_stage='old'):
        account=self.account(provider)
        return f"""SELECT jsonb_build_object('code',code,'token_null',access_token IS NULL,
           'token_match',coalesce(access_token={lit(g4.token(account,token_stage))},false),
           'generation',credential_generation,'refresh_generation',refresh_generation)
          FROM postona_ai.{provider}_credential_for_ai_start_v2({self.reservation(provider)},{lit(self.attempt[provider])}::uuid);"""

    def source_refused(self, o, provider, expected, **kwargs):
        actual=json.loads(o.query(f"SET ROLE {G4_OWNER};"+self.get_source_sql(provider,**kwargs)+"RESET ROLE;"))
        eq(actual,{'code':expected,'token_null':True,'generation_null':True},provider+' source refusal')

    def assert_denied(self, o, provider, actual, expected):
        eq(actual['code'],expected,provider+' credential refusal')
        eq((actual['token_null'],actual['token_match'],actual['generation'],actual['refresh_generation']),
           (True,False,None,None),provider+' refusal contains no credential')
        ledger=self.ledger(o,provider)
        eq((ledger['outcome'],ledger['issued']),('not_sent',False),provider+' not_sent ledger')
        row=self.row(o,provider)
        eq((row['status'],row['outcome_code']),('failed',expected),provider+' failed reservation')
        eq(self.quota_count(o),'0',provider+' X quota released')
        with self.connection(self.writer_role) as worker:
            replay=json.loads(worker.query(self.credential_probe(provider)))
            eq((replay['code'],replay['token_null']),('START_NOT_ACTIVE',True),'refusal cannot reissue')

    def start(self, o, provider):
        self.save(o)
        with self.connection(self.writer_role) as worker:
            eq(code(worker.query(self.start_sql(provider))),'ok',provider+' start')

    def reject(self, o, provider, scenario, writer_sql, expected, source_expected=None):
        self.setup(o,scenario)
        self.start(o,provider)
        self.mutate_fixture(writer_sql())
        if source_expected is not None:
            self.source_refused(o,provider,source_expected)
        with self.connection(self.writer_role) as worker:
            actual=json.loads(worker.query(self.credential_probe(provider)))
        self.assert_denied(o,provider,actual,expected)

    def manual_compat(self,o):
        self.setup(o,'manual compatibility')
        with self.connection(fixture.PERSON) as person:
            eq(person.query('SELECT public.postona_x_connect_profile_v1();'),'personal','G4 X profile')
        with self.connection(fixture.SERVICE) as service:
            eq(service.query(f"SELECT public.postona_x_refresh_precheck_v1({lit(self.x_account)});"),'allow','G4 X refresh precheck')
        with self.connection(fixture.WORLD_OWNER) as owner:
            eq(owner.query(f"SELECT postona_x_resv.g4_x_account_verified({lit(self.user)}::uuid,{lit(self.x_account)});"),'t','G3 X verified')
            eq(owner.query(f"SELECT postona_threads_resv.g4_threads_account_verified({lit(self.user)}::uuid,{lit(self.threads_account)});"),'t','G3 Threads verified')
        reservation,lease,_,_=self.instant_claim(o)
        with self.connection(fixture.SERVICE) as service:
            result=json.loads(service.query(f"""SELECT jsonb_build_object('code',code,
             'token_match',access_token={lit(g4.token(self.x_account))})
             FROM public.postona_x_send_credential_for_claim_v1({lit(reservation)}::uuid,
              {lit(lease)}::uuid,{lit(self.x_account)},{lit(self.session_id)}::uuid);"""))
            eq(result,{'code':'VERIFIED','token_match':True},'legacy X 003')

    def both_providers(self,o):
        self.setup(o,'both providers')
        eq(o.query(f"SELECT publish_enabled FROM public.social_accounts WHERE id={lit(self.threads_account)};"),'f','Threads actual false flag')
        self.save(o)
        for provider in ('x','threads'):
            with self.connection(self.writer_role) as worker:
                eq(code(worker.query(self.start_sql(provider))),'ok',provider+' start')
                actual=json.loads(worker.query(self.credential_probe(provider)))
                expected_generation=o.query(f"SELECT credential_generation FROM postona_ai.daily_starts_v2 WHERE reservation_id={self.reservation(provider)};")
                eq((actual['code'],actual['token_null'],actual['token_match'],actual['generation']),
                   ('ok',False,True,expected_generation),provider+' real credential')
                if provider=='x':
                    eq(actual['refresh_generation'],7,'X refresh generation')
                else:
                    eq(actual['refresh_generation'] is not None,True,'Threads generation present')
                eq(self.ledger(o,provider)['issued'],True,provider+' issued recorded')
                again=json.loads(worker.query(self.credential_probe(provider)))
                eq((again['code'],again['token_null']),('CREDENTIAL_ALREADY_ISSUED',True),provider+' one credential')
                eq(code(worker.query(rpc('complete_v2',self.reservation(provider),
                  lit(self.attempt[provider])+'::uuid',"'published'","'12345'",'NULL'))),'ok',provider+' completion')
                eq(self.ledger(o,provider)['outcome'],'sent_confirmed',provider+' confirmed ledger')
                eq(self.row(o,provider)['status'],'published',provider+' published')
        eq(self.quota_count(o),'1','one X quota consumed')

    def owner_refusal(self,o):
        self.setup(o,'owner mismatch')
        for p in ('x','threads'):
            self.source_refused(o,p,'ACCOUNT_NOT_CONNECTED',user=uid())
            self.source_refused(o,p,'ACCOUNT_NOT_CONNECTED',account='missing_synthetic_account')
        self.source_refused(o,'x','ACCOUNT_NOT_CONNECTED',account=self.threads_account)
        self.source_refused(o,'threads','ACCOUNT_NOT_CONNECTED',account=self.x_account)

    def verdict_refusals(self,o):
        for status,expected in [('reauth_required','REAUTH_REQUIRED'),('uncertain','REAUTH_REQUIRED'),('refreshing','CREDENTIAL_BUSY')]:
            self.reject(o,'x',status,lambda:self.refresh_state_sql('status='+lit(status)),expected,expected)
        self.reject(o,'x','connect pending',lambda:f"""UPDATE postona_g4_x_oauth.connections SET latest_state_id=gen_random_uuid()
          WHERE social_account_id={lit(self.x_account)};""",'CREDENTIAL_BUSY','CREDENTIAL_BUSY')
        self.reject(o,'x','disconnected',lambda:self.account_sql('x',"connection_status='unconnected',publish_enabled=false"),
                    'ACCOUNT_NOT_CONNECTED','ACCOUNT_NOT_CONNECTED')
        self.reject(o,'x','connection error',lambda:self.account_sql('x',"last_connection_error_code='SYNTHETIC_ERROR'"),
                    'ACCOUNT_NOT_CONNECTED','ACCOUNT_NOT_CONNECTED')
        self.reject(o,'x','missing access ref',lambda:self.account_sql('x','vault_access_token_secret_id=NULL'),
                    'ACCOUNT_NOT_CONNECTED','ACCOUNT_NOT_CONNECTED')
        self.reject(o,'x','missing refresh ref',lambda:self.account_sql('x','vault_refresh_token_secret_id=NULL'),
                    'ACCOUNT_NOT_CONNECTED','ACCOUNT_NOT_CONNECTED')
        self.reject(o,'threads','not bound',lambda:f"DELETE FROM postona_threads_binding.bindings WHERE social_account_id={lit(self.threads_account)};",
                    'ACCOUNT_NOT_CONNECTED','ACCOUNT_NOT_CONNECTED')
        self.reject(o,'threads','expired verdict',lambda:self.custody_sql("expires_at=now()-interval '1 second'"),
                    'CREDENTIAL_EXPIRED','CREDENTIAL_EXPIRED')

    def publish_refusals(self,o):
        self.reject(o,'x','disabled',lambda:self.account_sql('x','publish_enabled=false'),'PUBLISH_DISABLED','PUBLISH_DISABLED')
        self.reject(o,'x','revoked',lambda:f"""INSERT INTO public.x_account_publish_authority(social_account_id,state,reason_code)
         VALUES({lit(self.x_account)},'revoked','SYNTHETIC_TEST');""",'PUBLISH_DISABLED','PUBLISH_DISABLED')

    def expiry_refusals(self,o):
        self.reject(o,'x','expires under 60s',lambda:self.refresh_state_sql("access_expires_at=now()+interval '45 seconds'"),
                    'CREDENTIAL_EXPIRED','CREDENTIAL_EXPIRED')
        self.reject(o,'threads','expires under 5m',lambda:self.custody_sql("expires_at=now()+interval '4 minutes'"),
                    'CREDENTIAL_EXPIRED','CREDENTIAL_EXPIRED')
        self.reject(o,'threads','expiry missing',lambda:self.custody_sql("recorded_at=now()-interval '2 days'"),
                    'CREDENTIAL_EXPIRED','CREDENTIAL_EXPIRED')
        self.setup(o,'X unknown expiry allowed')
        self.start(o,'x')
        self.mutate_fixture(self.refresh_state_sql('access_expires_at=NULL'))
        with self.connection(self.writer_role) as worker:
            actual=json.loads(worker.query(self.credential_probe('x')))
            eq((actual['code'],actual['token_match']),('ok',True),'X unknown expiry allowed')

    def vault_name(self,o):
        for provider in ('x','threads'):
            self.reject(o,provider,'wrong access name',lambda:f"""UPDATE vault.secrets SET name=name||'_bad'
              WHERE name={lit(self.account(provider)+'_access_token')};""",'CREDENTIAL_UNAVAILABLE','CREDENTIAL_UNAVAILABLE')
        self.reject(o,'x','wrong refresh name',lambda:f"""UPDATE vault.secrets SET name=name||'_bad'
              WHERE name={lit(self.x_account+'_refresh_token')};""",'CREDENTIAL_UNAVAILABLE','CREDENTIAL_UNAVAILABLE')

    def vault_shared(self,o):
        # Two real provider rows have a reference to one synthetic access secret.
        self.reject(o,'x','cross-account access shared',lambda:self.account_sql('threads',f"""vault_access_token_secret_id=
         (SELECT vault_access_token_secret_id FROM public.social_accounts WHERE id={lit(self.x_account)})"""),
         'CREDENTIAL_UNAVAILABLE','CREDENTIAL_UNAVAILABLE')
        self.reject(o,'threads','cross-account refresh shared',lambda:self.account_sql('x',f"""vault_refresh_token_secret_id=
         (SELECT vault_access_token_secret_id FROM public.social_accounts WHERE id={lit(self.threads_account)})"""),
         'CREDENTIAL_UNAVAILABLE','CREDENTIAL_UNAVAILABLE')

    def vault_shape_and_token(self,o):
        self.reject(o,'x','aliased access/refresh',lambda:self.account_sql('x','vault_refresh_token_secret_id=vault_access_token_secret_id'),
                    'CREDENTIAL_UNAVAILABLE','CREDENTIAL_UNAVAILABLE')
        self.reject(o,'x','dangling ref',lambda:self.account_sql('x','vault_access_token_secret_id=gen_random_uuid()'),
                    'CREDENTIAL_UNAVAILABLE','CREDENTIAL_UNAVAILABLE')
        for provider,expr in [('x',"'short'"),('threads',"repeat('a',4097)"),('x',"'unicode_'||chr(12354)||repeat('a',20)"),('threads',"'control_'||chr(10)||repeat('b',20)")]:
            self.reject(o,provider,'invalid token',lambda:f"UPDATE vault.secrets SET secret={expr} WHERE name={lit(self.account(provider)+'_access_token')};",
                        'CREDENTIAL_UNAVAILABLE','CREDENTIAL_UNAVAILABLE')
        for provider,length in [('x',16),('threads',4096)]:
            self.setup(o,'token boundary')
            self.start(o,provider)
            self.mutate_fixture(f"UPDATE vault.secrets SET secret=repeat('z',{length}) WHERE name={lit(self.account(provider)+'_access_token')};")
            with self.connection(self.writer_role) as worker:
                query=f"""SELECT code='ok' AND access_token=repeat('z',{length}) FROM
                  postona_ai.{provider}_credential_for_ai_start_v2({self.reservation(provider)},{lit(self.attempt[provider])}::uuid);"""
                eq(worker.query(query),'t',provider+' token boundary accepted')

    def vault_exception(self,o):
        self.setup(o,'Vault exception')
        self.start(o,'x')
        with self.connection(fixture.WORLD_OWNER) as owner:
            view=owner.query("SELECT pg_get_viewdef('vault.decrypted_secrets'::regclass);")
            try:
                owner.query(f"""CREATE FUNCTION vault.h3_test_error(p_value text) RETURNS text LANGUAGE plpgsql AS $$
                  BEGIN RAISE EXCEPTION '{SECRET_ERROR}'; END $$;
                  CREATE OR REPLACE VIEW vault.decrypted_secrets AS
                  SELECT id,vault.h3_test_error(secret) AS decrypted_secret,name FROM vault.secrets;""")
                self.source_refused(o,'x','CREDENTIAL_UNAVAILABLE')
                with self.connection(self.writer_role) as worker:
                    actual=json.loads(worker.query(self.credential_probe('x')))
                self.assert_denied(o,'x',actual,'CREDENTIAL_UNAVAILABLE')
            finally:
                owner.query('CREATE OR REPLACE VIEW vault.decrypted_secrets AS '+view.rstrip(';')+';'
                            'DROP FUNCTION vault.h3_test_error(text);')

    def source_lock_timeout(self,o):
        self.check_lock_timeout(o,'x')

    def source_lock_timeout_threads(self,o):
        self.check_lock_timeout(o,'threads')

    def check_lock_timeout(self,o,provider):
        self.setup(o,provider+' source lock timeout')
        self.start(o,provider)
        with self.connection(fixture.WORLD_OWNER) as first:
            first.query('BEGIN;')
            first.query(f"SELECT id IS NOT NULL FROM public.social_accounts WHERE id={lit(self.account(provider))} FOR UPDATE;")
            with self.connection('postgres') as second:
                second.query(f"SET ROLE {G4_OWNER};")
                second.send(self.get_source_sql(provider))
                wait_for_lock(o,second,first,2)
                actual=json.loads(second.receive(timeout=12))
                eq(actual,{'code':'CREDENTIAL_BUSY','token_null':True,'generation_null':True},'source timeout sanitized')
            first.query('ROLLBACK;')
        # Timeout at the outer L9 is a distinct boundary; test its contract too.
        with self.connection(fixture.WORLD_OWNER) as blocker, self.connection(self.writer_role) as worker:
            blocker.query('BEGIN;')
            blocker.query(f"SELECT id IS NOT NULL FROM public.social_accounts WHERE id={lit(self.account(provider))} FOR UPDATE;")
            worker.send(self.credential_probe(provider))
            wait_for_lock(o,worker,blocker,2)
            try:
                actual=json.loads(worker.receive(timeout=12))
            except RuntimeError:
                # An escaped SQL timeout is a product failure, even when no
                # token was delivered. Keep a precise assertion and the ledger
                # readback after the failed statement rolls back.
                stderr=Path(worker.stderr.name).read_text()
                if 'canceling statement due to lock timeout' not in stderr:
                    raise
                blocker.query('ROLLBACK;')
                ledger=self.ledger(o,provider)
                row=self.row(o,provider)
                state={'outcome':ledger['outcome'],'issued':ledger['issued'],
                       'reservation_status':row['status'],'active_x_quota':self.quota_count(o)}
                (self.logs/'m2f-timeout-state.json').write_text(json.dumps(state,indent=2)+'\n')
                raise AssertionError('L9 timeout escaped instead of CREDENTIAL_BUSY: '+json.dumps(state))
            blocker.query('ROLLBACK;')
        self.assert_denied(o,provider,actual,'CREDENTIAL_BUSY')

    def begin_l1_timeout_x(self,o):
        self.begin_timeout(o,'x','L1')

    def begin_l1_timeout_threads(self,o):
        self.begin_timeout(o,'threads','L1')

    def begin_l7_timeout_x(self,o):
        self.begin_timeout(o,'x','L7')

    def begin_l7_timeout_threads(self,o):
        self.begin_timeout(o,'threads','L7')

    def begin_timeout(self,o,provider,lock):
        # The v2.6 contract allows early errors (before the L9 block). An
        # invoker helper translates only SQLSTATE 55P03, as the worker must.
        self.setup(o,provider+' '+lock+' begin timeout')
        self.start(o,provider)
        reservation=self.reservation(provider)
        def snapshot():
            return json.loads(o.query(f"""SELECT jsonb_build_object(
              'ledger',(SELECT to_jsonb(s) FROM postona_ai.daily_starts_v2 s WHERE reservation_id={reservation}),
              'reservation',(SELECT to_jsonb(r) FROM postona_{provider}_resv.reservations r WHERE id={reservation}),
              'quota',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.reservation_id),'[]')
                       FROM postona_ai.x_daily_quota_v2 q WHERE user_id={lit(self.user)}::uuid));"""))
        before=snapshot()
        eq((before['ledger']['outcome'],before['ledger']['credential_issued_at'],before['reservation']['status']),
           ('started',None,'claimed'),lock+' initial state')
        if lock=='L1':
            target=f"SELECT 1 FROM postona_ai.controls_v2 WHERE user_id={lit(self.user)}::uuid AND brand_id={lit(self.brand)} AND scope='all' FOR UPDATE;"
        elif lock=='L7':
            target=f"SELECT 1 FROM postona_{provider}_resv.reservations WHERE id={reservation} FOR UPDATE;"
        else:
            raise ValueError('unexpected lock')
        with self.connection('postgres') as blocker, self.connection(self.writer_role) as worker:
            worker.query(f"""
CREATE FUNCTION pg_temp.h3_begin_timeout() RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
    PERFORM 1 FROM postona_ai.{provider}_credential_for_ai_start_v2({reservation},{lit(self.attempt[provider])}::uuid);
    RETURN 'UNEXPECTED_SUCCESS';
EXCEPTION WHEN lock_not_available THEN
    RETURN 'LOCK_TIMEOUT';
END $$;
""")
            blocker.query('BEGIN;')
            eq(blocker.query(target),'1',lock+' locked exact row')
            worker.send('SELECT pg_temp.h3_begin_timeout();')
            wait_for_lock(o,worker,blocker,2)
            eq(worker.receive(timeout=12),'LOCK_TIMEOUT',lock+' timeout escaped before issuing')
            blocker.query('ROLLBACK;')
            eq(snapshot(),before,lock+' full ledger, reservation and quota unchanged')
            actual=json.loads(worker.query(self.credential_probe(provider)))
            eq((actual['code'],actual['token_null'],actual['token_match'],actual['generation']),
               ('ok',False,True,before['ledger']['credential_generation']),lock+' same attempt issued once')
            replay=json.loads(worker.query(self.credential_probe(provider)))
            eq((replay['code'],replay['token_null'],replay['token_match'],replay['generation'],replay['refresh_generation']),
               ('CREDENTIAL_ALREADY_ISSUED',True,False,None,None),lock+' replay cannot issue')
        after=snapshot()
        eq(after['ledger']['credential_issued_at'] is not None,True,lock+' issuance recorded')
        eq(after['ledger']['outcome'],'started',lock+' ledger stays started until completion')
        eq(after['quota'],before['quota'],lock+' quota unchanged after issuance')

    def race_writer(self,o,kind):
        for writer_first in (True,False):
            self.setup(o,kind+(' writer first' if writer_first else ' credential first'))
            self.start(o,'x')
            old_generation=o.query(f"SELECT credential_generation FROM postona_ai.daily_starts_v2 WHERE reservation_id={self.reservation('x')};")
            if kind=='disconnect':
                with self.connection(fixture.WORLD_OWNER) as owner:
                    owner.query('SELECT postona_g4_x_oauth.set_x_disconnect_enabled(true);')
                role=fixture.PERSON; writer="SELECT public.disconnect_social_mobile_x_connection();"
            elif kind=='reconnect':
                role=fixture.WORLD_OWNER;writer=g4.reconnect_sql(self.user,self.brand,self.x_account)
            else:
                role=fixture.WORLD_OWNER;writer=g4.refresh_sql(self.x_account)
            probe=self.credential_probe('x','new' if writer_first and kind=='refresh' else 'old')
            if writer_first:
                changed,result=self.race(o,role,writer,self.writer_role,probe)
            else:
                result,changed=self.race(o,self.writer_role,probe,role,writer)
            eq(changed.splitlines()[-1],'unconnected' if kind=='disconnect' else 'committed',kind+' writer committed')
            actual=json.loads(result)
            if writer_first and kind in ('reconnect','disconnect'):
                reason='CREDENTIAL_GENERATION_CHANGED' if kind=='reconnect' else 'ACCOUNT_NOT_CONNECTED'
                self.assert_denied(o,'x',actual,reason)
            else:
                expected_refresh=8 if writer_first and kind=='refresh' else 7
                eq((actual['code'],actual['token_null'],actual['token_match'],actual['generation'],actual['refresh_generation']),
                  ('ok',False,True,old_generation,expected_refresh),kind+' coherent token and generation')
                eq(self.ledger(o)['issued'],True,kind+' issued')
                with self.connection(self.writer_role) as worker:
                    eq(worker.query(self.credential_sql()),'CREDENTIAL_ALREADY_ISSUED',kind+' no second credential')

    def reconnect_race(self,o):
        self.race_writer(o,'reconnect')

    def disconnect_race(self,o):
        self.race_writer(o,'disconnect')

    def refresh_race(self,o):
        self.race_writer(o,'refresh')

    def scan_logs(self):
        # The exception marker and raw synthetic access/refresh strings have no
        # place in any diagnostic. Vault references are never selected out.
        markers=[SECRET_ERROR]
        for user in self.fixture_users:
            import hashlib
            brand='u_'+hashlib.md5(user.encode()).hexdigest()[:24]
            x='sa_'+hashlib.md5((brand+':x').encode()).hexdigest()[:24]
            t='th_'+user.replace('-','')
            markers.extend(g4.token(a,v) for a in (x,t) for v in ('old','new','refresh'))
            markers.extend(g4.secret_reference(a,p) for a,p in ((x,'access'),(x,'refresh'),(t,'access')))
        for path in self.logs.iterdir():
            if path.is_file():
                data=path.read_text(errors='replace')
                if any(marker in data for marker in markers):
                    raise AssertionError('credential or database exception leaked in '+path.name)

    def run_case(self,name):
        with self.connection('postgres') as o:
            acl=audit(o,getattr(self,'expectation',None) or EXPECTED)
            (self.logs/'m2f-acl.json').write_text(json.dumps(acl,indent=2))
            eq(acl['ok'],True,'W-G4 ACL')
            fixture.install_actors(o)
            before=o.query(DEADLOCKS)
            entry={'case':name,'status':'RUNNING'}
            try:
                getattr(self,name)(o)
                eq(o.query(DEADLOCKS),before,'deadlock delta')
                self.cleanup_test_data(o)
                self.scan_logs()
                entry.update(status='PASS')
            except Exception as exc:
                entry.update(status='FAIL',error_type=type(exc).__name__,error=str(exc))
                raise
            finally:
                (self.logs/'M2-CONCURRENCY.json').write_text(json.dumps([entry],indent=2)+'\n')
                fixture.cleanup_actors(o)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('socket')
    parser.add_argument('port')
    parser.add_argument('logs',type=Path)
    parser.add_argument('--cases',required=True,choices=CASES)
    parser.add_argument('--expect-contract',type=Path,help='Explicit versioned ACL expectation')
    args=parser.parse_args()
    tests=M2fTests(args.socket,args.port,args.logs)
    tests.expectation=args.expect_contract
    tests.run_case(args.cases)
