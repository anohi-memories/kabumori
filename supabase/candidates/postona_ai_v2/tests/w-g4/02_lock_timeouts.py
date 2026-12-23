#!/usr/bin/env python3
"""H2 v2.6 timeout proofs using the committed H3 synthetic fixture."""
import json
from pathlib import Path
import subprocess
import sys

socket, port, logs, h3 = sys.argv[1:]
logs, h3 = Path(logs), Path(h3).resolve(strict=True)
pin = 'fca55c615f25438354632f640001e286b8a0ded5'
suite = h3/'supabase/candidates/postona_ai_v2/tests/concurrency'
# The whole small imported test suite and session helper must match the pin.
for path in sorted(suite.glob('*.py')) + [h3/'tools/postona-pg17/concurrency/session.py',
                                          suite.parent/'expected-acl-m2f-g4.json']:
    ref = pin+':'+str(path.relative_to(h3))
    if path.read_bytes() != subprocess.check_output(['git','-C',str(h3),'show',ref]):
        raise RuntimeError('H3 committed fixture mismatch')
sys.path.insert(0,str(suite))
from m2f_cases import M2fTests
from run import code, eq
import fixture
from session import wait_for_lock


class TimeoutTests(M2fTests):
    def begin_timeout(self, observer, provider):
        self.setup(observer,provider+' credential_begin timeout')
        self.start(observer,provider)
        initial = self.ledger(observer,provider)
        eq((initial['outcome'],initial['issued']),('started',False),'initial ledger')
        quota = self.quota_count(observer)
        reservation = self.reservation(provider)
        # An early L7 lock is outside the new exception block. The test-only
        # invocation converts the SQLSTATE to a fixed marker; no DB error text
        # or credential may be emitted. This models the worker boundary.
        with self.connection(fixture.WORLD_OWNER) as blocker, self.connection(self.writer_role) as worker:
            blocker.query('BEGIN;')
            blocker.query(f"SELECT id IS NOT NULL FROM postona_{provider}_resv.reservations WHERE id={reservation} FOR UPDATE;")
            worker.query(f"""
CREATE FUNCTION pg_temp.begin_timeout_probe() RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  PERFORM 1 FROM postona_ai.{provider}_credential_for_ai_start_v2({reservation},'{self.attempt[provider]}'::uuid);
  RETURN 'UNEXPECTED_SUCCESS';
EXCEPTION WHEN lock_not_available THEN RETURN 'LOCK_TIMEOUT';
END $$;
""")
            worker.send('SELECT pg_temp.begin_timeout_probe();')
            wait_for_lock(observer,worker,blocker,2)
            eq(worker.receive(timeout=12),'LOCK_TIMEOUT','credential_begin timeout propagated')
            blocker.query('ROLLBACK;')
            eq(self.ledger(observer,provider),initial,'early timeout preserves ledger')
            eq(self.row(observer,provider)['status'],'claimed','early timeout preserves claim')
            eq(self.quota_count(observer),quota,'early timeout preserves quota')
            actual=json.loads(worker.query(self.credential_probe(provider)))
            eq((actual['code'],actual['token_null'],actual['token_match']),('ok',False,True),'same attempt can acquire once')
            replay=json.loads(worker.query(self.credential_probe(provider)))
            eq((replay['code'],replay['token_null'],replay['generation'],replay['refresh_generation']),
               ('CREDENTIAL_ALREADY_ISSUED',True,None,None),'same attempt cannot acquire twice')
            eq(self.ledger(observer,provider)['issued'],True,'single issuance recorded once')
            eq(self.quota_count(observer),quota,'issuance preserves quota')

    def begin_timeout_x(self, observer):
        self.begin_timeout(observer,'x')

    def begin_timeout_threads(self, observer):
        self.begin_timeout(observer,'threads')


cases = ('source_lock_timeout','source_lock_timeout_threads','begin_timeout_x','begin_timeout_threads')
results = []
for case in cases:
    case_logs = logs/case
    case_logs.mkdir()
    test = TimeoutTests(socket,port,case_logs)
    test.run_case(case)
    results.extend(json.loads((case_logs/'M2-CONCURRENCY.json').read_text()))
(logs/'L9-TIMEOUT-RESULTS.json').write_text(json.dumps(results,indent=2)+'\n')
