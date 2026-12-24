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
        for path,copy in patches.items():
            self.assertNotEqual(copy,w.source(path,w.LOCK['app']).decode())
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

    def test_identity(self):
        self.assertIn('example.invalid', w.synthetic_x('00000000-0000-4000-8000-000000000002')[1])
        self.assertIn('127.0.0.1',c.PRIVATE)
        self.assertNotEqual(c.PRIVATE,c.BASE)


if __name__=='__main__':
    unittest.main()
