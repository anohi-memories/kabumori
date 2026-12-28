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

TASK='postona-h4-seventh-journey-20261228-25'
ROOT=Path.home()/'Developer/postona-pg17-runs/h4-local-journey-20261228-25'
PREFIX='supabase/tests/postona_local_journey/'
EXPECTED=frozenset(["edge.ts", "world.py", "config.py", "runtime.py", "README.md", "run.py",
                    "test_journey.py", "versions.json", "checks.py", "manual.ts",
                    "manual.py", "offline_test.ts", "entry.ts", "simulator.py",
                    "screen.tsx", "check.sh","fake.ts","bundle_test.ts"])


def current():
    g.expect(w.git('branch','--show-current').strip()==b'postona/m9-local-journey','WRONG_SLOT')
    g.expect(not w.git('status','--porcelain','--untracked-files=all'),'WORKSPACE_DIRTY')
    head=w.git('rev-parse','HEAD').decode().strip()
    g.expect(w.REF=='070656b1aba884bd6629b5c602398926e73e2a42', 'WRONG_CANDIDATE')
    chain=w.git('rev-list','--first-parent','--max-count=10',head).decode().splitlines()
    integration='24e25b272a0f09656a4d25a30a1923153df66568'
    g.expect(integration in chain[1:] and
             w.git('rev-parse',integration+'^2').decode().strip()==w.REF,'WRONG_MERGE')
    g.expect(w.git('rev-parse',integration+'^1').decode().strip()=='362bea8862537f84ce8cbef908c7ff9bde55a9b5','WRONG_SLOT_BASE')
    for trial in chain[:chain.index(integration)]:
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
    if out.exists():
        first=json.loads((out/'RESULT.json').read_text())
        g.expect(first['head']==current() and first['task_id']==TASK and
                 first.get('reason')=='TimeoutExpired' and
                 first['cleanup']['machine'] in ('untouched','stopped') and
                 first['cleanup'].get('own_created',0)==first['cleanup']['own_removed'] and
                 first['cleanup'].get('socket_removed',True),'NO_RETRY')
        out=ROOT/('stage'+str(phase)+'-timeout-retry')
    out.mkdir(mode=0o700)
    r={'task_id':TASK,'phase':phase,'status':'NOT_RUN','production':'NO_GO','network':'NOT_STARTED',
       'application':'NOT_RUN','assertions':[]}
    stack=g.Stack(r)
    stage='initial'
    try:
        r['head']=current()
        if phase==2:
            prior=ROOT/'stage1-timeout-retry'
            previous=json.loads(((prior if prior.is_dir() else ROOT/'stage1')/'RESULT.json').read_text())
            g.expect(previous['status']=='PASS' and previous['head']==r['head'] and
                     previous['server']==w.REF,'STAGE1_REQUIRED')
        stage='gate'
        g.check_mac(r,'before')
        stage='preflight'
        r.update(collect(ROOT))
        with g.exclusive():
            for sig in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP):
                signal.signal(sig,lambda *a: (_ for _ in ()).throw(g.Stop('INTERRUPTED')))
            try:
                stack.preflight()
                stage='stack'
                stack.check_pressure()
                runtime.initialize(stack,ROOT)
                r['network']='LOOPBACK_ONLY'
                stage='install'
                runtime.install(stack)
                stage='journey'
                if phase==1:
                    runtime.journey(stack)
                else:
                    import simulator
                    simulator.run(stack,ROOT)
                r['status']='PASS'
            finally:
                for sig in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP):
                    signal.signal(sig,signal.SIG_IGN)
                stack.cleanup()
                g.expect(stack.finish.get('socket_removed',True) and stack.finish['own_removed']==len(stack.ids)
                         and stack.finish['machine'] in
                         ('untouched','stopped','held_busy'),'CLEANUP_PENDING')
    except BaseException as exc:
        r['status']='NOT_RUN' if stage in ('initial','gate','preflight') and not stack.ids else 'FAIL'
        r['reason']=str(exc) if isinstance(exc,g.Stop) and str(exc).replace('_','').isalnum() else type(exc).__name__
        r['last_step']=stage
        r['location']=[(Path(a.filename).name,a.lineno) for a in traceback.extract_tb(exc.__traceback__)
                       if Path(a.filename).parent.resolve()==w.HERE][-4:]
    finally:
        try:
            r['after']=g.metrics()
        except Exception:
            r['after']='unreadable'
            r['status']='FAIL'
        if phase==1 and r['status']!='PASS':
            r['stage2']='NOT_RUN_PENDING_STAGE1'
        snapshot(out,'RESULT.json',r)
        print('H4',phase,r['status'],r.get('reason',''),out/'RESULT.json')
    return 0 if r['status']=='PASS' else 2


if __name__=='__main__':
    if sys.flags.optimize:
        sys.exit(2)
    os.environ['GIT_NO_LAZY_FETCH']='1'
    parser=argparse.ArgumentParser()
    parser.add_argument('--stage',type=int,choices=(1,2),required=True)
    sys.exit(execute(parser.parse_args().stage))
