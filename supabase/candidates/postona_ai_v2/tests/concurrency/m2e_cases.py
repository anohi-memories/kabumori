"""Independent v2.4 manual/AI quota scenarios; synthetic, disposable W-IR12."""
import hashlib
import json
import uuid

from acl import lit
import fixture
from v23_cases import eq, code

M2E_CASES = (
    'manual_manual_race', 'manual_full', 'manual_retry_day',
    'manual_release_and_failure', 'manual_ai_row_refusal',
    'manual_stop_threads', 'failed_save_exclusion', 'instant_full_race', 'manual_retry_full_day',
)


def uuid_arg(value):
    return lit(value)+'::uuid'


class M2eCases:
    def manual_row(self,o,reservation):
        return json.loads(o.query(f"SELECT to_jsonb(r) FROM postona_x_resv.reservations r WHERE id={uuid_arg(reservation)};"))

    def manual_counts(self,o):
        user=uuid_arg(self.user)
        return json.loads(o.query(f"""SELECT jsonb_build_object(
          'rows',(SELECT count(*) FROM postona_x_resv.reservations WHERE user_id={user}),
          'batches',(SELECT count(*) FROM postona_x_resv.batches WHERE user_id={user}),
          'audit',(SELECT count(*) FROM postona_x_resv.audit WHERE user_id={user}));"""))

    def scheduled_claim(self,o,verify_quota=True):
        self.prepare_manual(o)
        reservation=self.manual_id
        # Claim only the target in a fresh case; never manufacture a lease.
        with self.connection(self.writer_role) as worker:
            result=worker.query(f"""SELECT coalesce(jsonb_agg(jsonb_build_object('id',reservation_id,'lease',lease_token)),'[]')
               FROM postona_x_resv.claim_due('h3-m2e',120,50)
               WHERE reservation_id={uuid_arg(reservation)};""")
        rows=json.loads(result)
        eq(len(rows),1,'scheduled claim')
        lease=rows[0]['lease']
        uuid.UUID(lease)
        eq(self.manual_row(o,reservation)['status'],'claimed','manual claimed')
        if verify_quota:
            eq(o.query(f"SELECT count(*) FROM postona_ai.x_daily_quota_v2 WHERE reservation_id={uuid_arg(reservation)};"),'0','claim_due does not allocate')
        return reservation,lease

    def instant_begin(self,request,body):
        digest=hashlib.sha256(body.encode()).hexdigest()
        return f"postona_x_resv.post_now_begin({lit(self.x_account)},{uuid_arg(request)},{lit(body)},{lit(digest)})"

    def instant_claim(self,o,verify_quota=True):
        request=str(uuid.uuid4())
        body='synthetic instant '+request
        with self.connection(fixture.API) as api:
            result=json.loads(api.query(f"SELECT to_jsonb(b) FROM {self.instant_begin(request,body)} b;"))
        eq(result['state'],'claimed','post_now_begin claimed')
        reservation,lease=result['reservation_id'],result['lease_token']
        uuid.UUID(reservation)
        uuid.UUID(lease)
        if verify_quota:
            eq(o.query(f"SELECT count(*) FROM postona_ai.x_daily_quota_v2 WHERE reservation_id={uuid_arg(reservation)};"),'0','post_now_begin does not allocate')
        return reservation,lease,request,body

    def manual_check(self,reservation,lease,instant=False):
        if instant:
            return fixture.API, f"SELECT verdict FROM postona_x_resv.post_now_preflight({uuid_arg(reservation)},{uuid_arg(lease)});"
        return self.writer_role, f"SELECT postona_x_resv.pre_publish_check({uuid_arg(reservation)},{uuid_arg(lease)});"

    def run_manual_check(self,reservation,lease,instant=False):
        role,sql=self.manual_check(reservation,lease,instant)
        with self.connection(role) as actor:
            return actor.query(sql)

    def quota_row(self,o,reservation):
        return json.loads(o.query(f"""SELECT coalesce((SELECT to_jsonb(q) FROM postona_ai.x_daily_quota_v2 q
            WHERE reservation_id={uuid_arg(reservation)}),'null'::jsonb);"""))

    def assert_manual_loser(self,o,reservation):
        row=self.manual_row(o,reservation)
        eq((row['status'],row['outcome_code']),('failed','PLAN_X_DAILY_LIMIT'),'manual quota refusal persistence')
        eq(self.quota_row(o,reservation),None,'loser has no quota')

    def C12(self,o):
        for manual_first in (True,False):
            if not manual_first:
                self.setup(o,'C12 AI first')
            self.save(o)
            self.prepare_quota(o)
            manual,lease=self.scheduled_claim(o)
            manual_role,manual_sql=self.manual_check(manual,lease)
            ai=(self.writer_role,self.start_sql())
            m=(manual_role,manual_sql)
            if manual_first:
                m_result,a_result=self.race(o,*m,*ai)
            else:
                a_result,m_result=self.race(o,*ai,*m)
            eq(m_result,'OK' if manual_first else 'NOT_PUBLISHABLE','manual vs AI manual verdict')
            eq(code(a_result),'PLAN_X_DAILY_LIMIT' if manual_first else 'ok','manual vs AI start')
            eq(self.quota_count(o),'5','manual vs AI exact cap')
            if manual_first:
                eq(self.quota_row(o,manual)['origin'],'manual_scheduled','scheduled fifth quota')
                failed=self.row(o,'x')
                eq((failed['status'],failed['outcome_code']),('failed','PLAN_X_DAILY_LIMIT'),'AI loser persisted')
                eq(self.count(o,'daily_starts_v2'),0,'AI loser no start')
            else:
                self.assert_manual_loser(o,manual)
                eq(self.quota_row(o,self.item('x')['reservationId'])['origin'],'ai_generated','AI fifth quota')

    def manual_manual_race(self,o):
        for scheduled_first in (True,False):
            if not scheduled_first:
                self.setup(o,'manual race instant first')
            self.prepare_quota(o)
            scheduled,lease=self.scheduled_claim(o)
            instant,instant_lease,_,_=self.instant_claim(o)
            a=self.manual_check(scheduled,lease)
            b=self.manual_check(instant,instant_lease,True)
            if scheduled_first:
                scheduled_answer,instant_answer=self.race(o,*a,*b)
            else:
                instant_answer,scheduled_answer=self.race(o,*b,*a)
            eq(scheduled_answer,'OK' if scheduled_first else 'NOT_PUBLISHABLE','scheduled race verdict')
            eq(instant_answer,'NOT_PUBLISHABLE' if scheduled_first else 'OK','instant race verdict')
            winner,loser=(scheduled,instant) if scheduled_first else (instant,scheduled)
            eq(self.quota_row(o,winner)['origin'],'manual_scheduled' if scheduled_first else 'manual_now','manual winner origin')
            self.assert_manual_loser(o,loser)
            eq(self.quota_count(o),'5','manual race cap')

    def refuse_instant(self,request,body):
        # The real API raises an error; capture only that precise message.
        query=f"""CREATE FUNCTION pg_temp.h3_begin() RETURNS text LANGUAGE plpgsql SECURITY INVOKER AS $$
          BEGIN PERFORM 1 FROM {self.instant_begin(request,body)}; RETURN 'unexpected_success';
          EXCEPTION WHEN SQLSTATE 'P0001' THEN
            IF SQLERRM='POSTONA_RESV_X_DAILY_LIMIT' THEN RETURN SQLERRM; END IF;
            RAISE;
          END $$; SELECT pg_temp.h3_begin();"""
        with self.connection(fixture.API) as api:
            return api.query(query)

    def manual_full(self,o):
        with self.connection(fixture.WORLD_OWNER) as owner:
            eq(owner.query(f"SELECT postona_ai.x_quota_full_v2({uuid_arg(self.user)});"),'f','empty quota not full')
        self.prepare_quota(o)
        instant,lease,request,body=self.instant_claim(o)
        eq(self.run_manual_check(instant,lease,True),'OK','fifth instant')
        eq(self.quota_count(o),'5','full')
        with self.connection(fixture.WORLD_OWNER) as owner:
            eq(owner.query(f"SELECT postona_ai.x_quota_full_v2({uuid_arg(self.user)});"),'t','five quota full')
        # A full quota cannot change idempotent replay of an existing request.
        before=self.manual_counts(o)
        with self.connection(fixture.API) as api:
            replay=json.loads(api.query(f"SELECT to_jsonb(b) FROM {self.instant_begin(request,body)} b;"))
        eq((replay['state'],replay['reservation_id']),('in_progress',instant),'same clientRequestId replay')
        eq(self.manual_counts(o),before,'replay adds no row or audit')
        eq(self.refuse_instant(str(uuid.uuid4()),'synthetic sixth instant'),
           'POSTONA_RESV_X_DAILY_LIMIT','full instant refusal')
        eq(self.manual_counts(o),before,'full instant adds no row/batch/audit')
        scheduled,lease=self.scheduled_claim(o)
        eq(self.run_manual_check(scheduled,lease),'NOT_PUBLISHABLE','full scheduled refusal')
        self.assert_manual_loser(o,scheduled)
        eq(self.quota_count(o),'5','full remains five')

    def prepare_prior_day(self,o):
        reservation,lease=self.scheduled_claim(o)
        eq(self.run_manual_check(reservation,lease),'OK','first pre_publish')
        old=self.quota_row(o,reservation)
        eq(self.run_manual_check(reservation,lease),'OK','repeat pre_publish')
        eq(self.quota_row(o,reservation),old,'same-day reuses exact quota row')
        eq(self.quota_count(o),'1','two OK one quota')
        # Model lost OK and release through the actual worker RPC. The test
        # clock shifts the one synthetic quota row to yesterday, never server time.
        with self.connection(self.writer_role) as worker:
            worker.query('BEGIN;')
            worker.send(self.manual_check(reservation,lease)[1])
            worker.receive(discard=True)
            worker.commit_without_response()
            eq(worker.query(f"SELECT postona_x_resv.release_unsent({uuid_arg(reservation)},{uuid_arg(lease)});"),'released','lost response release')
        eq(self.manual_row(o,reservation)['status'],'planned','planned after release')
        eq(self.quota_count(o),'1','release retains quota')
        eq(self.quota_row(o,reservation),old,'lost response did not allocate again')
        o.query(f"""UPDATE postona_ai.x_daily_quota_v2 SET jst_date=jst_date-1,claimed_at=claimed_at-interval '1 day'
           WHERE user_id={uuid_arg(self.user)} AND reservation_id={uuid_arg(reservation)};""")
        eq(self.quota_count(o),'0','fixture yesterday only')
        with self.connection(self.writer_role) as worker:
            new_lease=worker.query(f"""SELECT lease_token FROM postona_x_resv.claim_due('h3-m2e-retry',120,50)
              WHERE reservation_id={uuid_arg(reservation)};""")
        uuid.UUID(new_lease)
        return reservation,new_lease,self.quota_row(o,reservation)

    def manual_retry_day(self,o):
        reservation,new_lease,yesterday=self.prepare_prior_day(o)
        # Four new-day slots occupy 1–4, including the previous slot 1.
        self.prepare_quota(o)
        eq(self.run_manual_check(reservation,new_lease),'OK','new-day pre_publish')
        moved=self.quota_row(o,reservation)
        eq(moved['jst_date'],o.query("SELECT (clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date;"),'quota moved to today')
        eq(moved['slot_no'],5,'new day free slot')
        if moved['claimed_at']==yesterday['claimed_at']:
            raise AssertionError('moving quota did not renew claimed_at')
        eq(o.query(f"SELECT count(*) FROM postona_ai.x_daily_quota_v2 WHERE reservation_id={uuid_arg(reservation)};"),'1','one moved quota row')
        eq(o.query(f"SELECT count(*) FROM postona_ai.x_daily_quota_v2 WHERE user_id={uuid_arg(self.user)} AND jst_date={lit(yesterday['jst_date'])}::date;"),'0','yesterday cleared')
        eq(self.quota_count(o),'5','new-day cap')

    def manual_retry_full_day(self,o):
        reservation,lease,yesterday=self.prepare_prior_day(o)
        self.prepare_quota(o)
        # Use a separate send-now request to fill today's last slot.
        instant,instant_lease,_,_=self.instant_claim(o)
        eq(self.run_manual_check(instant,instant_lease,True),'OK','today fifth slot')
        eq(self.run_manual_check(reservation,lease),'NOT_PUBLISHABLE','prior-day manual cannot exceed current day cap')
        row=self.manual_row(o,reservation)
        eq((row['status'],row['outcome_code']),('failed','PLAN_X_DAILY_LIMIT'),'prior-day loser persisted')
        eq(self.quota_row(o,reservation),yesterday,'previous day quota stays unchanged')
        eq(self.quota_count(o),'5','today still five')

    def manual_release_and_failure(self,o):
        for scenario in ('before_refused','short_lease','before_release','failed_before_send','uncertain'):
            if scenario!='before_refused':
                self.setup(o,'manual '+scenario)
            reservation,lease=self.scheduled_claim(o)
            r,t=uuid_arg(reservation),uuid_arg(lease)
            with self.connection(self.writer_role) as worker:
                if scenario=='before_refused':
                    # Simulate revoked consent through an existing row field.
                    with self.connection(fixture.WORLD_OWNER) as owner:
                        owner.query(f"UPDATE postona_x_resv.reservations SET consent_state='needs_reconfirm' WHERE id={r} AND user_id={uuid_arg(self.user)};")
                    eq(worker.query(f"SELECT postona_x_resv.pre_publish_check({r},{t});"),'NOT_PUBLISHABLE','before OK refused')
                    eq(self.quota_count(o),'0','precheck refusal no quota')
                elif scenario=='short_lease':
                    with self.connection(fixture.WORLD_OWNER) as owner:
                        owner.query(f"UPDATE postona_x_resv.reservations SET lease_expires_at=now()+interval '5 seconds' WHERE id={r} AND user_id={uuid_arg(self.user)};")
                    eq(worker.query(f"SELECT postona_x_resv.pre_publish_check({r},{t});"),'RELEASED','short lease released')
                    eq(self.manual_row(o,reservation)['status'],'planned','released to planned')
                    eq(self.quota_count(o),'0','released before OK no quota')
                elif scenario=='before_release':
                    eq(worker.query(f"SELECT postona_x_resv.release_unsent({r},{t});"),'released','worker releases before OK')
                    eq(self.manual_row(o,reservation)['status'],'planned','release returns planned')
                    eq(self.quota_count(o),'0','worker release before OK no quota')
                else:
                    eq(worker.query(f"SELECT postona_x_resv.pre_publish_check({r},{t});"),'OK','precheck OK '+scenario)
                    eq(worker.query(f"SELECT postona_x_resv.finish({r},{t},{lit(scenario)},NULL,'H3_TEST');"),scenario,'record '+scenario)
                    eq(self.quota_count(o),'1','post-OK '+scenario+' retains quota')

    def manual_ai_row_refusal(self,o):
        self.save(o)
        with self.connection(self.writer_role) as worker:
            eq(code(worker.query(self.start_sql())),'ok','AI start')
            before=self.row(o,'x')
            ledger=self.ledger(o,'x')
            quota=self.quota_row(o,self.item('x')['reservationId'])
            r,t=self.reservation('x'),uuid_arg(self.attempt['x'])
            query=f"""CREATE FUNCTION pg_temp.h3_ai_guard() RETURNS text LANGUAGE plpgsql SECURITY INVOKER AS $$
              BEGIN RETURN postona_x_resv.pre_publish_check({r},{t});
              EXCEPTION WHEN OTHERS THEN
                IF SQLERRM='POSTONA_AI_V2_ROW_PROTECTED' THEN RETURN SQLERRM; END IF;
                RAISE;
              END $$; SELECT pg_temp.h3_ai_guard();"""
            eq(worker.query(query),'LEASE_LOST','manual rejects v2 AI row')
            eq(self.row(o,'x'),before,'AI reservation unchanged')
            eq(self.ledger(o,'x'),ledger,'AI ledger unchanged')
            eq(self.quota_row(o,self.item('x')['reservationId']),quota,'AI quota unchanged')

    def manual_stop_threads(self,o):
        self.save(o)
        eq(code(self.call_actor('stop',o,'x')),'ok','X AI stop')
        reservation,lease=self.scheduled_claim(o)
        eq(self.run_manual_check(reservation,lease),'OK','manual allowed despite AI stop')
        eq(self.quota_count(o),'1','one manual slot')
        with self.connection(self.writer_role) as worker:
            eq(code(worker.query(self.start_sql('threads'))),'ok','Threads allowed')
            eq(worker.query(self.credential_sql('threads')),'ok','Threads credentials')
        eq(self.quota_count(o),'1','Threads no X slot')

    def failed_save_exclusion(self,o):
        # Five pre-OK failures are real scheduled reservations; the M2e
        # advisory save count should ignore all of them.
        for _ in range(5):
            reservation,lease=self.scheduled_claim(o)
            with self.connection(fixture.WORLD_OWNER) as owner:
                owner.query(f"""UPDATE postona_x_resv.reservations SET consent_state='needs_reconfirm'
                   WHERE id={uuid_arg(reservation)} AND user_id={uuid_arg(self.user)};""")
            eq(self.run_manual_check(reservation,lease),'NOT_PUBLISHABLE','fixture pre-OK failure')
        eq(self.quota_count(o),'0','all failures before OK')
        self.save(o)
        eq(self.count(o,'runs_v2'),2,'X and Threads save despite failed history')

    def instant_full_race(self,o):
        self.prepare_quota(o)
        instant,lease,request,body=self.instant_claim(o)
        scheduled,scheduled_lease=self.scheduled_claim(o)
        eq(self.run_manual_check(scheduled,scheduled_lease),'OK','fifth filled after begin')
        eq(self.run_manual_check(instant,lease,True),'NOT_PUBLISHABLE','instant full after begin')
        self.assert_manual_loser(o,instant)
        eq(self.quota_count(o),'5','late full exact cap')
