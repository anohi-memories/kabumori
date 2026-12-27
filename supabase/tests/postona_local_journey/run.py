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

TASK='postona-h4-local-environment-run-20261225-20'
ROOT=Path.home()/'Developer/postona-pg17-runs/h4-local-journey-20261225-20'
PREFIX='supabase/tests/postona_local_journey/'
ALLOWED=(PREFIX,'docs/postona/m7/rollout-order.md','docs/postona/m7/local-environment.md',
         'docs/postona/m7/readonly-check/check-output','docs/postona/m7/readonly-check/README.md')


def current():
    g.expect(w.git('branch','--show-current').strip()==b'postona/m7-rollout-order','WRONG_SLOT')
    g.expect(not w.git('status','--porcelain','--untracked-files=all'),'WORKSPACE_DIRTY')
    head=w.git('rev-parse','HEAD').decode().strip()
    g.expect(w.git('merge-base','--is-ancestor','b35d4eee',head)==b'','NOT_CONTINUATION')
    names=w.git('diff','--name-only','b35d4eee',head).decode().splitlines()
    g.expect(len(names)>6 and all(s==ALLOWED[0] + Path(s).name or s in ALLOWED[1:] for s in names),
             'UNEXPECTED_FILES')
    for name in ('edge.ts','guard.py','world.py','config.py','runtime.py','README.md','run.py'):
        g.expect(PREFIX+name in names,'A_NOT_COMMITTED')
    g.expect(ALLOWED[3] in names,'B_NOT_COMMITTED')
    return head


def snapshot(out,name,data):
    with (out/name).open('x') as f:
        json.dump(data,f,indent=2,ensure_ascii=False)
        f.write('\n')


def collect(out):
    # Re-check the program hashes after the commit. Images are checked only in preflight.
    report=json.loads((out/'static.json').read_text())
    g.expect(report['server']==w.REF,'VERSION_DRIFT')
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
