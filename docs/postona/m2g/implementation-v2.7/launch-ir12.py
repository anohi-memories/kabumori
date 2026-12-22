from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess,sys
root=Path('/private/tmp/h4-m2g-real')
suites=['functional','x-behavior','x-cancel','x-read','x-live-rows','threads-behavior','threads-cancel','threads-live-rows']
def run(suite):
    with (root/(suite+'.log')).open('w') as log:
        code=subprocess.call([sys.executable,str(root/'run-ir12.py'),suite],stdout=log,stderr=subprocess.STDOUT)
    print(suite, code, flush=True)
    return code
with ThreadPoolExecutor(max_workers=3) as pool:
    sys.exit(int(any(list(pool.map(run,suites)))))
