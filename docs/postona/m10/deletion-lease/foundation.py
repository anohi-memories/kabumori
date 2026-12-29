#!/usr/bin/env python3
"""H1/32. Disposable PostgreSQL, synthetic records, same cut points as H1/30."""
from collections import Counter
import hashlib
import importlib.util
import json
import re
import sys
import traceback
from contextlib import ExitStack
from pathlib import Path
from uuid import uuid4
from datetime import datetime
from zoneinfo import ZoneInfo

assert sys.flags.isolated and __debug__
repo = Path.cwd()
docs = repo / 'docs/postona'
folder = Path(sys.argv[2]).resolve()
assert folder.parent == Path.home() / 'Developer/postona-pg17-runs'
spec = importlib.util.spec_from_file_location("manual", docs / 'm9/manual-quota/run.py')
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)
pg = helper.harness
owner = helper.owner
m4 = helper.m.previous.m4
a = m4.fixture
guard = repo / 'supabase/candidates/postona_account_identity_guard/001_account_identity_guard.sql'
assert (repo / 'supabase/functions/account-delete/lifecycle_logic.ts').is_file()
from m8 import Session, lit
from session import wait_for_lock

def uid(x):
    return lit(x) + '::uuid'

def parse(data):
    return json.loads(data or 'null')

def eq(actual, expected, key):
    if expected != actual:
        val = str(actual) if re.fullmatch('[A-Z_a-z0-9-]{1,56}', str(actual)) else 'mismatch'
        raise AssertionError(key + ' got ' + val)

def call(db, fn, args='', expect=None, key='status'):
    out = parse(db.query(f"SELECT public.{fn}({args})::text;"))
    if expect is not None:
        eq(out.get(key), expect, fn)
    return out

candidate = repo / 'supabase/candidates/postona_ai_v2'
up = candidate / '24_m10_owned_cleanup.sql'
down = candidate / 'down/24_m10_owned_cleanup_down.sql'
threads = 'cleanup_threads_provider_footprint'
erase = 'postona_ai_service_end_erase'
withdraw = 'withdraw_owned_kabumori_service'
refused = 'LEASE_NOT_HELD'
current_007 = 'bcbfe29027537dcc718de008e99c5b2dfe881ea255143d94714548f482d290ca'

def owned_args(ctx):
    # The first fields are user, service, operation and lease. The RPC fixes the service.
    user, _, operation, lease = ctx['owner'].split(',')
    parent = ctx['parent'].split(',')[1:] if ctx['parent'] else ['NULL::uuid', 'NULL::uuid']
    return ','.join([user, operation, lease, *parent])


class Finished(Exception):
    pass

class Foundation(pg.Run):
    def execute_contract(self):
        import subprocess, os
        self.result.update(test_sha=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(), suites={}, posts=0)
        self.save()
        for name in sys.argv[3:]:
            assert name in ('lifecycle' ,'core_fence','deletion_completion','service_deletion','service_start_intent')
            assert self.socket.is_absolute() and self.socket.parent==Path('/tmp').resolve()
            path = repo / 'supabase/tests' / ('common_account_' + name + '_run.sh')
            env = dict(pg.ENV, CAL_PGHOST=str(self.socket), CAL_PGPORT=str(helper.port),
                       CAL_PGSUPER='postgres', PSQL=str(pg.PG / 'psql'), PG_DUMP=str(pg.PG / 'pg_dump'))
            env['PATH'] = str(pg.PG)+':'+env['PATH']
            env['DENO_DIR']=str(Path.home()/"Developer/postona-deno-cache")
            env['DENO_NO_UPDATE_CHECK']='1'
            env['PATH']=str(Path(subprocess.check_output(['which','deno']).decode().strip()).parent)+':'+env['PATH']
            if name=='core_fence':
                # The app harness opens a TCP listener. Keep that network lane off.
                env['CAL_CORE_FENCE_SECTIONS']='preflight,exact,static,behavior,races,failclosed,rollback'
                env['DENO_NO_PROMPT']='1'
                wrapper = self.root/'tools'
                wrapper.mkdir()
                b=wrapper/'deno'
                deno=subprocess.check_output(['which','deno']).decode().strip()
                assert Path(deno).is_absolute()
                b.write_text('#!/bin/sh\nset -eu\ntest "$1" = test\nshift\nexec "'+deno+'" test --cached-only --deny-net "$@"\n')
                b.chmod(0o700)
                env['PATH']=str(wrapper)+':'+env['PATH']
            record = {'source_sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'status':'RUNNING'}
            if name=='core_fence':
                record['sections']=env['CAL_CORE_FENCE_SECTIONS']
                record['excluded']=['e2e: old migration fixture','app: local TCP fixture']
            self.result['suites'][name]=record
            self.save()
            try:
                with (self.logs / (name+'.log')).open('x') as sink:
                    result=subprocess.run(['/bin/bash',str(path)],stdin=subprocess.DEVNULL,
                                          stdout=sink,stderr=subprocess.STDOUT,env=env,timeout=180)
                record['status']='PASS' if result.returncode==0 else 'FAIL'
            except subprocess.TimeoutExpired:
                record['status']='TIMEOUT'
            self.save()
        assert all(x['status']=='PASS' for x in self.result['suites'].values())

if __name__ == '__main__':
    assert re.fullmatch(r'[a-zA-Z0-9_-]+', sys.argv[1])
    root = folder / sys.argv[1]
    assert not root.exists() and not root.is_symlink() and not folder.is_symlink()
    now = datetime.now(ZoneInfo('Asia/Tokyo'))
    assert 10 <= now.hour * 60 + now.minute < 1430
    helper.start_world(root)
    sys.exit(Foundation(helper.run_args(None), [], [], [], {}).execute())
