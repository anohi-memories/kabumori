"""Synthetic input only. No database or network access."""
import json
import subprocess
import sys
from pathlib import Path
import unittest

TOOL = Path(__file__).resolve().parents[3] / 'docs/postona/m7/readonly-check/check-output'


def shape(value, table='social_account_oauth_states', column='redirect_uri'):
    tables = {name: {'status': 'absent'} for name in (
        'brands', 'brand_settings', 'social_accounts', 'social_account_oauth_states',
        'daily_content_plans', 'published_content_fingerprints', 'scheduled_posts',
        'posting_windows', 'publish_claims', 'post_execution_logs',
    )}
    tables[table] = {
        'status': 'present', 'schema': 'public', 'name': table, 'kind': 'r',
        'owner': 'fixture', 'persistence': 'p', 'access_method': 'heap', 'options': None,
        'rls_enabled': True, 'rls_forced': False, 'replica_identity': 'd',
        'partition_key': None, 'partition_bound': None, 'parents': [],
        'columns': [
            {'name': name, 'type': 'text', 'nullable': True, 'default_expression': expr,
             'identity': '', 'generated': '', 'collation': None, 'acl': [], 'sequences': []}
            for name, expr in [('id', None), (column, value)]
        ],
        'constraints': [], 'indexes': [], 'policies': [], 'triggers': [],
        'acl': [], 'acl_uses_default': True,
    }
    return {
        'stage': 'catalog', 'server_version_num': 170000, 'preflight': {}, 'extensions': {},
        'base_tables': tables, 'other_relations': {}, 'functions': {}, 'roles': {},
        'migration_history': {'status': 'absent', 'versions': []}, 'same_ai_schema_owner': False,
    }


class OutputTest(unittest.TestCase):
    def run_check(self, raw, status):
        data = json.dumps(raw) if not isinstance(raw, str) else raw
        result = subprocess.run([sys.executable, '-I', '-B', TOOL], input=data, capture_output=True, text=True)
        self.assertEqual(result.returncode, status)
        self.assertEqual(result.stdout, '' if status else 'OK\n')
        return result.stderr.strip()

    def test_default(self):
        for value in ["'postona-synthetic://no-echo'::text", "'https://fake.invalid/marker'"]:
            self.assertEqual(self.run_check(shape(value), 1),
                             'STOP: social_account_oauth_states.redirect_uri 初期値がURL形式')

    def test_untrusted_identifiers_and_shape(self):
        marker = 'test-only@fixture.invalid'
        cases = [shape('https://fake.invalid/', column=marker), shape('https://fake.invalid/', table=marker),
                 {marker: 3}, {'other':shape('https://fake.invalid/')}, shape(marker),
                 shape('https://fake.invalid/',column='bad\ncolumn')]
        for case in cases:
            message = self.run_check(case,1)
            self.assertTrue(message.startswith('STOP: sensitive pattern at $'))
            for s in ['fixture.invalid', 'fake.invalid', 'redirect_uri','social_account_oauth_states']:
                self.assertNotIn(s, message)

    def test_fail_closed(self):
        for value in ['{"a":0,"a":1}', 'null', '{"a": NaN}', '{']:
            self.run_check(value,2)
        self.run_check(shape(None),0)
        partial = shape(None)
        del partial['roles']
        self.assertTrue(self.run_check(partial, 1).startswith('STOP:'))
        self.assertTrue(self.run_check(dict(shape(None), unknown=1), 1).startswith('STOP:'))
        for value in ['00112233-4455-6677-8899-aabbccddeeff','ghp_'+'a'*28,'https://fake.invalid']:
            record = shape(None)
            record['preflight']['fixture'] = value
            for case in (record, {'x':[value]}):
                message = self.run_check(case, 1)
                self.assertTrue(message.startswith('STOP: sensitive pattern at $'))
                self.assertNotIn(value, message)
        counts = {'stage': 'counts', 'relation': 'public.scheduled_posts', 'status': 'present',
                  'counts': {'null_scope': 0, 'running': 1}}
        self.run_check(counts, 0)
        counts['counts']['running'] = 12345678901
        self.assertNotIn('12345678901', self.run_check(counts, 1))


if __name__ == '__main__':
    unittest.main()
