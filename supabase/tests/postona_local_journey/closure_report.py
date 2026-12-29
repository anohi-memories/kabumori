"""Keep only hashes and boolean evidence after an offline check."""
import hashlib
import json
from pathlib import Path
import sys

folder=Path(sys.argv[1])
initial=json.loads((folder/'static.json').read_text())
work=folder/'work/offline'
files={}
for entry in sorted(work.rglob('*')):
    if entry.is_symlink():
        raise ValueError('NO_LINKS')
    if entry.is_file():
        files[str(entry.relative_to(work))]=hashlib.sha256(entry.read_bytes()).hexdigest()
if len(files)<62 or 'journey.ts' not in files:
    raise ValueError('INCOMPLETE')
with (folder/'work/status').open('x') as out:
    json.dump(dict(test='PASS',lock=initial['server'],files=files),out,sort_keys=True)
with (folder/'RESULT.json').open('x') as out:
    json.dump(dict(step='A+B',status='PASS_STATIC',output_tests=(folder/'output-status').read_text().strip(),fixed=initial,offline_files=len(files),
                   sha256_closure=hashlib.sha256((folder/'work/status').read_bytes()).hexdigest(),
                   runtime='NOT_RUN_STATIC_ONLY',images='NOT_CHECKED_UNTIL_STAGE1',network='denied',
                   database_started=False,checker='default URL stops without echoing'),out,indent=2)
    out.write('\n')
