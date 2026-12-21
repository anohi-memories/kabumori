#!/usr/bin/env python3
"""Executable checks of the independent recovery oracle, including N4."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'concurrency'))
from recovery import SaveRecovery


class RecoveryTest(unittest.TestCase):
    def setUp(self):
        self.calls=[]
        self.recovery=SaveRecovery('42','original request')

    def retry(self,*args):
        self.calls.append(args)

    def test_committed(self):
        self.assertEqual(self.recovery.decide('committed',True,self.retry),'recover')
        self.assertEqual(self.recovery.decide('committed',False,self.retry),'committed_missing')
        self.assertEqual(self.calls,[])

    def test_aborted_once(self):
        self.assertEqual(self.recovery.decide('aborted',False,self.retry),'retried')
        self.assertEqual(self.recovery.decide('aborted',False,self.retry),'manual')
        self.assertEqual(self.calls,[('original request','42')])

    def test_unknown(self):
        for status in (None,'','unknown'):
            self.assertEqual(self.recovery.decide(status,False,self.retry),'manual')
        self.assertEqual(self.calls,[])

    def assert_in_progress(self,action):
        self.assertEqual(action('in progress',False,self.retry),'wait')
        self.assertEqual(self.calls,[])

    def test_in_progress(self):
        self.assert_in_progress(self.recovery.decide)

    def test_n4_mutant_detected(self):
        def broken(status,visible,retry):
            if not visible:
                retry('original request','42')
                return 'retried'
            return 'recover'
        with self.assertRaises(AssertionError):
            self.assert_in_progress(broken)
        self.assertEqual(len(self.calls),1)


if __name__=='__main__':
    unittest.main(verbosity=2)
