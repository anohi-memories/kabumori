"""Run the four final positive suites and five scoped negative controls."""
import concurrent.futures
import os
from pathlib import Path
import subprocess
import sys

source=Path(__file__).resolve().parent
scratch=Path('/private/tmp/h4-m4b-work')
scratch.mkdir(parents=True,exist_ok=True)
suites=[('smoke',),('functional',),('reactivation',),('concurrency',)]
suites += [('functional','--mutant',name) for name in ('owner','priority','claimed','limit','leak')]

def run(suite):
    p=subprocess.run([sys.executable,source/'run-tests.py',*suite],capture_output=True,text=True,
                     env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'})
    (scratch/('batch-'+'-'.join(suite)+'.log')).write_text(p.stdout+p.stderr)
    print(' '.join(suite),p.returncode,p.stdout.splitlines()[-1] if p.stdout else p.stderr[-250:],flush=True)
    return p.returncode

with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
    codes=list(pool.map(run,suites))
sys.exit(1 if any(codes) else 0)
