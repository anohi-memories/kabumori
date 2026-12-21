from copy import deepcopy
from pathlib import Path
import json, unittest
from check import check

ref=json.loads(Path('pinned.json').read_text())
def fp(n): return f'{n:064x}'
base=dict(kind='NON_APPLY_07_98B_SUCCESSOR',
          owner_installation=dict(manifest_sha256=fp(1),isolated_catalog_sha256=fp(2)),
          forward07=dict(sql_sha256=fp(3),caller_sha256=fp(4),owner_manifest_sha256=fp(5),after_catalog_sha256=fp(6)),
          stage12_daily=dict(sql_sha256=fp(7),context_lock_prosrc_sha256=fp(8),writer_manifest_sha256=fp(9)),
          reverse98b=dict(sql_sha256=fp(10),before_catalog_sha256=fp(11),after_catalog_sha256=fp(6),owner_manifest_sha256=fp(5)))
class Gate(unittest.TestCase):
    def test_real_archived_evidence_is_hold(self):
        actual=json.loads(Path('archived.json').read_text())
        self.assertEqual(check(actual,ref)['state'],'HOLD_NON_APPLY')
    def test_remove_each_dependency(self):
        for key in list(base)[1:]:
            with self.subTest(key=key):
                self.assertEqual(check({k:v for k,v in base.items() if k!=key},ref)['state'],'HOLD_NON_APPLY')
    def test_unrelated_restore(self):
        for key in ('owner_manifest_sha256','after_catalog_sha256'):
            with self.subTest(key=key):
                b=deepcopy(base);b['reverse98b'][key]=fp(999)
                self.assertIn('98b restore owner / target does not match fixed 07',check(b,ref)['missing'])
    def test_partial12_and_initializer_substitution(self):
        b=deepcopy(base); b['stage12_daily']['sql_sha256']=ref['review_sql']['sha256']
        b['owner_installation']['manifest_sha256']=b['forward07']['owner_manifest_sha256']
        self.assertEqual(len(check(b,ref)['missing']),2)
    def test_even_complete_shape_is_never_permission(self):
        b=deepcopy(base);b['authorizes_execution']=True
        self.assertEqual(check(b,ref),dict(state='SHAPE_ONLY_REVIEW_REQUIRED',authorizes_execution=False,missing=[]))
