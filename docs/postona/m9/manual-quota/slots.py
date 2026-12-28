"""SQL 21 manual slot matrix, actor races, in-transaction negative controls and erasure."""
import json
from contextlib import ExitStack
from m8 import lit
from session import wait_for_lock
from uuid import uuid4

import hashlib
import re

leased = 'postona_x_resv.reservations'
journal = "postona_ai.x_daily_quota_v2"


def eq(v, w, label):
    if v != w: raise AssertionError('M9-' + label)


def key():
    return lit(str(uuid4())) + '::uuid'


def init_slots(self):
    """Exercise manual transitions using live leases on two provider lanes."""
    from m8 import previous
    a = previous.m4.fixture
    core = previous.CORE
    with ExitStack() as stack:

        def cli(n, who='postgres'):
            return stack.enter_context(self.db(n, who))
        obs = cli('check')
        person = self.fixture_data['h1']
        me = lit(person['user']) + '::uuid'
        account = lit(person['x'])
        api = cli('submit', a.API)
        api.query(a.claims(person['user'], person['session']))
        worker = cli('worker', a.WORKER)

        def t(id):
            return lit(id) + '::uuid'

        def plan():
            token = key()
            body = "synthetic only manual"
            digest = hashlib.sha256(body.encode()).hexdigest()
            rid = api.query(f"""SELECT reservation_id FROM postona_x_resv.create_batch({account},{token},1,'manual_exact',NULL,
                jsonb_build_array(jsonb_build_object('draft_id','manual:'||{token}::text,'scheduled_at',clock_timestamp()+interval '30 hours',
                'body',{lit(body)},'consent',jsonb_build_object('confirmed',true,'content_sha256','{digest}'))));""")
            obs.query(f"""UPDATE {leased} SET scheduled_at=now()-interval '2 minutes',consent_scheduled_at=now()-interval '2 minutes',
                  expires_at=now()+interval '4 hours' WHERE id={t(rid)};""")
            return t(rid)

        def next_claim(rid):
            token = worker.query(f"""SELECT lease_token FROM postona_x_resv.claim_due('h1-m9',150,30) WHERE reservation_id={rid};""")
            assert token, 'schedule-claim'
            return rid, t(token)

        def begin(fast):
            if not fast:
                return next_claim(plan())
            request = key()
            content = 'synthetic only ' + str(uuid4())
            h = hashlib.sha256(content.encode()).hexdigest()
            r = api.query(f"SELECT reservation_id||':'||lease_token FROM postona_x_resv.post_now_begin({account},{request},{lit(content)},'{h}');")
            return tuple(t(cell) for cell in r.split(':'))

        def quota(r, day=None):
            return obs.query(f"SELECT coalesce(release_reason,'used') FROM {journal} WHERE reservation_id={r}" + ("" if day == None else f" AND jst_date={day}") + ";")

        def check(fast, row, db=None):
            return (db or (api if fast else worker)).query(pre(fast, row))

        def pre(fast, row):
            args = ','.join(row)
            return (f"SELECT verdict FROM postona_x_resv.post_now_preflight({args});" if fast else f"SELECT postona_x_resv.pre_publish_check({args});")

        def record(fast, row, outcome, code):
            id = "NULL" if outcome != 'published' else "'101919919191111111'"
            reason = "NULL" if code is None else lit(code)
            return (f"SELECT postona_x_resv.post_now_record({','.join(row)},'{outcome}',{id},{reason},'simulated');" if fast
                    else f"SELECT postona_x_resv.finish({','.join(row)},'{outcome}',{id},{reason});")

        def begin_check(fast):
            row = begin(fast)
            eq(check(fast, row), 'OK', 'real-preflight')
            eq(quota(row[0]), 'used', 'claim')
            return row

        def count():
            return int(obs.query(f"SELECT postona_ai.m4b_read_quota_v2({me},(statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date)->>'used';"))

        def age(day):
            obs.query(f"UPDATE {journal} SET jst_date=jst_date-{day},claimed_at=claimed_at-interval '{day} days' WHERE user_id={me} AND jst_date=(clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date;")

        def fill(n):
            for _ in range(n):
                eq(obs.query(f"SELECT postona_ai.x_quota_claim_v2({me},{key()},'ai_generated')->>'code';"), 'ok', 'fill-ai')
        okCodes = ['X_CREDENTIALS_UNAVAILABLE', 'CREDENTIAL_GENERATION_CHANGED']
        forms = [('failed_before_send', c, c) for c in okCodes]
        forms += [('published', 'PUBLISHED', 'used'), ('uncertain', 'TIMEOUT', 'used'), ('uncertain', okCodes[0], 'used'),
                ('failed_before_send', None, 'used'), ('failed_before_send', 'PROBE_UNKNOWN', 'used')]
        forms += [('failed_before_send', 'X_REJECTED_' + z, 'used') for z in ('400', '401', '403', '429')]
        # Existing reader quota regressions, checked as authenticated under the G5 user identity.
        ui = cli("quota-view", a.PERSON)
        ui.query(a.claims(person["user"], person["session"]))

        def visible():
            return json.loads(ui.query(f"select postona_ai.ai_overview_v2({lit(person['brand'])})->'xToday';"))["used"]
        cases = []
        index = 1
        for fast in (True, False):
            conn = api if fast else worker
            lane = 'now' if fast else 'scheduled'
            for outcome, code, expected in forms:
                row = begin_check(fast)
                sql = record(fast, row, outcome, code)
                eq(conn.query(sql), outcome, "outcome-" + lane)
                eq(quota(row[0]), expected, "return-" + str(code))
                eq(count(), int(expected == "used"), "UI-" + str(code))
                if expected != 'used':
                    eq(obs.query(f"SELECT released_at IS NOT NULL FROM {journal} WHERE reservation_id={row[0]};"), 't', 'stamp')
                if expected == 'used':
                    age(index)
                    index += 1
                cases.append([lane, outcome, code, expected])
            prior = begin_check(fast)
            obs.query(f"UPDATE {leased} SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id={prior[0]};")
            eq(conn.query(record(fast, prior, 'failed_before_send', okCodes[1])), 'lease_lost', 'expiry')
            eq(obs.query(f"SELECT status FROM {leased} WHERE id={prior[0]};"), 'uncertain', 'fenced')
            eq(quota(prior[0]), 'used', 'late-kept')
            age(index)
            index += 1
            # Move the claim clock only, not the server or release timestamp.
            before = begin_check(fast)
            age(index)
            saved = obs.query(f"SELECT jst_date FROM {journal} WHERE reservation_id={before[0]};")
            fill(1)
            eq(conn.query(record(fast, before, 'failed_before_send', okCodes[0])), 'failed_before_send', 'prior-day')
            eq(quota(before[0], lit(saved) + '::date'), okCodes[0], 'original-day')
            eq(count(), 1, "today-stays")
            age(index + 1)
            index += 2

            returned = begin_check(fast)
            r, lease = returned
            eq(worker.query(f"SELECT postona_x_resv.release_unsent({r},{lease});"), 'released', 'handoff')
            eq(quota(r), '', 'physical-free')
            eq(worker.query(f"SELECT postona_x_resv.release_unsent({r},{lease});"), 'lease_lost', 'release-again')
            eq(obs.query(f"SELECT count(*) FROM postona_x_resv.audit WHERE reservation_id={r} AND action='release';"), "1", "retained-audit")
            if fast:
                obs.query(f"UPDATE {leased} SET status='cancelled' WHERE id={r};")
            else:
                again = next_claim(r)
                assert again[1] != lease
                eq(check(False, again), 'OK', 'new-claim')
                eq(quota(r), 'used', 'new-slot')
                eq(worker.query(f"SELECT postona_x_resv.release_unsent({r},{again[1]});"), 'released', 'handoff-again')
                fill(5)
                refused = next_claim(r)
                eq(check(False, refused), 'NOT_PUBLISHABLE', 'just-filled')
                eq(obs.query(f"SELECT outcome_code FROM {leased} WHERE id={r};"), 'PLAN_X_DAILY_LIMIT', 'plan-limit')
                eq(count(), 5, 'five')
                eq(quota(r), '', 'quota-denied-no-entry')
                age(index)
                index += 1
        # A prior-day release never decrements an unrelated day. Read through SQL12.
        for fast in (False, True):
            channel = api if fast else worker
            fill(4)
            one = begin_check(fast)
            eq(visible(), 5, "visible-full")
            eq(channel.query(record(fast, one, 'failed_before_send', okCodes[0])), 'failed_before_send', 'final-slot')
            eq(visible(), 4, "visible-four")
            replacement = begin_check(not fast)
            eq(visible(), 5, 'admit-one')
            eq((worker if fast else api).query(record(not fast, replacement, 'published', 'PUBLISHED')), 'published', 'fifth-completed')
            eq(obs.query(f"SELECT postona_ai.x_quota_claim_v2({me},{key()},'ai_generated')->>'code';"), 'PLAN_X_DAILY_LIMIT', 'refuse-sixth')
            age(index)
            index += 1
        self.result['B2'] = cases
        self.result['B5'] = 'PASS'
        self.save()
        # Return the live fifth slot with two independent connections, confirm the
        # UI boundary using 12 and the actual manual admission API (not just a count).
        for fast in (True, False):
            fill(4)
            paid = begin_check(fast)
            channel = api if fast else worker
            eq(visible(), 5, 'UI-no-room')
            eq(channel.query(record(fast, paid, 'failed_before_send', okCodes[1])), 'failed_before_send', 'free-one')
            eq(visible(), 4, 'UI-room-for-one')
            admitted = begin_check(not fast)
            eq(visible(), 5, 'UI-returned-slot-used')
            eq((worker if fast else api).query(record(not fast, admitted, 'published', 'SENT')), 'published', 'replacement-finished')
            eq(obs.query(f"SELECT postona_ai.x_quota_claim_v2({me},{key()},'ai_generated')->>'code';"), 'PLAN_X_DAILY_LIMIT', 'AI-sixth-refused')
            age(index)
            index += 1
        self.result['ui_12'] = {'both_lanes': [5, 4, 5], 'sixth': 'DENIED'}
        self.save()
        # Hold one real finish uncommitted. A redelivery of the same lease must wait
        # on the reservation, then see a terminal row. Its exception rolls back only the loser.
        claimed = begin_check(False)
        rid, tag = claimed
        command = record(False, claimed, 'failed_before_send', okCodes[1])
        with cli('first-finisher', a.WORKER) as one, cli('second-finisher', a.WORKER) as two:
            one.query('BEGIN;')
            eq(one.query(command), 'failed_before_send', 'first-record')
            stamp = obs.query(f"SELECT released_at IS NULL FROM {journal} WHERE reservation_id={rid};")
            eq(stamp, 't', 'uncommitted-hidden')
            two.send(command)
            wait_for_lock(obs, two, one)
            one.query('COMMIT;')
            try:
                two.receive(timeout=6)
                raise AssertionError("repeat-accepted")
            except RuntimeError:
                assert "POSTONA_RESV_LEASE_LOST" in (self.logs / 'second-finisher.log.stderr').read_text()
        eq(quota(rid), okCodes[1], "one-reason")
        eq(count(), 0, 'duplicate-slot-guard')
        # A new, unrelated claim cannot use a slot until the release commits.
        fill(4)
        for fast in [False, True]:
            row = begin_check(fast)
            conn = api if fast else worker
            conn.query('BEGIN;')
            eq(conn.query(record(fast, row, 'failed_before_send', okCodes[0])), 'failed_before_send', 'fifth')
            eq(count(), 5, 'not-yet-visible')
            eq(obs.query(f"SELECT postona_ai.x_quota_claim_v2({me},{key()},'ai_generated')->>'code';"), 'PLAN_X_DAILY_LIMIT', 'held-until-commit')
            conn.query('COMMIT;')
            eq(count(), 4, 'one-returned')
        # A fresh manual post uses the returned slot and another request refuses.
        vacant = begin_check(True)
        eq(api.query(record(True, vacant, 'published', 'PUBLISHED')), 'published', 'manual-replacement')
        eq(count(), 5, 'manual-replacement-filled')
        age(index)
        index += 1
        # Compare a genuine release with an independent new preflight. Both transactions overlap.
        for fast in (False, True):
            first = begin_check(fast)
            later = begin(not fast)
            held = api if fast else worker
            waiter = worker if fast else api
            held.query("BEGIN;")
            eq(held.query(record(fast, first, "failed_before_send", okCodes[0])), 'failed_before_send', 'release-first')
            waiter.send(pre(not fast, later))
            held.query("COMMIT;")
            eq(waiter.receive(timeout=6), "OK", 'neighbour-admitted')
            eq(count(), 1, 'one-neighbour')
            eq(waiter.query(record(not fast, later, 'failed_before_send', okCodes[0])), 'failed_before_send', 'neighbour-returned')
            eq(count(), 0, 'two-distinct-returns')

        # Only G3 owns the AI row. Put an authentic AI reservation and its own slot
        # through both transitions under the actual owner role. No outbound client.
        before = begin_check(False)
        br = person['brand']
        seed = before[0]
        aid = key()
        ai = cli("generated")
        ai.query(f"""SELECT postona_ai.insert_reservation_v2({me},{lit(br)},'x',{account},{key()},{aid},clock_timestamp()+interval '1 hour','synthetic AI',
                   (SELECT bound_lifecycle_version FROM {leased} WHERE id={seed}));
                   SET ROLE postona_ai_g3_owner;""")
        ai.query(f"""UPDATE {leased} SET status='claimed',claimed_by='ai',lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+interval '90s' WHERE id={aid};""")
        eq(ai.query(f"SELECT postona_ai.x_quota_claim_v2({me},{aid},'ai_generated')->>'code';"), 'ok', 'ai-slot')
        fingerprint = lambda:obs.query(f"SELECT md5(to_jsonb(q)::text) FROM {journal} q WHERE reservation_id={aid};")
        snap = fingerprint()
        assert snap
        for state in ['planned', 'failed']:
            ai.query(f"BEGIN;UPDATE {leased} SET status='{state}',outcome_code='{okCodes[0]}' WHERE id={aid};")
            eq(ai.query(f"SELECT md5(to_jsonb(q)::text) FROM {journal} q WHERE reservation_id={aid};"), snap, 'ai-same')
            ai.query("ROLLBACK;")
        ai.query(f"UPDATE {leased} SET status='failed',outcome_code='{okCodes[1]}' WHERE id={aid};")
        eq(fingerprint(), snap, 'ai-fixed')
        eq(worker.query(record(False, before, 'failed_before_send', okCodes[1])), 'failed_before_send', 'manual-with-ai')
        eq(count(), 1, 'ai-unchanged')
        age(index)
        index += 1
        self.result["B3/B6"] = {"double_finish": "PASS", "uncommitted_release": "PASS", "overlap": "PASS", "replacement": "PASS"}
        self.result["B7-ai"] = 'PASS'
        self.save()

        # Verify rollback of the whole record if accounting cannot take its lock.
        serviceWatch = cli("watcher")
        hold = begin_check(False)
        with cli('blocked-trigger', a.WORKER) as blocked:
            obs.query(f"BEGIN;SELECT slot_no FROM {journal} WHERE reservation_id={hold[0]} FOR UPDATE;")
            blocked.send(record(False, hold, 'failed_before_send', okCodes[0]))
            wait_for_lock(serviceWatch, blocked, obs)
            try:
                blocked.receive(timeout=8)
                raise AssertionError('timeout-swallowed')
            except RuntimeError:
                assert 'lock timeout' in (self.logs / 'blocked-trigger.log.stderr').read_text()
            obs.query("COMMIT;")
        eq(obs.query(f"SELECT status FROM {leased} WHERE id={hold[0]};"), 'claimed', 'terminal-record-rolled-back')
        eq(quota(hold[0]), 'used', 'timed-out-claim-kept')
        obs.query(f"UPDATE {leased} SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id={hold[0]};")
        eq(worker.query(record(False, hold, 'failed_before_send', okCodes[0])), 'lease_lost', 'late-failure-fenced')
        eq(quota(hold[0]), 'used', 'no-after-timeout-credit')
        age(index)
        index += 1
        self.result['lock_timeout'] = 'ROLLBACK_THEN_UNCERTAIN_SLOT_HELD'
        self.save()
        # A synthetic trigger target enables impossible mixed rows without weakening any
        # real role or production constraint. The exact WHEN and function are copied.
        install = (core / '21_m9_manual_quota_release.sql').read_text()
        predicate = install.split('FOR EACH ROW WHEN (')[1].split(')\nEXECUTE FUNCTION')[0]
        body = install.split('CREATE FUNCTION')[1].split('END $$;', 1)[0] + 'END $$;'
        function_sql = "CREATE FUNCTION " + body

        def unit(variant, when, definition):
            with self.db('controls-' + variant) as ctl:
                ctl.query("BEGIN;SET LOCAL lock_timeout='3s';")
                ctl.query(f"""CREATE TEMP TABLE h1_claim AS SELECT id,user_id,origin,status,ai_run_id,outcome_code FROM {leased} WITH NO DATA;
                     {definition.replace('postona_ai.x_manual_quota_release_v2()','pg_temp.test_release()')}
                     CREATE TRIGGER h1_check AFTER UPDATE OF status ON h1_claim FOR EACH ROW WHEN ({when})
                       EXECUTE FUNCTION pg_temp.test_release();""")
                # Each assertion has a positive and one independent negative control.
                if variant == "no-21":
                    ctl.query("DROP TRIGGER h1_check ON h1_claim;")
                tests = [
                    ('permit', 'manual_now', 'failed', okCodes[0], None, False, False, okCodes[0]),
                    ('code', 'manual_now', 'failed', 'X_REJECTED_429', None, False, False, 'active'),
                    ('ai', 'manual_scheduled', 'failed', okCodes[0], 'run', False, False, 'active'),
                    ('ai-return', 'manual_scheduled', 'planned', okCodes[0], 'run', False, False, 'active'),
                    ('once', 'manual_now', 'failed', okCodes[0], None, True, False, 'already'),
                    ('once-return', 'manual_scheduled', 'planned', None, None, True, False, 'already'),
                    ('foreign', 'manual_now', 'failed', okCodes[1], None, False, True, 'active'),
                    ('origin', 'ai_generated', 'planned', None, None, False, False, 'active'),
                    ('origin-2', 'ai_generated', 'failed', okCodes[0], None, False, False, 'active'),
                    ('remove', 'manual_scheduled', 'planned', None, None, False, False, 'gone'),
                ]
                failures = []
                for label, origin, state, reason, ai_ref, returned, foreign, expected in tests:
                    uid = t(str(uuid4()))
                    code = 'NULL' if reason is None else lit(reason)
                    user = t(self.fixture_data['other']['user']) if foreign else me
                    oldrelease = 'now()' if returned else 'NULL'
                    oldreason = "'already'" if returned else 'NULL'
                    ref = key() if ai_ref else 'NULL'
                    verdict = ctl.query(f"""SAVEPOINT unit;
                         INSERT INTO {journal}(user_id,jst_date,reservation_id,origin,claimed_at,slot_no,released_at,release_reason)
                          VALUES({user},current_date-100,{uid},'{origin}',now()-interval '100 days',1,{oldrelease},{oldreason});
                         INSERT INTO h1_claim VALUES({uid},{me},'user_authored','claimed',{ref},NULL);
                         UPDATE h1_claim SET status='{state}',outcome_code={code} WHERE id={uid};
                         SELECT coalesce((SELECT coalesce(release_reason,'active') FROM {journal} WHERE reservation_id={uid}),'gone');
                         ROLLBACK TO unit;RELEASE unit;""")
                    if verdict != expected:
                        failures.append(label)
                ctl.query("ROLLBACK;")
                return failures
        # Change exactly one guard per variant. A failure with any other label
        # must fail the harness too, even if the required failure was observed.
        controls = {'control': (predicate, function_sql, []),
          'no-21': (predicate, function_sql, ['permit', 'remove']),
          'allowlist': (predicate, function_sql.replace("NEW.outcome_code IN (", "NEW.outcome_code IN ('X_REJECTED_429',"), ['code']),
          'ai-run': (re.sub("AND OLD.ai_run_id IS NULL AND NEW.ai_run_id IS NULL", "", predicate), function_sql, ['ai', 'ai-return']),
          'already': (predicate, function_sql.replace("AND released_at IS NULL", ""), ['once', 'once-return'])}
        for change, (when, sql, expected) in controls.items():
            eq(unit(change, when, sql), expected, 'control-' + change)
            self.result.setdefault('B8', {})[change] = expected or 'PASS'
        self.save()
        # Day separation: the only guard is the exact claim, not the wall clock.
        late = begin_check(False)
        obs.query(f"UPDATE {journal} SET jst_date=jst_date-79,claimed_at=claimed_at-interval '79 days' WHERE reservation_id={late[0]};")
        fill(5)
        eq(worker.query(record(False, late, 'failed_before_send', okCodes[0])), 'failed_before_send', 'midnight-release')
        eq(visible(), 5, 'full-today-even-after-yesterday')
        eq(quota(late[0]), okCodes[0], 'yesterday-tombstone')
        age(index)
        index += 1
        # Show the provider boundary in the real Threads state machine. X ledger remains identical.
        root_thread = key()
        with cli('threads-only') as td:
            aid_body = f"""SELECT postona_ai.insert_reservation_v2({me},{lit(person['brand'])},'threads',{lit(person['threads'])},{key()},{root_thread},
                  clock_timestamp()+interval '5 hours','synthetic Threads',(SELECT bound_lifecycle_version FROM {leased} WHERE user_id={me} LIMIT 1));
                  SET ROLE postona_ai_g3_owner;"""
            td.query(aid_body)
            digest = f"select md5(jsonb_agg(to_jsonb(q) order by reservation_id)::text) FROM {journal} q WHERE user_id={me};"
            mark = obs.query(digest)
            td.query(f"""UPDATE postona_threads_resv.reservations SET status='claimed',claimed_by='postona_ai_v2',lease_token=gen_random_uuid(),lease_expires_at=now()+interval '80s',bound_generation=repeat('1',64) WHERE id={root_thread};
                UPDATE postona_threads_resv.reservations SET status='failed',lease_token=NULL,lease_expires_at=NULL,outcome_code='{okCodes[0]}' WHERE id={root_thread};""")
            eq(obs.query(digest), mark, 'threads-no-drift')
            eq(obs.query("SELECT count(*) FROM pg_trigger WHERE tgrelid='postona_threads_resv.reservations'::regclass AND tgfoid='postona_ai.x_manual_quota_release_v2()'::regprocedure;"), '0', 'threads-no-trigger')
        self.result['B7-threads'] = 'PASS'

        # SQL 17/18 service entry and quota erasure under the normal service actor.
        # Each race starts from an active synthetic workspace and ends inside a rollback.
        eraser = cli('service')
        service = cli('service-observer')

        def start_end():
            eraser.query('BEGIN;SET LOCAL ROLE service_role;')
            op = lit(eraser.query(f"SELECT public.begin_service_deletion({me},'x_autopost')->>'operation_id';")) + "::uuid"
            lease = lit(eraser.query(f"SELECT public.claim_service_deletion({me},'x_autopost',{op})->>'lease';")) + "::uuid"
            eq(eraser.query(f"SELECT public.record_owned_service_deletion_provider_result({me},'x_autopost',{op},{lease},'x','done')->>'status';"), 'recorded', 'service-result')
        erase = f"SELECT public.postona_ai_service_end_erase({me})->>'code';"
        race = begin_check(False)
        worker.query('BEGIN;')
        eq(worker.query(record(False, race, 'failed_before_send', okCodes[0])), 'failed_before_send', 'finish-before-end')
        start_end()
        eraser.send(erase)
        wait_for_lock(service, eraser, worker)
        worker.query("COMMIT;")
        eq(eraser.receive(timeout=7), 'POSTONA_RESERVATIONS_REMAIN', 'manual-cleanup-required')
        # The SQL18 eraser requires the caller to clean up finished manual rows.
        eraser.query(f"RESET ROLE; DELETE FROM {leased} WHERE user_id={me}; DELETE FROM postona_threads_resv.reservations WHERE user_id={me};")
        eq(eraser.query(f"SELECT count(*) FROM {leased} WHERE user_id={me};"), '0', 'service-empty-x')
        eq(eraser.query(f"RESET ROLE; SET LOCAL ROLE service_role; SELECT public.postona_ai_service_end_erase({me})->>'code';"), 'ok', 'erase-replayed')
        eraser.query("ROLLBACK;")
        eq(quota(race[0]), okCodes[0], 'end-isolated')
        eq(count(), 0, 'end-no-extra')
        # The other order: quota cleanup has not seen the finish yet and sees the
        # real SQL18 remaining-reservations guard. It cannot grant a second return.
        newrow = begin_check(False)
        start_end()
        eq(eraser.query(erase), 'POSTONA_RESERVATIONS_REMAIN', 'end-check-first')
        worker.send(record(False, newrow, 'failed_before_send', okCodes[1]))
        # Refusal may already have rolled back the inner row locks.
        eraser.query("ROLLBACK;")
        eq(worker.receive(timeout=6), 'failed_before_send', 'finish-after-end-attempt')
        eq(count(), 0, 'end-first-no-overrelease')
        self.result['B3/B6']['end-both-orders'] = 'PASS'
        self.save()
