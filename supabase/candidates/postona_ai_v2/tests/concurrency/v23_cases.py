"""Additional independent M2 v2.3 assertions (§13.5.10 and §13.6.8)."""
import contextlib
import json
from pathlib import Path
import uuid

from acl import lit
import fixture
from session import wait_for_lock

G3 = 'postona_ai_g3_owner'
G4 = 'postona_ai_g4_owner'
SOURCE = 'postona_ai.g4_send_credential_source_v2(uuid,text,text)'
EXTRA_CASES = (
    'legacy_ai_slot', 'manual_claim_exclusion', 'service_gate',
    'quota_slots', 'credential_once', 'partial_provider_save',
    'manual_row_guard', 'late_completion', 'expired_planned', 'save_isolation',
    'credential_commit_lost',
)


def eq(actual, expected, label):
    if actual != expected:
        raise AssertionError(f'{label}: expected {expected!r}, got {actual!r}')


def code(value):
    return json.loads(value)['code']


class V23Cases:
    def reservation(self, provider):
        return lit(self.item(provider)['reservationId'])+'::uuid'

    def ledger(self, o, provider='x'):
        return json.loads(o.query(f"""SELECT jsonb_build_object(
          'outcome',outcome,'issued',credential_issued_at IS NOT NULL,
          'late_outcome',late_outcome,'late_id',late_provider_post_id,'late_at',late_reported_at)
          FROM postona_ai.daily_starts_v2 WHERE reservation_id={self.reservation(provider)};"""))

    def row(self,o,provider='x'):
        return json.loads(o.query(f"""SELECT to_jsonb(r) FROM postona_{provider}_resv.reservations r
          WHERE id={self.reservation(provider)};"""))

    def fixture_update(self,o,provider,assignments):
        # Explicitly exercise the designated owner of v2 writes. Trigger
        # remains enabled even for setup superuser.
        o.query(f"SET ROLE {G3}; UPDATE postona_{provider}_resv.reservations SET {assignments} WHERE id={self.reservation(provider)}; RESET ROLE;")

    @contextlib.contextmanager
    def credential_double(self,o):
        definition=o.query(f"SELECT pg_get_functiondef('{SOURCE}'::regprocedure);")
        signature=f"'{SOURCE}'::regprocedure"
        def fingerprint():
            return o.query(f"""SELECT jsonb_build_object('definition',pg_get_functiondef(oid),
              'owner',proowner::regrole::text,'acl',proacl) FROM pg_proc WHERE oid={signature};""")
        original=fingerprint()
        refusal=o.query(f"""SET ROLE {G4};
          SELECT jsonb_build_object('code',code,'token_null',access_token IS NULL)
          FROM postona_ai.g4_send_credential_source_v2('00000000-0000-4000-8000-000000000001','x','synthetic');
          RESET ROLE;""")
        eq(json.loads(refusal),{'code':'CREDENTIAL_SOURCE_NOT_READY','token_null':True},'real source fails closed')
        double=(Path(__file__).resolve().parent/'credential_source_double.sql').read_text()
        try:
            # Setup superuser replaces the existing body without adding CREATE
            # rights to the G4 owner. CREATE OR REPLACE retains owner/ACL.
            o.query(double)
            replaced=json.loads(fingerprint())
            baseline=json.loads(original)
            eq((replaced['owner'],replaced['acl']),(baseline['owner'],baseline['acl']),'double retains owner and ACL')
            yield
        finally:
            o.query(definition.rstrip().rstrip(';')+';')
            eq(fingerprint(),original,'original source restored')

    def assert_preissue_refusal(self,o,reason):
        ledger=self.ledger(o)
        eq((ledger['outcome'],ledger['issued']),('not_sent',False),reason+' ledger')
        row=self.row(o)
        eq((row['status'],row['outcome_code']),('failed',reason),reason+' reservation')
        eq(self.quota_count(o),'0',reason+' quota released')

    def legacy_ai_slot(self,o):
        with self.connection(fixture.WORLD_OWNER) as owner, fixture.legacy_ai_settings(owner,self.brand):
            with self.connection(fixture.API) as api:
                result=api.query(fixture.legacy_slot_sql(self.x_account))
                uuid.UUID(result)
            eq(o.query(f"""SELECT origin='ai_generated' AND body IS NULL AND ai_run_id IS NULL
              FROM postona_x_resv.reservations WHERE id={lit(result)}::uuid;"""),'t','legacy bodyless slot')
            with self.connection(self.writer_role) as worker:
                refusal=code(worker.query(f"SELECT postona_ai.start_v2({lit(result)}::uuid,gen_random_uuid());"))
                eq(refusal,'RUN_NOT_FOUND','legacy row cannot start')

    def manual_claim_exclusion(self,o):
        self.save(o)
        for provider in ('x','threads'):
            self.fixture_update(o,provider,"scheduled_at=now()-interval '30 seconds'")
        before={p:self.row(o,p) for p in ('x','threads')}
        eq(before['x']['body'],None,'X body remains null')
        eq(before['threads']['body'],'synthetic M2 test','Threads body')
        with self.connection(self.writer_role) as worker:
            for provider in ('x','threads'):
                count=worker.query(fixture.claim_exclusion_sql(provider,self.reservation(provider)))
                eq(count,'0',provider+' manual claim excludes v2')
        for provider in ('x','threads'):
            eq(self.row(o,provider),before[provider],provider+' manual claim does not mutate row')

    def change_owner(self,o):
        # Use synthetic other user and owner-authorized fixture DML. Do not
        # weaken RLS or alter any product function.
        other=str(uuid.uuid4())
        with self.connection(fixture.WORLD_OWNER) as owner:
            owner.query(fixture.change_owner_sql(self.user,self.brand,other))
        eq(o.query(f"SELECT private.account_lifecycle_brand_owner({lit(self.brand)})::text;"),other,'owner fixture changed')

    def service_gate(self,o):
        for reason in ('deletion','ended_fixture','owner'):
            for after_start in (False,True):
                self.setup(o,'service gate '+reason)
                self.save(o)
                with self.connection(self.writer_role) as worker:
                    if after_start:
                        eq(code(worker.query(self.start_sql())),'ok','start before service/owner change')
                    if reason=='deletion':
                        eq(code(self.call_actor('deletion',o)),'started','service deletion begins')
                    elif reason=='ended_fixture':
                        # Existing G3 personal_mvp test stand-in for the final
                        # service state. This is not a successful deletion or
                        # provider cleanup; it tests the verdict for ended.
                        with self.connection(fixture.WORLD_OWNER) as owner:
                            owner.query(f"""UPDATE public.service_entitlements SET status='ended',ended_at=now()
                              WHERE user_id={lit(self.user)}::uuid AND service_key='x_autopost';""")
                        eq(o.query(f"""SELECT status FROM public.service_entitlements
                             WHERE user_id={lit(self.user)}::uuid AND service_key='x_autopost';"""),'ended','synthetic ended service')
                    else:
                        self.change_owner(o)
                    if after_start:
                        eq(worker.query(self.credential_sql()),'SERVICE_NOT_ACTIVE','credential service gate')
                        self.assert_preissue_refusal(o,'SERVICE_NOT_ACTIVE')
                    else:
                        eq(code(worker.query(self.start_sql())),'SERVICE_NOT_ACTIVE','start service gate')
                        eq(self.count(o,'daily_starts_v2'),0,'no start')
                        eq(self.quota_count(o),'0','no quota')
                eq(len(self.sent),0,'no sends')
        self.setup(o,'deletion before save')
        eq(code(self.call_actor('deletion',o)),'started','service deletion begins before save')
        with self.connection(self.daily_role) as daily:
            eq(code(daily.query(self.save_sql())),'SERVICE_NOT_ACTIVE','save service gate')
        eq(self.count(o,'generation_receipts_v2'),0,'no receipt')

    def quota_fixture_ids(self,o):
        # Persist actual candidate IDs through the save RPC first. This also
        # works if an implementation adds a reservation FK to the quota table.
        ids=[]
        with self.connection(self.daily_role) as daily:
            for offset in range(6):
                slot=o.query(f"SELECT ({lit(self.slot)}::timestamptz+interval '{offset} minutes')::text;")
                item=dict(self.item('x'),runId=str(uuid.uuid4()),reservationId=str(uuid.uuid4()))
                eq(code(daily.query(self.save_sql(slot,[item]))),'ok','quota fixture save')
                ids.append(item['reservationId'])
        return ids

    def quota_slots(self,o):
        # Call the exact helper from two physical setup connections, each
        # SET ROLE G3, with no I1/L2 locks. This is the explicit §13.6.8 test.
        def claim_sql(id_):
            return f"SELECT postona_ai.x_quota_claim_v2({lit(self.user)}::uuid,{lit(id_)}::uuid,'ai_generated');"
        ids=self.quota_fixture_ids(o)
        with self.connection('postgres') as a,self.connection('postgres') as b:
            for db in (a,b):
                db.query(f'SET ROLE {G3};')
            for id_ in ids[:4]:
                eq(code(a.query(claim_sql(id_))),'ok','prior quota slot')
            eq(self.quota_count(o),'4','four slots')
            a.query('BEGIN;')
            eq(code(a.query(claim_sql(ids[4]))),'ok','fifth')
            b.query('BEGIN;')
            b.send(claim_sql(ids[5]))
            try:
                wait_for_lock(o,b,a,2)
            except TimeoutError:
                # Missing unique index should permit the second transaction
                # immediately. Still observe its actual code and ledger.
                if o.query(f"SELECT state FROM pg_stat_activity WHERE pid={b.pid};")!='idle in transaction':
                    raise
            a.query('COMMIT;')
            result=code(b.receive())
            b.query('COMMIT;')
            eq(self.quota_count(o),'5','atomic five-slot cap')
            eq(result,'PLAN_X_DAILY_LIMIT','sixth refused')
            eq(code(a.query(claim_sql(ids[4]))),'ok','same ID idempotent')
        # Repeat with a distinct synthetic user and an aborted fifth insert.
        self.setup(o,'quota after rollback')
        ids=self.quota_fixture_ids(o)
        with self.connection('postgres') as a,self.connection('postgres') as b:
            for db in (a,b):
                db.query(f'SET ROLE {G3};')
            for id_ in ids[:4]:
                eq(code(a.query(claim_sql(id_))),'ok','prior quota slot')
            a.query('BEGIN;')
            eq(code(a.query(claim_sql(ids[4]))),'ok','uncommitted fifth')
            b.query('BEGIN;')
            b.send(claim_sql(ids[5]))
            wait_for_lock(o,b,a,2)
            a.query('ROLLBACK;')
            eq(code(b.receive()),'ok','fifth claim after rollback')
            b.query('COMMIT;')
            eq(self.quota_count(o),'5','rollback case five slots')

    def credential_once(self,o):
        self.save(o)
        with self.connection(self.writer_role) as w:
            eq(code(w.query(self.start_sql())),'ok','start')
            for outcome,post in (('published',"'12345'"),('failed','NULL')):
                before=self.ledger(o)
                eq(code(w.query(f"""SELECT postona_ai.complete_v2({self.reservation('x')},
                  {lit(self.attempt['x'])}::uuid,'{outcome}',{post},'H3_TEST');""")),'CONFLICT','complete without issue refused')
                eq(self.ledger(o),before,'unissued completion leaves ledger unchanged')
                eq(self.quota_count(o),'1','unissued completion does not release quota')
            eq(w.query(self.credential_sql()),'ok','first credential')
            issued=self.ledger(o)
            eq(issued['issued'],True,'credential issuance recorded')
            eq(w.query(self.credential_sql()),'CREDENTIAL_ALREADY_ISSUED','second credential refused')
            eq(self.ledger(o),issued,'duplicate issue leaves ledger unchanged')
            eq(self.quota_count(o),'1','issued quota retained')
            eq(code(self.call_actor('stop',o)),'ok','stop after issue')
            eq(code(w.query(f"""SELECT postona_ai.complete_v2({self.reservation('x')},
                {lit(self.attempt['x'])}::uuid,'uncertain',NULL,'PROVIDER_UNKNOWN');""")),'ok','unknown')
        eq(self.quota_count(o),'1','unknown quota retained')

    def credential_commit_lost(self,o):
        self.save(o)
        with self.connection(self.writer_role) as w:
            eq(code(w.query(self.start_sql())),'ok','start')
            # Neither success nor failure is observed by the application.
            w.query('BEGIN;')
            eq(w.query(self.credential_sql()),'ok','credential result inside tx')
            xid=w.query('SELECT pg_current_xact_id();')
            w.commit_without_response()
            eq(o.query(f"SELECT pg_xact_status({lit(xid)}::xid8);"),'committed','lost credential commit')
            eq(w.query(self.credential_sql()),'CREDENTIAL_ALREADY_ISSUED','no second issue')
            self.fixture_update(o,'x',"lease_expires_at=now()-interval '1 second'")
            w.query('SELECT postona_ai.sweep_v2(clock_timestamp());')
        eq(self.ledger(o)['outcome'],'unknown','unknown after credential commit loss')
        eq(self.quota_count(o),'1','quota retained after uncertainty')
        eq(len(self.sent),0,'no send without confirmed commit')

    def partial_provider_save(self,o):
        eq(code(self.call_actor('reconnect',o)),'ok','X changes after consent')
        with self.connection(self.daily_role) as d:
            response=json.loads(d.query(self.save_sql()))
        eq(response['code'],'ok','Threads remains saveable')
        eq(self.count(o,'generation_receipts_v2'),1,'one receipt')
        eq(self.count(o,'runs_v2'),1,'only Threads run')
        eq(o.query(f"SELECT provider FROM postona_ai.runs_v2 WHERE id={lit(self.item('threads')['runId'])}::uuid;"),'threads','Threads saved')
        eq(o.query(f"SELECT count(*) FROM postona_x_resv.reservations WHERE id={self.reservation('x')};"),'0','no X reservation')
        # The design requires a reason with a skipped result, not a specific
        # JSON representation beyond the provider and status.
        def objects(value):
            if isinstance(value,dict):
                yield value
                for child in value.values():
                    yield from objects(child)
            elif isinstance(value,list):
                for child in value:
                    yield from objects(child)
        skipped=[v for v in objects(response) if v.get('provider')=='x' and v.get('status')=='skipped']
        eq(len(skipped),1,'X skipped result')
        if not (skipped[0].get('reason') or skipped[0].get('code')):
            raise AssertionError('X skip reason absent')

    def manual_row_guard(self,o):
        self.save(o)
        with self.connection(self.writer_role) as w:
            for provider in ('x','threads'):
                eq(code(w.query(self.start_sql(provider))),'ok','start '+provider)
                r=self.reservation(provider)
                token=lit(self.attempt[provider])+'::uuid'
                finish=(f"postona_x_resv.finish({r},{token},'published','12345',NULL)" if provider=='x' else
                        f"postona_threads_resv.record({r},{token},'published','12345',NULL,'simulated')")
                release=f'postona_{provider}_resv.release_unsent({r},{token})'
                before=self.row(o,provider)
                ledger=self.ledger(o,provider)
                for call in (finish,release):
                    eq(w.query(fixture.protected_call_sql(call)),'POSTONA_AI_V2_ROW_PROTECTED',provider+' legacy mutation refused')
                    eq(self.row(o,provider),before,provider+' row unchanged')
                    eq(self.ledger(o,provider),ledger,provider+' ledger unchanged')
        self.setup(o,'owner cancel both providers')
        self.save(o)
        eq(code(self.call_actor('cancel',o)),'ok','X owner cancel')
        with self.connection(fixture.API) as api:
            eq(api.query(f"SELECT postona_threads_resv.cancel_reservation({self.reservation('threads')});"),'cancelled','Threads owner cancel')
        for provider in ('x','threads'):
            eq(self.row(o,provider)['status'],'cancelled',provider+' cancel persisted')

    def late_completion(self,o):
        self.save(o)
        with self.connection(self.writer_role) as w:
            eq(code(w.query(self.start_sql())),'ok','start')
            eq(w.query(self.credential_sql()),'ok','issue')
            self.fixture_update(o,'x',"lease_expires_at=now()-interval '1 second'")
            before=self.row(o)
            for post_id in ('12345','67890'):
                eq(code(w.query(f"""SELECT postona_ai.complete_v2({self.reservation('x')},
                  {lit(self.attempt['x'])}::uuid,'published','{post_id}',NULL);""")),'CONFLICT','late outcome')
                row=self.row(o)
                eq(row,before,'late outcome leaves reservation unchanged')
                ledger=self.ledger(o)
                eq((ledger['late_outcome'],ledger['late_id']),('published','12345'),'first late report retained')
                if not ledger['late_at']:
                    raise AssertionError('late_reported_at missing')
        eq(self.quota_count(o),'1','late quota retained')

    def expired_planned(self,o):
        self.save(o)
        for provider in ('x','threads'):
            self.fixture_update(o,provider,"scheduled_at=now()-interval '7 hours'")
        with self.connection(self.writer_role) as worker:
            worker.query("SELECT postona_ai.sweep_v2(clock_timestamp());")
        eq(self.row(o,'x')['status'],'expired','X expired')
        row=self.row(o,'threads')
        eq((row['status'],row['outcome_code']),('failed','AI_SLOT_EXPIRED'),'Threads expired')

    def save_isolation(self,o):
        with self.connection(self.daily_role) as daily:
            for mode in ('REPEATABLE READ','SERIALIZABLE'):
                daily.query('BEGIN ISOLATION LEVEL '+mode+';')
                eq(code(daily.query(self.save_sql())),'ISOLATION_NOT_SUPPORTED',mode)
                daily.query('COMMIT;')
        eq(self.count(o,'generation_receipts_v2'),0,'no receipt outside read committed')
