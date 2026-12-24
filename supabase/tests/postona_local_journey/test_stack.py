import sys
from pathlib import Path
from unittest import TestCase, main
from unittest.mock import call, patch
sys.path.insert(0, str(Path(__file__).resolve().parent))
import guard as g
import world as w
import config


class GuardCase(TestCase):
    def test_ranges_and_window(self):
        def sample(t="20:35",gb=25,mb=12287,free=4096):
            return dict(jst="2026-12-24T"+t+":00+09:00",free_pages_bytes=free*1024**2,disk_bytes=gb*g.GIB,swap_bytes=mb*1024**2)
        g.can_start([sample(mb=n) for n in (8000,8200,8200)])
        for item in (sample(),sample("00:10"),sample("23:49")):
            g.can_start([item]*3)
        for item in (sample("23:50"),sample("00:09"),sample("00:00"),sample(gb=24),sample(mb=12288),sample(free=4095)):
            with self.assertRaises(g.Stop):
                g.can_start([sample()]*2+[item])
        with self.assertRaises(g.Stop):
            g.can_start([sample(mb=n) for n in [1,2,3]])

    def test_pressure_and_plateau(self):
        g.check_pressure({'free_pages_bytes': g.GIB*3//2})
        with self.assertRaises(g.Stop):
            g.check_pressure({'free_pages_bytes': g.GIB*3//2-1})
        stack=g.Stack({})
        stack.started=True
        with patch.object(g,'metrics',return_value={'free_pages_bytes':g.GIB}), patch.object(g,'cli',side_effect=AssertionError):
            with self.assertRaises(g.Stop):
                stack.pod('ps','-q')

    def test_retry_limit(self):
        low=dict(jst="2026-12-25T06:30:00+09:00",disk_bytes=30*g.GIB,
                 swap_bytes=6*g.GIB,free_pages_bytes=g.GIB)
        result={}
        with patch.object(g,'metrics',return_value=low) as measure, patch.object(g.time,'sleep') as delay, \
             patch.object(g.socket,'socket',side_effect=AssertionError):
            with self.assertRaisesRegex(g.Stop,'FREE_PAGES_UNDER_4'):
                g.check_mac(result,'before')
        self.assertEqual(measure.call_count,12)
        self.assertEqual(delay.call_args_list.count(call(600)),3)
        self.assertEqual(len(result['gate_attempts']),4)

    def test_retry_recovers(self):
        now=dict(jst="2026-12-25T07:15:00+09:00",disk_bytes=25*g.GIB,
                 swap_bytes=9*g.GIB,free_pages_bytes=4*g.GIB)
        result={}
        sequence=[dict(now,free_pages_bytes=g.GIB)]*3+[now]*3
        with patch.object(g,'metrics',side_effect=sequence), patch.object(g.time,'sleep') as delay, \
             patch.object(g.socket,'socket') as sock:
            g.check_mac(result,'before')
        self.assertEqual(delay.call_args_list.count(call(600)),1)
        self.assertEqual([a['can_start'] for a in result['gate_attempts']],[False,True])
        sock.return_value.__enter__.return_value.bind.assert_called_once_with((config.HOST,config.PORT))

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
        self.assertIn('walker-a@example.invalid',sql)
        with self.assertRaises(ValueError):
            w.synthetic_x("no-person")


if __name__=='__main__':
    main()
