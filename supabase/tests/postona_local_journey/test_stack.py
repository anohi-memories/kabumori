import sys
from pathlib import Path
from unittest import TestCase, main
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parent))
import guard as g
import world as w
import config


class GuardCase(TestCase):
    def test_ranges_and_window(self):
        def sample(t="20:35",gb=25,mb=8191):
            return dict(jst="2026-12-24T"+t+":00+09:00",disk_bytes=gb*g.GIB,swap_bytes=mb*1024**2)
        for item in (sample(),sample("00:10"),sample("23:49")):
            g.can_start([item]*3)
        for item in (sample("23:50"),sample("00:09"),sample("00:00"),sample(gb=24),sample(mb=8192)):
            with self.assertRaises(g.Stop):
                g.can_start([sample()]*2+[item])
        with self.assertRaises(g.Stop):
            g.can_start([sample(mb=n) for n in [1,2,3]])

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

    def test_fake_owner(self):
        brand,sql=w.synthetic_x("00000000-0000-4000-8000-000000000001")
        self.assertIn(brand,sql)
        self.assertIn('walker-a@example.invalid',sql)
        with self.assertRaises(ValueError):
            w.synthetic_x("no-person")


if __name__=='__main__':
    main()
