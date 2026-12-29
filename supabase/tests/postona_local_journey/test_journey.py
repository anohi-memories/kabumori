"""Offline contract and negative controls. No container or Simulator."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parent))
import config as c
import guard as g
import runtime as r
import simulator as ui
import world as w


class Journey(unittest.TestCase):
    def test_local(self):
        self.assertEqual(c.BASE,'http://127.0.0.1:55721')
        self.assertEqual(c.BASE,'http://'+c.HOST+':'+str(c.PORT))
        self.assertEqual(len(c.settings()),6)
        self.assertNotIn('0.0.0.0',c.kong())
        for path in ['/auth/v1/../outside','https://example.invalid','//example.invalid','/auth/v1/\n']:
            with self.assertRaises(g.Stop):
                r.request(None,'POST',path)

    def test_disposable(self):
        patches=ui.changes()
        self.assertEqual(len(patches),4)
        self.assertEqual(w.source(ui.APP+'src/app/manual-publish.tsx',w.REF).decode().count(
            next(l for l in (w.HERE/'manual.ts').read_text().splitlines() if l.startswith('const REFRESH_MESSAGE ='))),1)
        for path,copy in patches.items():
            self.assertNotEqual(copy,w.source(path,w.REF).decode())
            self.assertTrue(c.BASE in copy or 'APP_ENABLED = true' in copy)

    def test_stage_order(self):
        session=ui.Flow(None)
        for name in ('/finish','/withdraw','/api','/generate','/check','/login','/connect','/enroll',
                     '/register?next=external','//register','/api/../finish'):
            with self.assertRaises(g.Stop):
                session.step(name,{})
        self.assertEqual(session.position,0)
        self.assertFalse(session.complete)

    def test_ownership(self):
        s=g.Stack({})
        with patch.object(s,'machine',side_effect=AssertionError):
            s.cleanup()
        self.assertFalse(s.finish['started_by_h4'])
        self.assertEqual(s.finish['own_removed'],0)

    def test_eighth_candidate(self):
        world = w.verify()
        self.assertEqual(world['server'],w.REF)
        self.assertEqual(world['tree'],w.LOCK['tree'])
        self.assertEqual(world['world_steps'],108)
        self.assertEqual([n for n,_ in list(w.step_world())[-27:]],[f'{i:02}' for i in range(1,28)])

    def test_manual_principal_after_observation(self):
        _,seed=w.synthetic_x('00000000-0000-4000-8000-000000000002','b')
        self.assertIn('-b@example.invalid',seed)
        with self.assertRaises(ValueError):
            w.synthetic_x('00000000-0000-4000-8000-000000000002','z')

    def test_manual_trial_matches_sql08(self):
        import re,hashlib
        brand,seed=w.synthetic_x('00000000-0000-4000-8000-000000000001')
        x='sa_' + hashlib.md5((brand+':x').encode()).hexdigest()[:24]
        self.assertEqual(re.findall(r"vault.create_secret\('[^']+','([^']+)'\)",seed)[:2],
                         [x+'_access_token',x+'_refresh_token'])
        self.assertIn('generation,last_refreshed_at,access_expires_at)',seed)
        self.assertIn("7,now(),now()+interval '1 hour'",seed)

    def test_booking_before_instant(self):
        import manual,inspect
        flow=inspect.getsource(manual.run_manual)
        self.assertLess(flow.index('case.book('),flow.index('case.immediate('))
        self.assertLess(flow.index('case.immediate('),flow.index('case.deliver()'))
        self.assertLess(ui.Flow.steps.index('/book'),ui.Flow.steps.index('/instant'))
        self.assertLess(ui.Flow.steps.index('/instant'),ui.Flow.steps.index('/tick'))

    def test_named_journey_contract(self):
        self.assertEqual(len(r.BASELINE),20)
        self.assertEqual(len(set(r.BASELINE)),20)
        previous=tuple(s for s in r.BASELINE if s!='MANUAL_PAIR_AFTER_PAUSE')
        self.assertEqual(len(previous),19)
        for wrong in (previous,previous+(previous[-1],),r.BASELINE[::-1]):
            with self.assertRaises(g.Stop):
                r.verify_baseline(wrong)
        r.verify_baseline(list(r.BASELINE))

    def test_manual_then_ai_then_expiry(self):
        import inspect
        flow=inspect.getsource(r.journey)
        self.assertLess(flow.index("run_manual(stack"),flow.index("edge('save_with_consent'"))
        self.assertLess(flow.index("worker('send',0)"),flow.index('manual.expire()'))
        self.assertLess(flow.index("manual.expire()"),flow.index("withdraw(stack,session)"))
        self.assertIn('ai_run_id IS NOT NULL',flow)
        self.assertLess(ui.Flow.steps.index('/tick'),ui.Flow.steps.index('/generate'))
        self.assertLess(ui.Flow.steps.index('/check'),ui.Flow.steps.index('/expiry'))
        self.assertEqual(ui.Flow.steps[-2:],('/withdraw','/finish'))

    def test_lock_and_precedence(self):
        world=list(w.step_world())
        after_multi=next(i for i,(label,_) in enumerate(world) if label=='W19')
        self.assertEqual([k for k,_ in world[after_multi:after_multi+3]],['W19','identity-guard','W20'])
        self.assertIn('social_accounts_identity_guard',world[after_multi+1][1])
        self.assertIn('x_manual_quota_release_v2',world[-7][1])
        self.assertIn('check_note_word',world[-6][1])

    def test_x_sequence_and_missing_function(self):
        import checks
        stages=list(w.step_world())
        pos=next(i for i,(label,_) in enumerate(stages) if label=='W68')
        self.assertEqual([k for k,_ in stages[pos:pos+5]],['W68','x015','x017','x018','W69'])
        self.assertNotIn('x016',dict(stages))
        call=[('store.ts',"select "+checks.BOUND+"($1::uuid,$2::uuid)")]
        self.assertEqual(checks.inventory(call,stages),[checks.BOUND])
        with self.assertRaisesRegex(ValueError,checks.BOUND):
            checks.inventory(call,[pair for pair in stages if pair[0]!='x015'])

    def test_rpc_and_direct_negative_controls(self):
        import checks
        t="const RPC_NAMES: Record<string,string> = {first:'outer_probe'};"
        t+=" select postona_ai.new_probe();"
        with self.assertRaisesRegex(ValueError,'postona_ai.new_probe, public.outer_probe'):
            checks.inventory([('mock.ts',t)],[('none','-- create function public.outer_probe()')])
        with self.assertRaisesRegex(ValueError,'public.gone_probe'):
            checks.inventory([('mock.ts',"await rpc('gone_probe',{})")],[
                ('a','create function public.gone_probe() returns void;'),
                ('b','drop function public.gone_probe();')])

    def test_audit_reason_only(self):
        import manual
        rid='00000000-0000-4000-8000-000000000001'
        for raw,want in [('NO_REASON','NO_REASON'),('WORKER_SHUTDOWN','WORKER_SHUTDOWN'),
                         ('mixed receipt','OTHER'),(rid,'OTHER'),('test\nmore','OTHER')]:
            with patch.object(r,'sql',return_value=raw) as q:
                self.assertEqual(manual.release_word(None,rid),want)
                query=q.call_args.args[1]
                self.assertIn("detail->>'reason'",query)
                self.assertNotIn("user_id",query)
                self.assertNotIn("body",query)

    def test_manual_consent_and_slot(self):
        import manual
        key='90000000-0000-4000-8000-000000000001'
        one=manual.single('trial','abc',key)
        self.assertEqual(one['clientRequestId'],key)
        self.assertEqual(one['consent']['contentSha256'],manual.digest('abc'))
        post=manual.booking('trial',1799999999,key)['payload']['items'][0]
        self.assertEqual(post['consent']['content_sha256'],manual.digest(post['body']))
        with self.assertRaises(ValueError):
            manual.single('trial','abc','bad')
        flow=ui.Flow(None)
        for path in ('/instant','/book','/tick','/expiry'):
            with self.assertRaises(g.Stop):
                flow.step(path,{})

    def test_identity(self):
        self.assertIn('example.invalid', w.synthetic_x('00000000-0000-4000-8000-000000000002')[1])
        self.assertIn('127.0.0.1',c.PRIVATE)
        self.assertNotEqual(c.PRIVATE,c.BASE)


class ServerProof(unittest.TestCase):
    def test_sql_pin_is_checked_by_name(self):
        data=w.source(w.THREADS_007)
        with self.assertRaisesRegex(ValueError,'007_postona_threads_reservations.sql'):
            w.candidate_sql(w.THREADS_007,data+b'-- drift',{})
        with self.assertRaisesRegex(ValueError,'other.sql'):
            with patch.object(w,'source',return_value=data):
                w.candidate_sql('other.sql',b'wrong',{})

    def test_socket_errors_and_restart_clear_streak(self):
        from unittest.mock import Mock
        stack=Mock(result={})
        stack.exec.side_effect=[g.Stop('LOCAL_CHECK_FAILED')]+[None]*6
        with patch.object(r,'sql',side_effect=['t|11','t|11',g.Stop('LOCAL_CHECK_FAILED'),'t|12','t|12','t|12']), \
             patch.object(r.time,'sleep') as sleep:
            r.wait_pg(stack)
        self.assertEqual([x['consecutive'] for x in stack.result['pg_ready']],[0,1,2,0,1,2,3])
        self.assertEqual([c.args[0] for c in sleep.call_args_list],[2]*6)

    def test_tcp_never_qualifies(self):
        from unittest.mock import Mock
        with patch.object(r,'sql',return_value='f|123'),self.assertRaisesRegex(g.Stop,'SOCKET_ONLY'):
            r.wait_pg(Mock(result={}))


class ClockStops(unittest.TestCase):
    def test_ac_before_caffeinate(self):
        with patch.object(g,'ac_power',return_value=False),patch.object(g.sp,'Popen') as launch:
            with self.assertRaisesRegex(g.Stop,'AC_REQUIRED'):
                g.Awake({}).start()
            launch.assert_not_called()

    def test_sleep_stops(self):
        a=g.Awake({})
        a.baseline=500
        with patch.object(g.time,'monotonic',return_value=100),patch.object(g.time,'time',return_value=602.01):
            with self.assertRaisesRegex(g.Stop,'HOST_SLEPT'):
                a.elapsed()

    def test_db_drift_stops(self):
        from unittest.mock import Mock
        s=Mock(result={})
        with patch.object(r,'sql',return_value='597.9'),patch.object(r.time,'time',return_value=600):
            with self.assertRaisesRegex(g.Stop,'CLOCK_DRIFT'):
                r.SlotClock(s).observe('before_start')

    def test_due_counts_before_dispatch(self):
        from unittest.mock import Mock
        c=r.SlotClock(Mock(result={}))
        with patch.object(r,'sql',side_effect=['600|2|3|1|5','600|2|3|1']),patch.object(r.time,'time',return_value=600):
            c.observe('pre_send',ledger=True)
            self.assertEqual([c.samples[-1][n] for n in ('x_due','threads_due','manual_due','candidates')],[2,3,1,5])
            with self.assertRaisesRegex(g.Stop,'DUE_COUNT_SHAPE'):
                c.observe('pre_send',ledger=True)

    def test_db_time_controls_wait(self):
        from unittest.mock import Mock
        s=Mock(result={})
        c=r.SlotClock(s)
        with patch.object(c,'observe',side_effect=[600.8,601,601]),patch.object(r.time,'sleep') as wait:
            c.wait_until(Mock(timestamp=lambda:600))
        self.assertAlmostEqual(wait.call_args.args[0],0.2)


if __name__=='__main__':
    unittest.main()
