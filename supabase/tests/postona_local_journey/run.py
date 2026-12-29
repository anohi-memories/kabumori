#!/usr/bin/env python3
"""Only the H4 launch after stage A and B are committed. No target selector."""
import argparse
from datetime import datetime
from pathlib import Path
import hashlib
import json
import os
import signal
import subprocess
import sys
import time
import traceback

import guard as g
import world as w
import runtime

TASK='postona-h4-resume-and-manual-journey-20261229-30'
BASE=Path.home()/'Developer/postona-pg17-runs/h4-local-journey-20261229-30'
ROOT=BASE
PREFIX='supabase/tests/postona_local_journey/'
EXPECTED=frozenset(["test_stack.py","guard.py","edge.ts", "world.py", "config.py", "runtime.py", "README.md", "run.py",
                    "test_journey.py", "versions.json", "checks.py", "manual.ts",
                    "manual.py", "offline_test.ts", "entry.ts", "simulator.py",
                    "screen.tsx", "check.sh","fake.ts","bundle_test.ts","closure_report.py"])


def current():
    g.expect(w.git('branch','--show-current').strip()==b'postona/m10-ai-send-journey','WRONG_SLOT')
    g.expect(not w.git('status','--porcelain','--untracked-files=all'),'WORKSPACE_DIRTY')
    head=w.git('rev-parse','HEAD').decode().strip()
    g.expect(w.REF=='4367c89f89fc890009b8ebd132afaf3e846c22e5', 'WRONG_CANDIDATE')
    merge=w.REF
    g.expect(w.git('rev-list','--parents','-1',merge).decode().split()==
             [merge,'d4395295f995fc2322e2d548b20bd4c72ed7578d','35742ee46261acfb45124602c8e216f04e10d061'],'MERGE_PARENTS')
    g.expect(w.git('rev-parse','postona/m11-candidate9').decode().strip()==w.REF,'FIXED_REF')
    chain=w.git('rev-list','--first-parent','--max-count=10',head).decode().splitlines()
    g.expect(merge in chain[1:],'M11_CANDIDATE9_MERGE')
    for trial in chain[:chain.index(merge)]:
        g.expect(len(w.git('rev-list','--parents','-1',trial).split())==2,'NO_MERGES')
        delta=w.git('diff-tree','--no-commit-id','--name-only','-r',trial).decode().splitlines()
        g.expect(delta and set(delta)<={PREFIX+name for name in EXPECTED},'TRIAL_FILE_SCOPE')
    names=w.git('diff','--name-only',w.REF,head).decode().splitlines()
    g.expect(bool(names) and set(names)<={PREFIX+n for n in EXPECTED},'FILE_SCOPE')
    return head


def snapshot(out,name,data):
    with (out/name).open('x') as f:
        json.dump(data,f,indent=2,ensure_ascii=False)
        f.write('\n')


def collect(out):
    # Re-check the program hashes after the commit. Images are checked only in preflight.
    report=json.loads((out/'static.json').read_text())
    g.expect(report['server']==w.REF,'VERSION_DRIFT')
    import checks
    g.expect(w.verify()['sql_sources']==report['sql_sources'],'SQL_SOURCE_DRIFT')
    calls=checks.match_sql(out/'work/original',w.step_world())
    g.expect(calls==report['entry_functions'],'FUNCTION_SCOPE_CHANGED')
    for name,expected in report['static_files'].items():
        g.expect(Path(name).name==name and hashlib.sha256((w.HERE/name).read_bytes()).hexdigest()==expected,
                 'SCRIPT_DRIFT')
    pack=out/'work/offline'
    manifest=json.loads((out/'work/status').read_text())
    g.expect(manifest['test']=='PASS' and manifest['lock']==w.REF,'A_NOT_VERIFIED')
    hashes={str(p.relative_to(pack)):hashlib.sha256(p.read_bytes()).hexdigest()
            for p in pack.rglob('*') if p.is_file() and not p.is_symlink()}
    g.expect(not any(p.is_symlink() for p in pack.rglob('*')) and hashes==manifest['files'],
             'EDGE_BUNDLE_CHANGED')
    return report


