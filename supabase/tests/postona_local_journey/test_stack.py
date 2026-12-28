import sys
from pathlib import Path
from unittest import TestCase, main
from unittest.mock import call, patch
sys.path.insert(0, str(Path(__file__).resolve().parent))
import guard as g
import world as w
import config


class GuardCase(TestCase):
    def sample(self,t="20:35",**changes):
        values=dict(jst="2026-12-25T"+t+":00+09:00",pressure_level=1,
                    available_percent=60,disk_bytes=25*g.GIB,swap_bytes=12*g.GIB-1,
                    free_pages_bytes=0,compressor_bytes=10*g.GIB,wired_bytes=8*g.GIB,
                    load_avg=[39.99,60,60])
        return {**values,**changes}

    def test_ranges_and_window(self):
        for t in ("00:11","23:19","07:00"):
            g.can_start([self.sample(t)]*3)
        for item in (self.sample("23:20"),self.sample("23:50"),self.sample("00:10"),self.sample("00:00"),
                     self.sample(disk_bytes=25*g.GIB-1), self.sample(swap_bytes=12*g.GIB),
                     self.sample(available_percent=59),self.sample(pressure_level=2),
                     self.sample(pressure_level=4),self.sample(load_avg=[40,1,1])):
            for index in range(3):
                series=[self.sample()]*3
                series[index]=item
                with self.assertRaises(g.Stop):
                    g.can_start(series)
        for seq in [(1,2,3),(1,2,2),(2,1,3),(1,1,2)]:
            with self.assertRaisesRegex(g.Stop,'SWAP_RISING'):
                g.can_start([self.sample(swap_bytes=n) for n in seq])
        for seq in [(3,2,2),(3,2,1),(2,2,2)]:
            g.can_start([self.sample(swap_bytes=n) for n in seq])

    def test_emergency_thresholds(self):
        g.check_pressure(self.sample(swap_bytes=14*g.GIB-1,disk_bytes=20*g.GIB,available_percent=0))
        for changes,reason in [({'swap_bytes':14*g.GIB},'SWAP_AT_LEAST_14'),
                               ({'disk_bytes':20*g.GIB-1},'DISK_UNDER_20'),
                               ({'pressure_level':4},'PRESSURE_CRITICAL')]:
            with self.assertRaisesRegex(g.Stop,reason):
                g.check_pressure(self.sample(**changes))

    def test_three_distinct_samples_and_recovery(self):
        stack=g.Stack({})
        series=[self.sample(available_percent=n) for n in (24,24,25,24,24,24)]
        with patch.object(g,'metrics',side_effect=series) as m, patch.object(g.time,'monotonic',
                side_effect=[0,1,2,3,6,9,12,15]):
            for _ in range(7):
                stack.check_pressure()
            with self.assertRaisesRegex(g.Stop,'AVAILABLE_UNDER_25_SUSTAINED'):
                stack.check_pressure()
            self.assertEqual(m.call_count,6)
        self.assertEqual(stack.result['during'],series)

    def test_pressure_warning_then_single_critical(self):
        stack=g.Stack({})
        with patch.object(g,'metrics',side_effect=[self.sample(pressure_level=2,available_percent=25,
                load_avg=[70,60,50])]*6+[self.sample(pressure_level=4)]):
            for _ in range(6):
                stack.tick()
            with self.assertRaisesRegex(g.Stop,'PRESSURE_CRITICAL'):
                stack.tick()

    def test_growth_from_launch_and_reset(self):
        stack=g.Stack({})
        stack.result['at_launch']=self.sample(swap_bytes=2*g.GIB)
        series=[self.sample(swap_bytes=3*g.GIB+n) for n in (0,1,-1,0,0,0)]
        with patch.object(g,'metrics',side_effect=series):
            for _ in range(5):
                stack.tick()
            with self.assertRaisesRegex(g.Stop,'SWAP_GROWTH_SUSTAINED'):
                stack.tick()

    def test_independent_streaks(self):
        stack=g.Stack({'at_launch':self.sample(swap_bytes=0)})
        series=[self.sample(available_percent=24,swap_bytes=0),self.sample(swap_bytes=g.GIB)]*3
        with patch.object(g,'metrics',side_effect=series):
            for _ in series:
                stack.tick()

    def test_unreadable_values_abort(self):
        for problem in [ValueError(),OSError(),g.sp.TimeoutExpired("sysctl",6)]:
            with patch.object(g,'_sample',side_effect=problem), patch.object(g.time,'sleep') as delay:
                with self.assertRaisesRegex(g.Stop,'UNREADABLE_METRICS'):
                    g.check_mac({},'before')
                delay.assert_not_called()

    def test_no_cli_on_pressure(self):
        stack=g.Stack({})
        stack.started=True
        with patch.object(g,'metrics',return_value=self.sample(pressure_level=4)), patch.object(g,'cli',side_effect=AssertionError):
            with self.assertRaisesRegex(g.Stop,'PRESSURE_CRITICAL'):
                stack.pod('ps','-q')

    def test_alarm_samples_without_worker_polling(self):
        stack=g.Stack({})
        with patch.object(g.signal,'signal') as register, patch.object(g.signal,'setitimer') as timer, \
             patch.object(g,'metrics',return_value=self.sample(pressure_level=2)):
            stack.begin_monitoring()
            timer.assert_called_once_with(g.signal.ITIMER_REAL,3,3)
            tick=register.call_args.args[1]
            stack.check_pressure()
            tick()
            tick()  # Three consecutive warnings, no critical event.
            stack.cleanup()
            timer.assert_called_with(g.signal.ITIMER_REAL,0)
        self.assertEqual(len(stack.result['during']),3)

    def test_retry_limit(self):
        low=dict(jst="2026-12-25T06:30:00+09:00",disk_bytes=30*g.GIB,
                 swap_bytes=6*g.GIB,pressure_level=1,load_avg=[1,1,1],available_percent=59)
        result={}
        with patch.object(g.time,'monotonic',side_effect=[0]+list(range(6,1200,60))), patch.object(g,'metrics',return_value=low) as measure, patch.object(g.time,'sleep') as delay, \
             patch.object(g.socket,'socket',side_effect=AssertionError):
            with self.assertRaisesRegex(g.Stop,'AVAILABLE_UNDER_60'):
                g.check_mac(result,'before')
        self.assertEqual(measure.call_count,63)
        self.assertEqual(delay.call_args_list.count(call(54)),20)
        self.assertEqual(len(result['gate_attempts']),21)

    def test_retry_recovers(self):
        now=dict(jst="2026-12-25T07:15:00+09:00",disk_bytes=25*g.GIB,
                 swap_bytes=9*g.GIB,pressure_level=1,load_avg=[1,1,1],available_percent=60)
        result={}
        sequence=[dict(now,available_percent=59)]*3+[now]*3
        with patch.object(g.time,'monotonic',side_effect=[0,6]), patch.object(g,'metrics',side_effect=sequence), patch.object(g.time,'sleep') as delay, \
             patch.object(g.socket,'socket') as sock:
            g.check_mac(result,'before')
        self.assertEqual(delay.call_args_list.count(call(54)),1)
        self.assertEqual([a['can_start'] for a in result['gate_attempts']],[False,True])
        sock.return_value.__enter__.return_value.bind.assert_called_once_with((config.HOST,config.PORT))

    def test_vault_init_order(self):
        code=(w.HERE/'runtime.py').read_text()
        self.assertIn('shared_preload_libraries=supabase_vault',code)
        self.assertLess(code.index("stack.mount_copy('pg'"),code.index("stack.start('pg')"))
        self.assertIn('VAULT_NOT_PRELOADED',code)
        self.assertNotIn('listen_addresses=127',code)

    def test_workspace_candidate_order(self):
        groups=list(w.step_world())
        keys=[key for key,_ in groups]
        index=keys.index("W35")
        self.assertEqual(keys[index:index+5],["W35","W0_INSTALL","R1_EXECUTE_GRANT","W0_EXECUTE_GRANT","W36"])
        self.assertIn("function public.postona_ensure_my_personal_workspace()",groups[index+1][1])

    def test_managed_vault_seed(self):
        step=dict(w.step_world())['W28'].lower()
        self.assertEqual(step.count('vault.create_secret('),1)
        for operation in ['insert into vault.secrets','create trigger','create table','alter table']:
            self.assertNotIn(operation,step)

    def test_scoped_sql_reason(self):
        fake=g.sp.CompletedProcess(['podman'],3,stdout=b'',stderr=b'psql:<stdin>:42: ERROR:  42501: synthetic value')
        with patch.object(g.sp,'run',return_value=fake):
            with self.assertRaisesRegex(g.Stop,'^PSQL_42501_LINE_42$'):
                g.cli(['podman','--url','unix:///test','exec','psql'])

    def test_missing_is_offline(self):
        stack=g.Stack({})
        with patch.object(stack,'pod',side_effect=AssertionError):
            with self.assertRaisesRegex(g.Stop,'MISSING_IMAGE'):
                stack.check_inventory('')
        self.assertEqual(len(stack.result['missing_parts']),6)
        self.assertEqual(stack.ids,{})

    def test_cleanup_is_scoped(self):
        stack=g.Stack({})
        calls=[]
        own='a'*64
        foreign='b'*64
        stack.ids={'rest':own,'auth':foreign}
        def pod(*args,**kw):
            calls.append(args)
            if args[0]=='inspect':
                return (stack.token if args[-1]==own else 'someone-else').encode()
            return b''
        with patch.object(stack,'machine',side_effect=AssertionError):
            stack.pod=pod
            stack.cleanup()
        self.assertEqual([c for c in calls if c[0]=='rm'],[('rm','--force','--volumes',own)])
        self.assertEqual(stack.finish['own_removed'],1)

    def test_busy_machine(self):
        stack=g.Stack({})
        stack.started=True
        stack.local_socket='test-only'
        stack.pod=lambda *args:b'other'
        with patch.object(stack,'machine',side_effect=AssertionError):
            stack.cleanup()
        self.assertEqual(stack.finish['machine'],'held_busy')

    def test_six_images_or_nothing(self):
        stack=g.Stack({})
        stack.images={'pg':'1'*64}
        with patch.object(stack,'pod',side_effect=AssertionError):
            with self.assertRaises(g.Stop):
                stack.add('pg',{})
        self.assertEqual(stack.ids,{})
        cfg=config.settings()
        self.assertEqual(set(cfg),set(w.LOCK['images']))
        self.assertEqual(len(cfg),6)

    def test_all_images_are_local_by_id(self):
        stack=g.Stack({})
        records={config.PREFIX+tag:format(i,'064x') for i,tag in enumerate(g.IMAGES.values(),1)}
        listing='\n'.join(f'{name} sha256:{digest}' for name,digest in records.items())
        def pod(*args):
            self.assertEqual(args[:2],('image','inspect'))
            self.assertIn(args[-1],records.values())
            return b'linux/arm64'
        stack.pod=pod
        stack.check_inventory(listing)
        self.assertEqual(stack.result['missing_images'],[])
        self.assertEqual(list(stack.images),list(g.IMAGES))

    def test_wrong_architecture(self):
        stack=g.Stack({})
        first=next(iter(g.IMAGES.values()))
        with patch.object(stack,'pod',return_value=b'linux/amd64'):
            with self.assertRaisesRegex(g.Stop,'IMAGE_PLATFORM_'):
                stack.check_inventory(config.PREFIX+first+' '+'a'*64)
        self.assertFalse(stack.ids)

    def test_socket_only(self):
        settings=config.settings()
        self.assertEqual(settings['pg']['PGHOST'],config.PG_SOCKET)
        for part in ('rest','auth','storage'):
            urls=[v for v in settings[part].values() if str(v).startswith('postgres://')]
            self.assertEqual(len(urls),1)
            self.assertTrue(urls[0].endswith('?host='+config.PG_SOCKET))
            self.assertNotIn('127.0.0.1',urls[0])
        self.assertIn('host_type:"socket"',(w.HERE/'edge.ts').read_text())
        self.assertNotIn('tls:',(w.HERE/'edge.ts').read_text())
        self.assertIn("'listen_addresses='",(w.HERE/'runtime.py').read_text())

    def test_foreign_socket_volume(self):
        stack=g.Stack({})
        stack.socket_volume=stack.token+'-pgsock'
        calls=[]
        def pod(*args):
            calls.append(args[:2])
            return b'foreign'
        stack.pod=pod
        stack.cleanup()
        self.assertFalse(stack.finish['socket_removed'])
        self.assertEqual(calls,[('volume','inspect')])

    def test_fake_owner(self):
        brand,sql=w.synthetic_x("00000000-0000-4000-8000-000000000001")
        self.assertIn(brand,sql)
        owned=sql.split("SET LOCAL ROLE postgres;")[1].split("RESET ROLE;")[0]
        self.assertIn("INSERT INTO public.social_accounts",owned)
        self.assertIn("'threads'",owned)
        self.assertNotIn("DISABLE TRIGGER",sql.upper())
        self.assertIn('walker-a@example.invalid',sql)
        with self.assertRaises(ValueError):
            w.synthetic_x("no-person")


if __name__=='__main__':
    main()
