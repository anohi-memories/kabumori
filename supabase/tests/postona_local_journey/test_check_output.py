"""Synthetic input only. No database or network access."""
import json
import subprocess
import sys
from pathlib import Path
import unittest

TOOL = Path(__file__).resolve().parents[3] / 'docs/postona/m7/readonly-check/check-output'


def shape(value, table='social_account_oauth_states', column='redirect_uri'):
    return {'stage': 'catalog', 'base_tables': {
        table: {'columns': [{'name': 'id'}, {'name': column, 'default_expression': value}]}
    }}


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
        for value in ['00112233-4455-6677-8899-aabbccddeeff','ghp_'+'a'*28,'https://fake.invalid']:
            self.assertTrue(self.run_check({'x':[value]},1).startswith('STOP: sensitive pattern at $'))


if __name__ == '__main__':
    unittest.main()
