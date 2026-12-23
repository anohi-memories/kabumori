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
    'credential_commit_lost', 'ledger_reservation_unique', 'down_refuses_live', 'lock_order',
)


def eq(actual, expected, label):
    if actual != expected:
        raise AssertionError(f'{label}: expected {expected!r}, got {actual!r}')


def code(value):
    return json.loads(value)['code']


class V23Cases:
    def cleanup_test_data(self,o):
        if not self.fixture_users:
            return
        users=','.join(lit(user)+'::uuid' for user in self.fixture_users)
        # The down script removes v2 schema rows itself. Only clean the
        # generated rows in the two legacy reservation tables. Other fixture
        # data stays in this disposable cluster. Never touch a different user.
        counts=o.query(f"""SELECT jsonb_build_object('x',(SELECT count(*) FROM postona_x_resv.reservations WHERE user_id IN ({users}) AND ai_run_id IS NOT NULL),
          'threads',(SELECT count(*) FROM postona_threads_resv.reservations WHERE user_id IN ({users}) AND ai_run_id IS NOT NULL));""")
        m3a=o.query("SELECT to_regclass('postona_ai.unconfirmed_posts_v2') IS NOT NULL;")=='t'
        if m3a:
            o.query("BEGIN; SET LOCAL ROLE postona_resv_worker; SELECT postona_ai.sweep_v2(clock_timestamp()+interval '121 seconds'); COMMIT;")
        o.query(f"""BEGIN;
          DELETE FROM postona_x_resv.reservations WHERE user_id IN ({users}) AND ai_run_id IS NOT NULL;
          DELETE FROM postona_threads_resv.reservations WHERE user_id IN ({users}) AND ai_run_id IS NOT NULL;
          COMMIT;""")
        eq(o.query("SELECT (SELECT count(*) FROM postona_x_resv.reservations WHERE ai_run_id IS NOT NULL)+(SELECT count(*) FROM postona_threads_resv.reservations WHERE ai_run_id IS NOT NULL);"),'0','v2 reservations cleaned')
        if m3a:
            o.query(f"""BEGIN;
              UPDATE postona_ai.unconfirmed_posts_v2 SET recorded_at=clock_timestamp()-interval '91 days',expires_at=clock_timestamp()-interval '1 day'
              WHERE subject_sha256 IN (SELECT public.social_mobile_account_deletion_subject(u) FROM unnest(ARRAY[{users}]) u);
              SET LOCAL ROLE postona_resv_worker;
              SELECT postona_ai.unconfirmed_purge_v2(1000);
              COMMIT;""")
        (self.logs/'fixture-cleanup.json').write_text(json.dumps({'removed':json.loads(counts),'users':len(self.fixture_users)}))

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
        # Approved fixture-only clock adjustment. Scope to the exact synthetic
        # reservation in this disposable cluster, and reset immediately.
        o.query(f"""BEGIN; SET LOCAL session_replication_role=replica;
          UPDATE postona_{provider}_resv.reservations SET {assignments}
          WHERE id={self.reservation(provider)} AND user_id={lit(self.user)}::uuid;
          RESET session_replication_role; COMMIT;""")
        eq(o.query("SHOW session_replication_role;"),'origin','fixture trigger mode restored')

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
                        eq(code(worker.query(self.start_sql())),'SERVICE_NOT_ACTIVE' if reason=='owner' else 'CONSENT_REVOKED','start service gate')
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
                slot=o.query(f"SELECT ({lit(self.slot)}::timestamptz+interval '{offset} minutes'+interval '{offset%2} days')::text;")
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
        for swept in (False,True):
            if swept:
                self.setup(o,'late completion after sweep')
            self.save(o)
            with self.connection(self.writer_role) as w:
                eq(code(w.query(self.start_sql())),'ok','start')
                eq(w.query(self.credential_sql()),'ok','issue')
                self.fixture_update(o,'x',"lease_expires_at=now()-interval '1 second'")
                if swept:
                    w.query("SELECT postona_ai.sweep_v2(clock_timestamp());")
                    eq(self.ledger(o)['outcome'],'unknown','sweep unknown')
                before=self.row(o)
                first=None
                for post_id in ('12345','67890'):
                    eq(code(w.query(f"""SELECT postona_ai.complete_v2({self.reservation('x')},
                      {lit(self.attempt['x'])}::uuid,'published','{post_id}',NULL);""")),'CONFLICT','late outcome')
                    eq(self.row(o),before,'late outcome leaves reservation unchanged')
                    ledger=self.ledger(o)
                    eq((ledger['late_outcome'],ledger['late_id']),('published','12345'),'first late report retained')
                    if not ledger['late_at']:
                        raise AssertionError('late_reported_at missing')
                    if first is None:
                        first=ledger
                    else:
                        eq(ledger,first,'second late report leaves first evidence unchanged')
            eq(self.quota_count(o),'1','late quota retained')

    def ledger_reservation_unique(self,o):
        self.save(o)
        with self.connection(self.writer_role) as w:
            eq(code(w.query(self.start_sql())),'ok','start for ledger uniqueness')
        # Duplicate reservation_id while changing only ai_run_id; exercise
        # the primary key independently of service and row locking.
        result=o.query(f"""CREATE FUNCTION pg_temp.h3_duplicate() RETURNS text
          LANGUAGE plpgsql AS $$
          DECLARE rowcopy postona_ai.daily_starts_v2%ROWTYPE;
          BEGIN
            SELECT * INTO STRICT rowcopy FROM postona_ai.daily_starts_v2 WHERE reservation_id={self.reservation('x')};
            rowcopy.ai_run_id=gen_random_uuid();
            INSERT INTO postona_ai.daily_starts_v2 SELECT (rowcopy).*;
            RETURN 'unexpected_insert';
          EXCEPTION WHEN unique_violation THEN RETURN 'unique_violation';
          END $$;
          SELECT pg_temp.h3_duplicate();""")
        eq(result,'unique_violation','reservation primary key rejects duplicate')
        eq(o.query(f"SELECT count(*) FROM postona_ai.daily_starts_v2 WHERE reservation_id={self.reservation('x')};"),'1','one ledger row')

    def lock_order(self,o):
        self.save(o)
        with self.connection('postgres') as receipt,self.connection('postgres') as probe,self.connection(self.writer_role) as worker:
            receipt.query('BEGIN;')
            receipt.query(f"""SELECT id FROM postona_ai.generation_receipts_v2
              WHERE user_id={lit(self.user)}::uuid AND slot_at={lit(self.slot)}::timestamptz FOR UPDATE;""")
            worker.query('BEGIN;')
            worker.send(self.start_sql())
            wait_for_lock(o,worker,receipt,2)
            # While start waits at L5 it must not already own L7. NOWAIT
            # tests the actual row without manufacturing a lock cycle.
            result=probe.query(f"""CREATE FUNCTION pg_temp.h3_l7_probe() RETURNS text LANGUAGE plpgsql AS $$
              BEGIN
                PERFORM 1 FROM postona_x_resv.reservations WHERE id={self.reservation('x')} FOR UPDATE NOWAIT;
                RETURN 'free';
              EXCEPTION WHEN lock_not_available THEN RETURN 'locked';
              END $$;
              SELECT pg_temp.h3_l7_probe();""")
            receipt.query('COMMIT;')
            answer=code(worker.receive())
            worker.query('COMMIT;')
            eq(result,'free','L7 locked before L5')
            eq(answer,'ok','start after L5 released')

    def down_refuses_live(self,o):
        # The driver supplies the unchanged H2 down SQL path via an explicit
        # environment-independent CLI flag. Run it in a separate connection;
        # assert the exact guard and that the failed transaction left rows.
        self.save(o)
        from session import PG
        import subprocess
        before=self.row(o)
        output=subprocess.run([PG,'-X','-w','-v','ON_ERROR_STOP=1','-h',str(self.socket),'-p',str(self.port),
            '-U',fixture.WORLD_OWNER,'-d','postgres','-f',str(self.down_guard)],
            capture_output=True,text=True,timeout=60,env={'PATH':'/usr/bin:/bin','LC_ALL':'C','PGCONNECT_TIMEOUT':'5'})
        (self.logs/'down-refusal.log').write_text(output.stdout+output.stderr)
        if output.returncode==0 or 'POSTONA_AI_V2_ROLLBACK_LIVE_ROWS' not in output.stderr:
            raise AssertionError('expected exact live rows rollback refusal')
        eq(self.row(o),before,'failed rollback transaction preserves row')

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