def execute(phase):
    if os.geteuid()==0:
        raise g.Stop('USER_MACHINE_ONLY')
    os.umask(0o077)
    if ROOT.is_symlink() or not ROOT.is_dir() or ROOT.resolve()!=ROOT or ROOT.stat().st_uid!=os.geteuid():
        raise g.Stop('RESULT_LOCATION')
    out=ROOT/('stage'+str(phase))
    g.expect(not out.exists(),'ATTEMPT_ALREADY_EXISTS')
    out.mkdir(mode=0o700)
    r={'task_id':TASK,'phase':phase,'status':'NOT_RUN','production':'NO_GO','network':'NOT_STARTED',
       'application':'NOT_RUN','assertions':[]}
    stack=g.Stack(r)
    power=g.Awake(r)
    stage='initial'
    try:
        r['head']=current()
        stage='sql_inventory'
        r['sql_sources']=w.verify()['sql_sources']
        stage='gate'
        power.check()
        g.check_mac(r,'before')
        stage='preflight'
        r.update(collect(ROOT))
        with g.exclusive():
            for sig in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP):
                signal.signal(sig,lambda *a: (_ for _ in ()).throw(g.Stop('INTERRUPTED')))
            try:
                power.start()
                stack.power=power
                power.check()
                stack.preflight()
                power.check()
                stage='stack'
                stack.check_pressure()
                runtime.initialize(stack,ROOT)
                r['network']='LOOPBACK_ONLY'
                stage='install'
                runtime.install(stack)
                stage='journey'
                runtime.ai_journey(stack)
                r['status']='PASS'
            finally:
                for sig in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP):
                    signal.signal(sig,signal.SIG_IGN)
                try:
                    stack.cleanup()
                finally:
                    power.close()
                g.expect(stack.finish.get('socket_removed',True) and stack.finish['own_removed']==len(stack.ids)
                         and stack.finish['machine'] in
                         ('untouched','stopped','held_busy'),'CLEANUP_PENDING')
    except BaseException as exc:
        r['status']='NOT_RUN' if stage in ('initial','sql_inventory','gate','preflight') and not stack.ids else 'FAIL'
        if isinstance(exc,ValueError) and str(exc).startswith(('SQL_DRIFT: ', 'THREADS_007_HASH: ','manifest: ','W59_FILE: ')):
            r['sql_mismatch']=str(exc).split(': ',1)[1]
        if isinstance(exc,g.Stop) and str(exc) in ('AC_REQUIRED','HOST_SLEPT','CLOCK_DRIFT','CLOCK_PROBE_SLOW','POWER_UNREADABLE','CAFFEINATE_LOST'):
            r['status']='NOT_RUN'
            r['application']='NOT_RUN'
        r['reason']=str(exc) if isinstance(exc,g.Stop) and str(exc).replace('_','').replace('-','').isalnum() else type(exc).__name__
        r['last_step']=stage
        r['location']=[(Path(a.filename).name,a.lineno) for a in traceback.extract_tb(exc.__traceback__)
                       if Path(a.filename).parent.resolve()==w.HERE][-4:]
    finally:
        try:
            r['after']=g.metrics()
        except Exception:
            r['after']='unreadable'
            r['status']='FAIL'
        r['stage2']='ELIGIBLE' if r['status']=='PASS' else 'NOT_RUN_NEEDS_STAGE1'
        snapshot(out,'RESULT.json',r)
        print('H4',phase,r['status'],r.get('reason',''),out/'RESULT.json')
    return 0 if r['status']=='PASS' else 2


if __name__=='__main__':
    if sys.flags.optimize:
        sys.exit(2)
    os.environ['GIT_NO_LAZY_FETCH']='1'
    parser=argparse.ArgumentParser()
    parser.add_argument('--stage',type=int,choices=(1,),required=True)
    parser.add_argument('--attempt',type=int,choices=(0,1,2),default=0)
    args=parser.parse_args()
    for i in range(args.attempt):
        last=BASE if not i else BASE.with_name(BASE.name+'-r'+str(i))
        previous=json.loads((last/'stage1/RESULT.json').read_text())
        finish=previous['cleanup']
        g.expect(previous['task_id']==TASK and previous['status'] in ('NOT_RUN','FAIL')
                 and finish['machine'] in ('untouched','stopped')
                 and finish.get('own_created',0)==finish.get('own_removed',0)
                 and finish.get('socket_removed',True),'UNCLEAN_OR_COMPLETE')
    if args.attempt:
        ROOT=BASE.with_name(BASE.name+'-r'+str(args.attempt))
    sys.exit(execute(args.stage))
